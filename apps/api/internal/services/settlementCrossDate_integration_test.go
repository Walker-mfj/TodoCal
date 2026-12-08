package services

import (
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

type expectedSettlementDay struct {
	date, zone string
	finalized  time.Time
	revision   int
	entries    map[string]Entry
}

// Compare every persisted entry, keyed by task ID, including JSON fields that
// distinguish an accepted historical projection from a reopened contribution.
func assertSettlementDays(t *testing.T, tx pgx.Tx, user string, want []expectedSettlementDay) {
	t.Helper()
	ctx := t.Context()
	var count int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM daily_snapshots WHERE user_id=$1`, user).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != len(want) {
		t.Fatalf("got %d snapshot headers, want %d", count, len(want))
	}
	for _, day := range want {
		var zone string
		var finalized time.Time
		var revision, planned, completed int
		if err := tx.QueryRow(ctx, `SELECT timezone, finalized_at, revision, planned, completed
			FROM daily_snapshots WHERE user_id=$1 AND date=$2`, user, day.date).Scan(&zone, &finalized, &revision, &planned, &completed); err != nil {
			t.Fatal(err)
		}
		wantComplete := 0
		for _, entry := range day.entries {
			if entry.Task.Status == "complete" {
				wantComplete++
			}
		}
		if zone != day.zone || !finalized.Equal(day.finalized) || revision != day.revision || planned != len(day.entries) || completed != wantComplete {
			t.Fatalf("%s header got zone=%s finalized=%s rev=%d planned=%d completed=%d, want %s %s %d %d %d", day.date, zone, finalized, revision, planned, completed, day.zone, day.finalized, day.revision, len(day.entries), wantComplete)
		}
		expected, err := json.Marshal(day.entries)
		if err != nil {
			t.Fatal(err)
		}
		var badID *string
		err = tx.QueryRow(ctx, `WITH actual AS (
				SELECT task_id::text AS id,task_state AS state FROM daily_plan_entries WHERE user_id=$1 AND date=$2
			)
			SELECT (SELECT COALESCE(a.id,e.key) FROM actual a FULL JOIN jsonb_each($3::jsonb) e ON a.id=e.key
			        WHERE a.state IS DISTINCT FROM e.value LIMIT 1)`, user, day.date, expected).Scan(&badID)
		if err != nil {
			t.Fatal(err)
		}
		if badID != nil {
			t.Fatalf("%s has a missing, unexpected or changed entry for task %s", day.date, *badID)
		}
	}
}

func TestSettlementCrossDateCutoffsAndQueryBudget(t *testing.T) {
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
				var want []expectedSettlementDay
				name, color := "shared", "#112233"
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
					expected := expectedSettlementDay{date: date, zone: zone, finalized: now, revision: 1}
					entry := Entry{Task: task, GroupName: &name, GroupColor: &color}
					if reopened {
						entry.Timezone = zone
						expected.revision = 2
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
					if !reopened && i%4 == 1 {
						entry.Task = task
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
						expected.zone, expected.finalized = "Asia/Tokyo", created
						if err := repository.InsertSettlementHeaders(ctx, tx, user, expected.zone, created, []string{date}, []int{0}, []int{0}, false); err != nil {
							t.Fatal(err)
						}
					}
					expected.entries = map[string]Entry{task.ID: entry}
					want = append(want, expected)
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
				assertSettlementDays(t, tx, user, want)
				var through *string
				if err := repository.ReadPlanningCursor(ctx, tx, user, &through); err != nil || through == nil || *through != localdate.Add(today, -1) {
					t.Fatalf("cursor=%v err=%v", through, err)
				}
			})
		}
	}
}
