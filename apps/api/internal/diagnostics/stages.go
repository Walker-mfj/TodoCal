package diagnostics

import (
	"context"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
	"sync"
	"time"
)

type Stage string

const (
	PasswordWait                   Stage = "auth.password_wait"
	AnalyticsPeriod                Stage = "analytics.period"
	PlanningSettle                 Stage = "planning.settle"
	PlanningMaterialize            Stage = "planning.materialize"
	CalendarLoadDays               Stage = "calendar.load_days"
	CalendarLoadLiveTasks          Stage = "calendar.load_live_tasks"
	CalendarLoadOverlappingHistory Stage = "calendar.load_overlapping_history"
	CalendarLoadWarnings           Stage = "calendar.load_warnings"
	AccountLockAcquire             Stage = "account.lock_acquire"
	AccountLockHold                Stage = "account.lock_hold"
)

var stages = map[Stage]bool{PasswordWait: true, AnalyticsPeriod: true, PlanningSettle: true, PlanningMaterialize: true, CalendarLoadDays: true, CalendarLoadLiveTasks: true, CalendarLoadOverlappingHistory: true, CalendarLoadWarnings: true, AccountLockAcquire: true, AccountLockHold: true}

// Duration includes nested stages. DB counts/timings belong exclusively to the
// innermost stage; they are client elapsed times, not PostgreSQL execution time.
type StageMetrics struct {
	Calls      int     `json:"calls"`
	Queries    int     `json:"queries"`
	Acquires   int     `json:"acquires"`
	DurationMS float64 `json:"duration_ms"`
	QueryMS    float64 `json:"query_ms"`
	AcquireMS  float64 `json:"acquire_ms"`
}
type stageKey struct{}
type stageRun struct {
	name    Stage
	metrics StageMetrics
}

func StartStage(ctx context.Context, name Stage) (context.Context, func()) {
	s := from(ctx)
	if s == nil || !stages[name] {
		return ctx, func() {}
	}
	started := time.Now()
	run := &stageRun{name: name}
	var span trace.Span
	s.mu.Lock()
	if s.operations == nil {
		s.operations = make(map[Stage]StageMetrics)
	}
	if tracingEnabled.Load() && trace.SpanContextFromContext(ctx).IsSampled() && s.stageSpans < 16 {
		s.stageSpans++
		ctx, span = tracer.Start(ctx, string(name))
	}
	s.mu.Unlock()
	ctx = context.WithValue(ctx, stageKey{}, run)
	return ctx, sync.OnceFunc(func() {
		s.mu.Lock()
		metrics := run.metrics
		metrics.Calls = 1
		metrics.DurationMS = float64(time.Since(started).Microseconds()) / 1000
		total := s.operations[name]
		total.Calls += metrics.Calls
		total.Queries += metrics.Queries
		total.Acquires += metrics.Acquires
		total.DurationMS += metrics.DurationMS
		total.QueryMS += metrics.QueryMS
		total.AcquireMS += metrics.AcquireMS
		s.operations[name] = total
		s.mu.Unlock()
		if span != nil {
			span.SetAttributes(attribute.Int("db.query.count", metrics.Queries), attribute.Float64("db.query.duration_ms", metrics.QueryMS), attribute.Int("db.acquire.count", metrics.Acquires), attribute.Float64("db.acquire.duration_ms", metrics.AcquireMS))
			span.End()
		}
	})
}

// StageSummary returns a copy, including unsampled requests, for diagnostics and
// query-budget tests. Its size is bounded by the fixed stage allowlist.
func StageSummary(ctx context.Context) map[string]StageMetrics {
	if s := from(ctx); s != nil {
		s.mu.Lock()
		defer s.mu.Unlock()
		return stageSummary(s)
	}
	return nil
}
func stageSummary(s *state) map[string]StageMetrics {
	out := make(map[string]StageMetrics, len(s.operations))
	for name, metrics := range s.operations {
		out[string(name)] = metrics
	}
	return out
}
