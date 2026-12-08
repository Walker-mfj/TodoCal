package services

import (
	"bytes"
	"context"
	"encoding/json"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"strings"
	"testing"
	"time"
)

func TestSettlementBatchParityAndQueryBudget(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	date := "2030-03-01"
	created := time.Date(2030, 3, 1, 12, 0, 0, 0, time.UTC)
	group := uuid.NewSHA1(uuid.NameSpaceOID, []byte("range-group")).String()
	for i := 0; i < 1001; i++ {
		var groupID *string
		if i%2 == 0 {
			groupID = &group
		}
		task, err := repository.InsertTask(ctx, tx, user, uuid.NewString(), "batch entry", "", groupID, "medium", &date, nil, nil, nil, nil, created, nil, nil, nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err = Event(ctx, tx, user, "UTC", "created", created, nil, task); err != nil {
			t.Fatal(err)
		}
		if i%3 == 0 {
			before := task
			completed := created.Add(time.Minute)
			task, err = repository.SaveTaskCompletion(ctx, tx, user, task.ID, "complete", &completed, completed)
			if err != nil {
				t.Fatal(err)
			}
			if err = Event(ctx, tx, user, "UTC", "completed", completed, &before, task); err != nil {
				t.Fatal(err)
			}
		}
	}
	read := func(tx pgx.Tx) []byte {
		t.Helper()
		var raw []byte
		err := tx.QueryRow(ctx, `SELECT jsonb_build_object('snapshots',(SELECT jsonb_agg(to_jsonb(s) ORDER BY date) FROM daily_snapshots s WHERE user_id=$1),'entries',(SELECT jsonb_agg(to_jsonb(e) ORDER BY date,task_id) FROM daily_plan_entries e WHERE user_id=$1))`, user).Scan(&raw)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	for _, supplement := range []bool{false, true} {
		t.Run(map[bool]string{false: "new", true: "supplement"}[supplement], func(t *testing.T) {
			if supplement {
				if _, err := repository.InsertSnapshot(ctx, tx, user, date, "Asia/Tokyo", 1, 0, created); err != nil {
					t.Fatal(err)
				}
				// Pin an already accepted grouped task so supplementation always
				// has 1,000 remaining tasks and 500 scalar group lookups.
				task, err := repository.ScanTask(tx.QueryRow(ctx, repository.ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 ORDER BY (group_id IS NULL),id::text LIMIT 1`), user))
				if err != nil {
					t.Fatal(err)
				}
				task.Title = "accepted immutable title"
				task.Status = "incomplete"
				raw, err := json.Marshal(Entry{Task: task, Timezone: "Asia/Tokyo"})
				if err != nil {
					t.Fatal(err)
				}
				if _, err = repository.InsertSnapshotEntry(ctx, tx, user, date, task.ID, raw); err != nil {
					t.Fatal(err)
				}
			}
			old, err := tx.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			legacyMeasured := diagnostics.WithRequest(ctx, "")
			legacyMeasured, finishLegacy := diagnostics.StartStage(legacyMeasured, diagnostics.PlanningSettle)
			err = legacySettlementFinalize(legacyMeasured, old, user, "UTC", date, now)
			finishLegacy()
			if err != nil {
				t.Fatal(err)
			}
			want := read(old)
			if err = old.Rollback(ctx); err != nil {
				t.Fatal(err)
			}
			candidate, err := tx.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			measured := diagnostics.WithRequest(ctx, "")
			measured, finish := diagnostics.StartStage(measured, diagnostics.PlanningSettle)
			err = Finalize(measured, candidate, user, "UTC", date, now)
			finish()
			if err != nil {
				t.Fatal(err)
			}
			if got := read(candidate); !bytes.Equal(got, want) {
				t.Fatal("snapshot/entry parity mismatch")
			}
			before := read(candidate)
			if err = Finalize(ctx, candidate, user, "UTC", date, now.Add(time.Hour)); err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(read(candidate), before) {
				t.Fatal("retry changed accepted snapshot")
			}
			if err = candidate.Rollback(ctx); err != nil {
				t.Fatal(err)
			}
			legacyQueries := diagnostics.StageSummary(legacyMeasured)[string(diagnostics.PlanningSettle)].Queries
			queries := diagnostics.StageSummary(measured)[string(diagnostics.PlanningSettle)].Queries
			t.Logf("same-fixture queries: scalar=%d candidate=%d", legacyQueries, queries)
			// Exclude fixture setup, savepoints, parity reads and retries from
			// both measurements. Guard these counts against fixture drift.
			wantLegacy := int64(1505)
			if supplement {
				wantLegacy = 1503
			}
			if int64(legacyQueries) != wantLegacy {
				t.Errorf("scalar baseline: got %d, want %d", legacyQueries, wantLegacy)
			}
			if queries > 8 {
				t.Fatalf("1001-task fixture needs <=8 queries, got %d", queries)
			}
		})
	}
}

func TestSettlementBatchRollbackAndConflictPolicy(t *testing.T) {
	tx, user, now := rangeFixture(t, 1001)
	ctx := context.Background()
	date := "2031-01-01"
	if _, err := repository.InsertSnapshot(ctx, tx, user, date, "UTC", 0, 0, now); err != nil {
		t.Fatal(err)
	}
	rows, err := tx.Query(ctx, `SELECT id::text FROM tasks WHERE user_id=$1 ORDER BY id`, user)
	if err != nil {
		t.Fatal(err)
	}
	entries := []Entry{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		entries = append(entries, Entry{Task: Task{ID: id, TaskInput: TaskInput{Title: "accepted"}}})
	}
	if err = rows.Err(); err != nil {
		t.Fatal(err)
	}
	rows.Close()
	// Duplicate is in the third chunk: a strict write must fail and rollback
	// both earlier chunks, while supplementation must ignore the duplicate.
	entries[len(entries)-1] = entries[0]
	nested, err := tx.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = writeSnapshotEntries(ctx, nested, user, date, entries, false); err == nil {
		t.Fatal("strict write ignored duplicate")
	}
	if err = nested.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = tx.QueryRow(ctx, `SELECT count(*) FROM daily_plan_entries WHERE user_id=$1 AND date=$2`, user, date).Scan(&count); err != nil || count != 0 {
		t.Fatalf("rollback count=%d err=%v", count, err)
	}
	changed, err := writeSnapshotEntries(ctx, tx, user, date, entries, true)
	if err != nil || !changed {
		t.Fatalf("supplement changed=%v err=%v", changed, err)
	}
	for i := range entries {
		entries[i].Task.Title = "must not replace"
	}
	changed, err = writeSnapshotEntries(ctx, tx, user, date, entries, true)
	if err != nil || changed {
		t.Fatalf("retry changed=%v err=%v", changed, err)
	}
	if err = tx.QueryRow(ctx, `SELECT count(*) FROM daily_plan_entries WHERE user_id=$1 AND date=$2 AND task_state->'task'->>'title'='accepted'`, user, date).Scan(&count); err != nil || count != 1000 {
		t.Fatalf("accepted count=%d err=%v", count, err)
	}
}

func TestSettlementBatchPreservesGroupLookupAcrossChunks(t *testing.T) {
	tx, user, _ := rangeFixture(t, 0)
	ctx := context.Background()
	tasks := make([]Task, 501)
	for i := range tasks {
		id := uuid.NewString()
		if _, err := tx.Exec(ctx, `INSERT INTO groups(user_id,id,name,color) VALUES($1,$2,$3,'#112233')`, user, id, id); err != nil {
			t.Fatal(err)
		}
		// Historical JSON may retain a valid non-canonical UUID spelling. The
		// scalar lookup casts to uuid; batch lookup must preserve that behavior.
		spelling := strings.ToUpper(id)
		tasks[i] = Task{ID: uuid.NewString(), TaskInput: TaskInput{GroupID: &spelling}}
	}
	measured := diagnostics.WithRequest(ctx, "")
	measured, finish := diagnostics.StartStage(measured, diagnostics.PlanningSettle)
	entries, err := snapshotEntries(measured, tx, user, "UTC", tasks)
	finish()
	if err != nil {
		t.Fatal(err)
	}
	for i, entry := range entries {
		if entry.GroupName == nil || *entry.GroupName != strings.ToLower(*tasks[i].GroupID) || entry.GroupColor == nil || *entry.GroupColor != "#112233" {
			t.Fatalf("group presentation lost at %d", i)
		}
	}
	if q := diagnostics.StageSummary(measured)[string(diagnostics.PlanningSettle)].Queries; q != 2 {
		t.Fatalf("501 groups: queries=%d", q)
	}
}
