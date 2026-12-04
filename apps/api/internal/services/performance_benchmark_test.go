package services_test

import (
	"context"
	"fmt"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/perftest"
	"focuscalendar/internal/services"
	"os"
	"testing"
	"time"
)

// Entire fixture is rolled back. Each cold iteration restores a savepoint
// outside the timer so materialization/settlement never becomes a warm read.
// Transaction/lock acquisition and commits are excluded; this is a service
// benchmark, not HTTP latency or multi-transaction catch-up throughput.
func BenchmarkCalendarPerformance(b *testing.B) {
	raw := os.Getenv("PERF_TEST_DATABASE_URL")
	if raw == "" {
		b.Skip("PERF_TEST_DATABASE_URL required")
	}
	ctx := context.Background()
	pool, err := perftest.Open(ctx, "performance", raw)
	if err != nil {
		b.Fatal(err)
	}
	defer pool.Close()
	b.Logf("performance environment: family=CalendarPerformance fixture=calendar-service-v1 pool_max_conns=%d", pool.Config().MaxConns)
	now := time.Date(2030, 3, 20, 12, 0, 0, 0, time.UTC)
	for _, size := range []int{150, 1000} {
		for _, state := range []string{"settled", "unsettled"} {
			b.Run(fmt.Sprintf("tasks_%d/%s", size, state), func(b *testing.B) {
				tx, err := pool.Begin(ctx)
				if err != nil {
					b.Fatal(err)
				}
				defer func() { _ = tx.Rollback(context.Background()) }()
				m, err := perftest.Seed(ctx, tx, perftest.Options{Profile: perftest.Profile{Name: "benchmark", Accounts: 1, TasksPerAccount: size}, Seed: 65, AsOf: now, State: state})
				if err != nil {
					b.Fatal(err)
				}
				user := m.Accounts[0].ID
				// Add recurrence through domain code, before the savepoint. Cold iterations
				// start with the same bounded future materialization state.
				date, endDate := "2030-03-20", "2030-06-30"
				_, err = services.CreateSeries(ctx, tx, user, "UTC", now, models.SeriesInput{Task: models.TaskInput{Title: "synthetic recurrence", Priority: "medium", ScheduledDate: &date}, Cadence: "daily", EndDate: &endDate})
				if err != nil {
					b.Fatal(err)
				}
				if _, err = tx.Exec(ctx, "ANALYZE"); err != nil {
					b.Fatal(err)
				}
				for _, days := range []int{1, 7, 42, 93} {
					b.Run(fmt.Sprintf("days_%d", days), func(b *testing.B) {
						params := services.Parameters{Query: services.Values{"from": {"2030-03-01"}, "to": {localdate.Add("2030-03-01", days)}}}
						exec := func(sql string) {
							b.Helper()
							if _, err := tx.Exec(ctx, sql); err != nil {
								b.Fatal(err)
							}
						}
						exec("SAVEPOINT perf_iteration")
						b.ReportAllocs()
						b.ResetTimer()
						for b.Loop() {
							b.StopTimer()
							exec("ROLLBACK TO SAVEPOINT perf_iteration")
							b.StartTimer()
							measured := diagnostics.WithRequest(ctx, "")
							if state == "unsettled" {
								for {
									done, err := services.Settle(measured, tx, user, "UTC", now)
									if err != nil {
										b.Fatal(err)
									}
									if done {
										break
									}
								}
							}
							if _, err := services.CalendarCommand(measured, tx, services.Principal{User: models.User{ID: user}}, "UTC", now, nil, params); err != nil {
								b.Fatal(err)
							}
							b.StopTimer()
							queries := 0
							for _, stage := range diagnostics.StageSummary(measured) {
								queries += stage.Queries
							}
							b.ReportMetric(float64(queries), "stage-queries/op")
							b.StartTimer()
						}
						b.StopTimer()
						exec("ROLLBACK TO SAVEPOINT perf_iteration")
						exec("RELEASE SAVEPOINT perf_iteration")
					})
				}
			})
		}
	}
}
