package services

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/repository"
	"github.com/google/uuid"
)

func TestSettlementBatchEntriesAndQueryBudget(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	date, nextDate := "2030-03-01", "2030-03-02"
	created := time.Date(2030, 3, 1, 12, 0, 0, 0, time.UTC)
	group := uuid.NewSHA1(uuid.NameSpaceOID, []byte("range-group")).String()
	tasks := make([]Task, 0, 1001)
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
		tasks = append(tasks, task)
	}
	for _, supplement := range []bool{false, true} {
		t.Run(map[bool]string{false: "new", true: "supplement"}[supplement], func(t *testing.T) {
			batch, err := tx.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = batch.Rollback(ctx) })

			want := expectedSettlementDay{date: date, zone: "UTC", finalized: now, revision: 1, entries: map[string]Entry{}}
			name, color := "shared", "#112233"
			for _, task := range tasks {
				entry := Entry{Task: task}
				if task.GroupID != nil {
					entry.GroupName, entry.GroupColor = &name, &color
				}
				if supplement {
					entry.Timezone = "UTC"
				}
				want.entries[task.ID] = entry
			}
			if supplement {
				want.zone, want.finalized, want.revision = "Asia/Tokyo", created, 2
				if err := repository.InsertSettlementHeaders(ctx, batch, user, want.zone, created, []string{date}, []int{1}, []int{0}, false); err != nil {
					t.Fatal(err)
				}
				// The live row is now complete and grouped. Its originally
				// accepted entry must keep its old title, status and presentation.
				accepted := Entry{Task: tasks[0], Timezone: want.zone}
				accepted.Task.Title, accepted.Task.Status = "accepted immutable title", "incomplete"
				accepted.Task.CompletedAt = nil
				raw, err := json.Marshal(accepted)
				if err != nil {
					t.Fatal(err)
				}
				rows := []repository.DatedSnapshotEntry{{Date: date, TaskID: accepted.Task.ID, State: string(raw)}}
				if _, err := repository.InsertDatedSnapshotEntries(ctx, batch, user, rows, false); err != nil {
					t.Fatal(err)
				}
				want.entries[accepted.Task.ID] = accepted
			}

			measured := diagnostics.WithRequest(ctx, "")
			measured, finish := diagnostics.StartStage(measured, diagnostics.PlanningSettle)
			err = finalizeRange(measured, batch, user, "UTC", date, nextDate, now, time.UTC, nil)
			finish()
			if err != nil {
				t.Fatal(err)
			}
			if queries := diagnostics.StageSummary(measured)[string(diagnostics.PlanningSettle)].Queries; queries == 0 || queries > 8 {
				t.Fatalf("1001-task fixture used %d queries, want 1–8", queries)
			}
			assertSettlementDays(t, batch, user, []expectedSettlementDay{want})
			if err := finalizeRange(ctx, batch, user, "UTC", date, nextDate, now.Add(time.Hour), time.UTC, nil); err != nil {
				t.Fatal(err)
			}
			assertSettlementDays(t, batch, user, []expectedSettlementDay{want})
		})
	}
}

func TestSettlementBatchRollbackAndConflictPolicy(t *testing.T) {
	tx, user, now := rangeFixture(t, 1001)
	ctx := context.Background()
	date := "2031-01-01"
	if err := repository.InsertSettlementHeaders(ctx, tx, user, "UTC", now, []string{date}, []int{0}, []int{0}, false); err != nil {
		t.Fatal(err)
	}
	rows, err := tx.Query(ctx, `SELECT id::text FROM tasks WHERE user_id=$1 ORDER BY id`, user)
	if err != nil {
		t.Fatal(err)
	}
	var entries []repository.DatedSnapshotEntry
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		entries = append(entries, repository.DatedSnapshotEntry{Date: date, TaskID: id, State: `{"task":{"title":"accepted"}}`})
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
	if _, err = writeDatedEntries(ctx, nested, user, entries, false); err == nil {
		t.Fatal("strict write ignored duplicate")
	}
	if err = nested.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = tx.QueryRow(ctx, `SELECT count(*) FROM daily_plan_entries WHERE user_id=$1 AND date=$2`, user, date).Scan(&count); err != nil || count != 0 {
		t.Fatalf("rollback count=%d err=%v", count, err)
	}
	changed, err := writeDatedEntries(ctx, tx, user, entries, true)
	if err != nil || !slices.Equal(changed, []string{date}) {
		t.Fatalf("supplement changed=%v err=%v", changed, err)
	}
	for i := range entries {
		entries[i].State = `{"task":{"title":"must not replace"}}`
	}
	changed, err = writeDatedEntries(ctx, tx, user, entries, true)
	if err != nil || len(changed) != 0 {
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
		// lookup must resolve it and still match the spelling in the task state.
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
