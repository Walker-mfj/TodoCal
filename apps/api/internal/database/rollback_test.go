package database

import (
	"context"
	"errors"
	"focuscalendar/internal/diagnostics"
	"github.com/jackc/pgx/v5"
	"testing"
	"time"
)

type rollbackTx struct {
	pgx.Tx
	cleanup    context.Context
	entryError error
}

type closedRollbackError struct{}

func (closedRollbackError) Error() string     { return "conn closed" }
func (closedRollbackError) SafeToRetry() bool { return true }

type tracedRollbackTx struct {
	pgx.Tx
	failure error
}

func (tx tracedRollbackTx) Rollback(ctx context.Context) error {
	tr := diagnostics.PGTracer{}
	query := tr.TraceQueryStart(ctx, nil, pgx.TraceQueryStartData{SQL: "rollback"})
	tr.TraceQueryEnd(query, nil, pgx.TraceQueryEndData{Err: tx.failure})
	return tx.failure
}
func TestClosedRollbackDoesNotMaskCanceledQuery(t *testing.T) {
	for _, tc := range []struct {
		name         string
		cleanup      error
		wantCanceled bool
	}{
		{"closed connection", closedRollbackError{}, true},
		{"independent failure", errors.New("rollback failure after submission"), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(diagnostics.WithRequest(context.Background(), ""))
			cancel()
			tr := diagnostics.PGTracer{}
			query := tr.TraceQueryStart(ctx, nil, pgx.TraceQueryStartData{})
			tr.TraceQueryEnd(query, nil, pgx.TraceQueryEndData{Err: context.Canceled})
			Rollback(ctx, tracedRollbackTx{failure: tc.cleanup})
			if got := diagnostics.CancelRequest(ctx, context.Canceled); got != tc.wantCanceled {
				t.Fatalf("cancellation=%t, context=%v", got, diagnostics.SafeContext(ctx))
			}
		})
	}
}

func (tx *rollbackTx) Rollback(ctx context.Context) error {
	tx.cleanup = ctx
	tx.entryError = ctx.Err()
	return nil
}

func TestRollbackCleanupIsBoundedAndDetached(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	tx := &rollbackTx{}
	Rollback(ctx, tx)
	deadline, ok := tx.cleanup.Deadline()
	if !ok || time.Until(deadline) > 5*time.Second {
		t.Fatal("cleanup must have a short deadline")
	}
	if tx.cleanup.Err() != context.Canceled {
		t.Fatal("cleanup context not released")
	}
	if tx.entryError != nil {
		t.Fatal("cleanup inherited cancellation")
	}
}
