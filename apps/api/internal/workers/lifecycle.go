package workers

import (
	"context"
	"time"

	"focuscalendar/internal/repository"
	"focuscalendar/internal/services"
	"github.com/jackc/pgx/v5"
)

type BatchResult = repository.BatchResult
type BatchPolicy = repository.BatchPolicy

// Use p.Cutoff for the entire scan and p.BatchSize as the hard page limit.
// Advance by the last scanned (timestamp, primary key), even if blocked.
// Dry runs must only SELECT business rows. Never commit the supplied transaction.
type LifecycleHandler func(ctx context.Context, tx pgx.Tx, now time.Time, p BatchPolicy, cursor string) (BatchResult, error)

func LifecycleHandlers() map[string]LifecycleHandler {
	return map[string]LifecycleHandler{
		"undo":     repository.CleanupUndos,
		"receipts": repository.MeasureReceipts,
		"sessions": repository.CleanupSessions,
		"tasks":    services.PurgeTaskPage,
	}
}
