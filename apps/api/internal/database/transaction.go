// Package database owns connections, migrations and serialized account transactions.
package database

import (
	"context"
	"fmt"
	"time"

	"focuscalendar/internal/diagnostics"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Begin computes local limits after pool admission. Callers must defer cleanup
// even after Commit. The request context still bounds all batches together.
func Begin(ctx context.Context, pool *pgxpool.Pool) (pgx.Tx, func(), error) {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return nil, nil, err
	}
	var opts pgx.TxOptions
	if deadline, ok := ctx.Deadline(); ok {
		remaining := time.Until(deadline) - 100*time.Millisecond
		if remaining < time.Millisecond {
			conn.Release()
			return nil, nil, context.DeadlineExceeded
		}
		// Only duration integers are interpolated. One protocol round trip,
		// including BEGIN, with no session-level settings left in the pool.
		lockMS := max(1, min(remaining/2, 1500*time.Millisecond).Milliseconds())
		opts.BeginQuery = fmt.Sprintf("BEGIN; SET LOCAL statement_timeout = %d; SET LOCAL lock_timeout = %d", remaining.Milliseconds(), lockMS)
	}
	tx, err := conn.BeginTx(ctx, opts)
	if err != nil {
		conn.Release()
		return nil, nil, err
	}
	return tx, func() {
		Rollback(ctx, tx)
		conn.Release()
	}, nil
}

// WithTx preserves TodoCal's settings-row lock and its timezone snapshot.
func WithTx(ctx context.Context, pool *pgxpool.Pool, userID string, fn func(pgx.Tx, string) error) error {
	var zone string
	return withLock(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT timezone FROM settings WHERE user_id=$1 FOR UPDATE`, userID).Scan(&zone)
	}, func(tx pgx.Tx) error { return fn(tx, zone) })
}

// WithAccount serializes a product's operations without depending on another
// product's settings. The weaker lock permits concurrent foreign key checks.
func WithAccount(ctx context.Context, pool *pgxpool.Pool, userID string, fn func(pgx.Tx) error) error {
	return withLock(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT 1 FROM users WHERE id=$1 FOR NO KEY UPDATE`, userID).Scan(nil)
	}, fn)
}

func withLock(ctx context.Context, pool *pgxpool.Pool, lock func(context.Context, pgx.Tx) error, fn func(pgx.Tx) error) error {
	tx, cleanup, err := Begin(ctx, pool)
	if err != nil {
		return err
	}
	finishHold := func() {}
	defer func() { cleanup(); finishHold() }()
	lockCtx, finishAcquire := diagnostics.StartStage(ctx, diagnostics.AccountLockAcquire)
	err = lock(lockCtx, tx)
	finishAcquire()
	if err != nil {
		return err
	}
	_, finishHold = diagnostics.StartStage(ctx, diagnostics.AccountLockHold)
	if err = fn(tx); err != nil {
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
