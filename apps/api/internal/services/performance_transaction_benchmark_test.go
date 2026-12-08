package services_test

import (
	"context"
	"fmt"
	"focuscalendar/internal/diagnostics"
	"sync/atomic"
	"testing"
	"time"
)

// Setup/VACUUM ANALYZE/cleanup are outside timing and allocation accounting. Each
// operation gets the same committed logical state, even during B.Loop scaling.
// The measured call includes connection acquisition, account locking, all
// settlement batches and commits; authentication/HTTP and contention are absent.
func BenchmarkTransactionalPerformance(b *testing.B) {
	for _, size := range []int{150, 1000} {
		for _, state := range []string{"settled", "unsettled"} {
			for _, scenario := range []struct {
				name string
				days int
			}{
				{"calendar_1", 1}, {"calendar_7", 7}, {"calendar_42", 42}, {"calendar_93", 93}, {"week", 0}, {"month", 0},
			} {
				b.Run(fmt.Sprintf("tasks_%d/%s/%s", size, state, scenario.name), func(b *testing.B) {
					f := newCommittedPerformanceFixture(b, size, state)
					operations := performanceOperations{}
					var queries, transactions int64
					var acquire, lock, hold float64
					b.ReportAllocs()
					b.ResetTimer()
					for b.Loop() {
						b.StopTimer()
						ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
						if err := f.reset(ctx); err != nil {
							cancel()
							b.Fatal(err)
						}
						// Give measured work its own deadline, independent of setup duration.
						cancel()
						ctx, cancel = context.WithTimeout(context.Background(), 2*time.Minute)
						n := &atomic.Int64{}
						measured := diagnostics.WithRequest(context.WithValue(ctx, performanceQueryKey{}, n), "")
						before := f.pool.Stat()
						b.StartTimer()
						var err error
						if scenario.days == 0 {
							_, err = f.period(measured, scenario.name)
						} else {
							_, err = f.calendar(measured, scenario.days)
						}
						b.StopTimer()
						cancel()
						if err != nil {
							b.Fatal(err)
						}
						after := f.pool.Stat()
						stages := diagnostics.StageSummary(measured)
						operations.add(stages)
						queries += n.Load()
						transactions += int64(stages[string(diagnostics.AccountLockAcquire)].Calls)
						acquire += float64((after.AcquireDuration() - before.AcquireDuration()).Nanoseconds())
						lock += stages[string(diagnostics.AccountLockAcquire)].DurationMS * 1e6
						hold += stages[string(diagnostics.AccountLockHold)].DurationMS * 1e6
						b.StartTimer()
					}
					b.StopTimer()
					for name, value := range operations.averages(b.N) {
						b.ReportMetric(value, name)
					}
					b.ReportMetric(float64(queries)/float64(b.N), "queries/op")
					b.ReportMetric(float64(transactions)/float64(b.N), "tx/op")
					b.ReportMetric(acquire/float64(b.N), "acquire-ns/op")
					b.ReportMetric(lock/float64(b.N), "lock-roundtrip-ns/op")
					b.ReportMetric(hold/float64(b.N), "lock-hold-ns/op")
				})
			}
		}
	}
}
