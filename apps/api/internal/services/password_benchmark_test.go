package services

import (
	"fmt"
	"sync"
	"testing"
)

// Diagnostic only: each operation is a complete burst, not one HTTP login.
// Excludes SQL, session creation and network latency. Do not lower password
// hashing parameters solely to improve this benchmark.
func BenchmarkPasswordVerificationBurst(b *testing.B) {
	const password = "TodoCal-local-perf-only-2026"
	hash := hashPassword(password)
	for _, concurrency := range []int{1, 10} {
		b.Run(fmt.Sprintf("concurrency_%d", concurrency), func(b *testing.B) {
			b.ReportAllocs()
			b.ResetTimer()
			for b.Loop() {
				var wg sync.WaitGroup
				for range concurrency {
					wg.Go(func() {
						if !verifyPassword(hash, password) {
							b.Error("password verification failed")
						}
					})
				}
				wg.Wait()
			}
			b.ReportMetric(float64(concurrency), "verifications/op")
		})
	}
}
