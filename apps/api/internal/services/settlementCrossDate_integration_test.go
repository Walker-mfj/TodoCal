package services

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/repository"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Drive the production cross-date writer with the existing single-day
// rollback and conflict fixture.
func writeSnapshotEntries(ctx context.Context, tx pgx.Tx, user, date string, entries []Entry, supplemental bool) (bool, error) {
	rows := make([]repository.DatedSnapshotEntry, 0, len(entries))
	for _, entry := range entries {
		raw, err := json.Marshal(entry)
		if err != nil {
			return false, err
		}
		rows = append(rows, repository.DatedSnapshotEntry{Date: date, TaskID: entry.Task.ID, State: string(raw)})
	}
	changed, err := writeDatedEntries(ctx, tx, user, rows, supplemental)
	if !supplemental {
		return len(rows) > 0 && err == nil, err
	}
	return len(changed) > 0, err
}

func TestSettlementCrossDateBudgetAndParity(t *testing.T) {
	ctx := context.Background()
	const zone = "America/New_York"
	loc, err := time.LoadLocation(zone)
	if err != nil {
		t.Fatal(err)
	}
	for _, reopened := range []bool{false, true} {
		for _, length := range []int{1, 20} {
			t.Run(fmt.Sprintf("reopened=%t/days=%d", reopened, length), func(t *testing.T) {
				tx, user, _ := rangeFixture(t, 0)
				if _, err := tx.Exec(ctx, `UPDATE settings SET timezone=$2 WHERE user_id=$1`, user, zone); err != nil {
					t.Fatal(err)
				}
				group := uuid.NewSHA1(uuid.NameSpaceOID, []byte("range-group")).String()
				first := "2030-03-01"
				today := localdate.Add(first, length)
				now := localdate.Boundary(today, loc).Add(5 * time.Hour)
				if reopened {
					if _, err := repository.AdvancePlanningCursor(ctx, tx, user, localdate.Add(today, -1)); err != nil {
						t.Fatal(err)
					}
				}
				for i := range length {
					date := localdate.Add(first, i)
					midnight := localdate.Boundary(localdate.Add(date, 1), loc)
					created := midnight.Add(-time.Hour)
					task, err := repository.InsertTask(ctx, tx, user, uuid.NewString(), date, "", &group, "medium", &date, nil, nil, nil, nil, created, nil, nil, nil, nil)
					if err != nil {
						t.Fatal(err)
					}
					if err := recordTaskEvent(ctx, tx, user, zone, "created", created, nil, task, false); err != nil {
						t.Fatal(err)
					}
					// Only historical adjustments bypass the midnight cutoff.
					task.Status, task.Title, task.Revision = "complete", "too late", 2
					raw, err := json.Marshal(task)
					if err != nil {
						t.Fatal(err)
					}
					if _, err := repository.InsertTaskEvent(ctx, tx, user, uuid.NewString(), task.ID, "completed", midnight, date, zone, nil, raw, i%4 == 1); err != nil {
						t.Fatal(err)
					}
					if i == 0 && length > 1 {
						// At two different midnights the same task qualifies for
						// two dates. It must be claimed exactly once.
						nextDate := localdate.Add(date, 1)
						task.ScheduledDate, task.Revision = &nextDate, 3
						raw, err = json.Marshal(task)
						if err != nil {
							t.Fatal(err)
						}
						if _, err := repository.InsertTaskEvent(ctx, tx, user, uuid.NewString(), task.ID, "updated", midnight.Add(time.Hour), nextDate, zone, nil, raw, false); err != nil {
							t.Fatal(err)
						}
					}
					if reopened && i%2 == 0 {
						if _, err := repository.InsertSnapshot(ctx, tx, user, date, "Asia/Tokyo", 0, 0, created); err != nil {
							t.Fatal(err)
						}
					}
				}
				read := func(tx pgx.Tx) []byte {
					t.Helper()
					var raw []byte
					if err := tx.QueryRow(ctx, `SELECT jsonb_build_array(
						(SELECT jsonb_agg(to_jsonb(s) ORDER BY date) FROM daily_snapshots s WHERE user_id=$1),
						(SELECT jsonb_agg(to_jsonb(p) ORDER BY date,task_id) FROM daily_plan_entries p WHERE user_id=$1)
					)`, user).Scan(&raw); err != nil {
						t.Fatal(err)
					}
					return raw
				}
				old, err := tx.Begin(ctx)
				if err != nil {
					t.Fatal(err)
				}
				for date := first; date < today; date = localdate.Add(date, 1) {
					if reopened {
						if _, err := repository.EnsureSnapshot(ctx, old, user, date, zone, now); err != nil {
							t.Fatal(err)
						}
					}
					if err := legacySettlementFinalize(ctx, old, user, zone, date, now); err != nil {
						t.Fatal(err)
					}
				}
				want := read(old)
				if err := old.Rollback(ctx); err != nil {
					t.Fatal(err)
				}
				measured := diagnostics.WithRequest(ctx, "")
				done, err := Settle(measured, tx, user, zone, now)
				if err != nil || !done {
					t.Fatalf("settle done=%t err=%v", done, err)
				}
				queries := int(diagnostics.StageSummary(measured)[string(diagnostics.PlanningSettle)].Queries)
				t.Logf("days=%d reopened=%t queries=%d", length, reopened, queries)
				if queries == 0 || queries > 9 {
					t.Fatalf("%d days used %d settle queries, want 1–9", length, queries)
				}
				if got := read(tx); !bytes.Equal(got, want) {
					t.Fatal("snapshot header, revision or accepted entry differs from scalar settlement")
				}
				var through *string
				if err := repository.ReadPlanningCursor(ctx, tx, user, &through); err != nil || through == nil || *through != localdate.Add(today, -1) {
					t.Fatalf("cursor=%v err=%v", through, err)
				}
			})
		}
	}
}
