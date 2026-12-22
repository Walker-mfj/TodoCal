package workers

import (
	"context"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5/pgxpool"
	"time"
)

// Tied to scheduler leadership, independent of telemetry configuration.
func RunAuthExpiry(ctx context.Context, pool *pgxpool.Pool) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			work, stop := context.WithTimeout(ctx, 2*time.Second)
			now := time.Now()
			n, err := repository.ExpireAttempts(work, pool, now)
			m := map[string]float64{"deleted": float64(n), "failures": 0}
			if err == nil {
				var oldest *time.Time
				oldest, err = repository.OldestAttempt(work, pool)
				if oldest != nil {
					m["oldest_age_seconds"] = max(0, now.Sub(*oldest).Seconds())
				}
			}
			stop()
			if err != nil {
				m["failures"] = 1
			}
			diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "auth_expiry", Metrics: m})
		}
	}
}
