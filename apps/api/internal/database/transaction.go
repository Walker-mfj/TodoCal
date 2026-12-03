// Package database owns connections, migrations and serialized account transactions.
package database

import (
	"context"
	"focuscalendar/internal/diagnostics"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// WithTx locks the settings row. All domain mutations and the future history
// worker must use this same lock; helpers receive tx and must not nest WithTx.
func WithTx(ctx context.Context, pool *pgxpool.Pool, userID string, fn func(pgx.Tx, string) error) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	finishHold := func() {}
	defer func() { Rollback(ctx, tx); finishHold() }()
	var zone string
	lockCtx, finishAcquire := diagnostics.StartStage(ctx, diagnostics.AccountLockAcquire)
	err = tx.QueryRow(lockCtx, `SELECT timezone FROM settings WHERE user_id=$1 FOR UPDATE`, userID).Scan(&zone)
	finishAcquire()
	if err != nil {
		return err
	}
	_, finishHold = diagnostics.StartStage(ctx, diagnostics.AccountLockHold)
	if err = fn(tx, zone); err != nil {
		return err
	}
	return Commit(ctx, tx)
}

// Rollback bounds cleanup independently of the canceled request.
func Rollback(ctx context.Context, tx pgx.Tx) {
	cleanup, cancel := context.WithTimeout(diagnostics.CleanupContext(ctx), 5*time.Second)
	defer cancel()
	_ = tx.Rollback(cleanup)
}
