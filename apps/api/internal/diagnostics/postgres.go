package diagnostics

import (
	"context"
	"errors"
	"go.opentelemetry.io/otel/trace"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PGTracer struct{}
type dbKey string
type dbCall struct {
	start       time.Time
	contextDone bool
	span        trace.Span
}

func beginDB(ctx context.Context, key dbKey) context.Context {
	if !Active(ctx) {
		return ctx
	}
	var span trace.Span
	s := from(ctx)
	s.mu.Lock()
	if tracingEnabled.Load() && s.operation != "api.request" && s.spans < 8 && trace.SpanContextFromContext(ctx).IsSampled() {
		s.spans++
		ctx, span = tracer.Start(ctx, s.operation+"."+string(key), trace.WithSpanKind(trace.SpanKindClient))
	}
	s.mu.Unlock()
	return context.WithValue(ctx, key, dbCall{time.Now(), ctx.Err() != nil, span})
}
func endDB(ctx context.Context, key dbKey, err error) {
	s := from(ctx)
	if s == nil {
		return
	}
	call, ok := ctx.Value(key).(dbCall)
	if !ok {
		return
	}
	category := ""
	cleanupAfterCancel, _ := ctx.Value(cleanupKey{}).(bool)
	secondaryCleanup := cleanupAfterCancel && pgconn.SafeToRetry(err)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) && !secondaryCleanup {
		category = Category(err, string(key))
	}
	if category == "request_cancelled" && cancellationOnly(err) && ctx.Err() == context.Canceled {
		finishSpan(call.span, "")
	} else {
		finishSpan(call.span, category)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if run, ok := ctx.Value(stageKey{}).(*stageRun); ok {
		elapsed := float64(time.Since(call.start).Microseconds()) / 1000
		if key == "pool_acquire" {
			run.metrics.Acquires++
			run.metrics.AcquireMS += elapsed
		} else {
			run.metrics.Queries++
			run.metrics.QueryMS += elapsed
		}
	}
	if key == "pool_acquire" {
		s.acquire += time.Since(call.start)
		s.acquires++
	} else {
		s.query += time.Since(call.start)
		s.queries++
	}
	s.contextDone = s.contextDone || call.contextDone
	// No rows is commonly an expected domain outcome, not a failed DB operation.
	if category != "" {
		if category != "request_cancelled" && s.category != "" && s.category != "request_cancelled" && !s.categoryHandled {
			s.additionalDBFailure = true
		}
		if s.category == "" || s.category == "request_cancelled" || s.categoryHandled {
			s.stage = string(key)
			s.category = category
		}
		if category != "request_cancelled" {
			s.categoryHandled = false
			s.canceled = false
		}
	}
}
func (PGTracer) TraceAcquireStart(ctx context.Context, _ *pgxpool.Pool, _ pgxpool.TraceAcquireStartData) context.Context {
	return beginDB(ctx, "pool_acquire")
}
func (PGTracer) TraceAcquireEnd(ctx context.Context, _ *pgxpool.Pool, data pgxpool.TraceAcquireEndData) {
	endDB(ctx, "pool_acquire", data.Err)
}
func (PGTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	return beginDB(ctx, "query")
}
func (PGTracer) TraceQueryEnd(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryEndData) {
	endDB(ctx, "query", data.Err)
}

// LogPool uses interval deltas, never cumulative counters mislabeled as request
// timings. The caller cancels ctx before closing pool.
func LogPool(ctx context.Context, pool *pgxpool.Pool, logger *slog.Logger, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	prev := pool.Stat()
	since := time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			stat := pool.Stat()
			logger.InfoContext(ctx, "database pool", "event", "db_pool_summary", "trace_export_errors_total", traceExportErrors.Load(), "interval_ms", now.Sub(since).Milliseconds(), "acquired_conns", stat.AcquiredConns(), "idle_conns", stat.IdleConns(), "total_conns", stat.TotalConns(), "max_conns", stat.MaxConns(), "empty_acquire_delta", stat.EmptyAcquireCount()-prev.EmptyAcquireCount(), "canceled_acquire_delta", stat.CanceledAcquireCount()-prev.CanceledAcquireCount(), "acquire_duration_delta_ms", (stat.AcquireDuration() - prev.AcquireDuration()).Milliseconds())
			prev = stat
			since = now
		}
	}
}
