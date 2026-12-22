package services

import (
	"context"
	"encoding/json"
	"fmt"
	"focuscalendar/internal/repository"
	"testing"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"

	"github.com/google/uuid"
)

type groupRevisionInput struct{ CommandInput }

func (groupRevisionInput) RevisionCommand() (models.RevisionInput, error) {
	return models.RevisionInput{ExpectedRevision: 1}, nil
}

// Budgets count all SQL in the service, including nested stages. The cold
// materialization fixture already contains one occurrence at both sizes.
func checkServiceQueryBudget(t *testing.T, label string, size int, measured context.Context, limit int) {
	t.Helper()
	var count int
	for _, stage := range diagnostics.StageSummary(measured) {
		count += stage.Queries
	}
	t.Logf("%s n=%d sql=%d", label, size, count)
	if count < 1 || count > limit {
		t.Fatalf("%s: %d SQL statements; budget %d", label, count, limit)
	}
}

func TestOccurrenceAndReportQueryBudgets(t *testing.T) {
	for _, n := range []int{1, 20} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			tx, user, now := rangeFixture(t, 0)
			ctx := context.Background()
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			measure := func(label string, limit int, run func(context.Context) error) {
				measured := diagnostics.WithRequest(ctx, "")
				scoped, finish := diagnostics.StartStage(measured, diagnostics.AnalyticsPeriod)
				err := run(scoped)
				finish()
				must(err)
				checkServiceQueryBudget(t, label, n, measured, limit)
			}
			group := uuid.NewSHA1(uuid.NameSpaceOID, []byte("range-group")).String()
			date := "2030-05-01"
			end := localdate.Add(date, n)
			in := TaskInput{Title: "review", Priority: "medium", ScheduledDate: &date, GroupID: &group}
			for i := 0; i < n; i++ {
				_, err := CreateTask(ctx, tx, user, "UTC", now, in)
				must(err)
			}
			measure("DayAt", 1, func(c context.Context) error { _, e := DayAt(c, tx, user, "UTC", date, now); return e })
			measure("DeleteGroup", 7, func(c context.Context) error {
				_, _, e := DeleteGroupCommand(c, tx, Principal{User: models.User{ID: user}}, "UTC", now, groupRevisionInput{}, Parameters{ID: group})
				return e
			})
			in.GroupID = nil
			sr, err := CreateSeries(ctx, tx, user, "UTC", now, SeriesInput{Task: in, Cadence: "daily"})
			must(err)
			measure("Materialize", 4, func(c context.Context) error { return Materialize(c, tx, user, "UTC", date, end, now) })
			list, err := repository.TailTasks(ctx, tx, user, sr.ID, date)
			must(err)
			if len(list) != n {
				t.Fatal(len(list))
			}
			measure("DeletionPreview", 7, func(c context.Context) error {
				_, e := FollowingDeletionPreviewCommand(c, tx, Principal{User: models.User{ID: user}}, "UTC", now, nil, Parameters{ID: list[0].ID})
				return e
			})
			in.Title = "review edit"
			fields := map[string]json.RawMessage{"title": json.RawMessage(`"review edit"`)}
			for _, test := range []struct {
				name  string
				limit int
				run   func(context.Context) error
			}{
				{"UpdateSeries", 11, func(c context.Context) error {
					_, e := UpdateFromTask(c, tx, user, "UTC", now, list[0], in, sr.Revision, fields)
					return e
				}},
				{"UpdateFollowing", 17, func(c context.Context) error {
					_, e := UpdateFollowing(c, tx, user, "UTC", now, list[0], in, sr.Revision, fields)
					return e
				}},
				{"DeleteFollowing", 9, func(c context.Context) error {
					_, e := DeleteFollowing(c, tx, user, "UTC", now, list[0], sr.Revision, true)
					return e
				}},
			} {
				_, err = tx.Exec(ctx, "SAVEPOINT operation")
				must(err)
				measure(test.name, test.limit, test.run)
				_, err = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT operation")
				must(err)
			}
			measure("Stop", 9, func(c context.Context) error { _, e := Stop(c, tx, user, "UTC", sr.ID, now, 1); return e })
			measure("RestoreStop", 11, func(c context.Context) error { _, e := RestoreStop(c, tx, user, "UTC", sr.ID, now, 2); return e })
		})
	}
}

func TestSeriesAndCalendarDayQueryBudgets(t *testing.T) {
	for _, kind := range []string{"warm-series", "settlement", "reopened"} {
		for _, n := range []int{1, 20} {
			t.Run(fmt.Sprintf("%s-%d", kind, n), func(t *testing.T) {
				tx, user, now := rangeFixture(t, 0)
				ctx := context.Background()
				for i := 0; i < n; i++ {
					date := localdate.Add("2030-03-20", i-n)
					if kind == "warm-series" {
						date = "2030-05-01"
					}
					input := TaskInput{Title: "test", Priority: "medium", ScheduledDate: &date}
					var e error
					if kind == "warm-series" {
						_, e = CreateSeries(ctx, tx, user, "UTC", now, SeriesInput{Task: input, Cadence: "daily"})
					} else {
						_, e = CreateTask(ctx, tx, user, "UTC", now.AddDate(0, 0, -32), input)
					}
					if e != nil {
						t.Fatal(e)
					}
				}
				measured := diagnostics.WithRequest(ctx, "")
				scoped, finish := diagnostics.StartStage(measured, diagnostics.AnalyticsPeriod)
				var err error
				switch kind {
				case "warm-series":
					err = Materialize(scoped, tx, user, "UTC", "2030-05-01", "2030-05-02", now)
				case "settlement":
					_, err = Settle(scoped, tx, user, "UTC", now)
				case "reopened":
					err = settleReopenedDays(scoped, tx, user, "UTC", "2030-03-20", now)
				}
				finish()
				if err != nil {
					t.Fatal(err)
				}
				budgets := map[string]int{"warm-series": 2, "settlement": 10, "reopened": 5}
				checkServiceQueryBudget(t, kind, n, measured, budgets[kind])
			})
		}
	}
}
