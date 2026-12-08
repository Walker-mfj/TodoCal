package services_test

import (
	"context"
	"fmt"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/perftest"
	"os"
	"testing"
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
	for _, size := range []int{150, 1000} {
		for _, state := range []string{"settled", "unsettled"} {
			b.Run(fmt.Sprintf("tasks_%d/%s", size, state), func(b *testing.B) {
				// Reclaim prior rollback/committed fixture churn before opening
				// this group's long-lived transaction, outside all leaf timers.
				if err := vacuumPerformanceDatabase(ctx, pool); err != nil {
					b.Fatal(err)
				}
				tx, err := pool.Begin(ctx)
				if err != nil {
					b.Fatal(err)
				}
				defer func() { _ = tx.Rollback(context.Background()) }()
				user := setupCalendarPerformanceFixture(b, ctx, tx, size, state)
				for _, days := range []int{1, 7, 42, 93} {
					b.Run(fmt.Sprintf("days_%d", days), func(b *testing.B) {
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
							if _, err := executeCalendarPerformance(measured, tx, user, state, days); err != nil {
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
