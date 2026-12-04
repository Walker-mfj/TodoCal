package diagnostics

import (
	"context"
	"github.com/jackc/pgx/v5"
	sdk "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"testing"
)

func TestStageAccountingAndIndependentSpanBudget(t *testing.T) {
	rec := tracetest.NewSpanRecorder()
	provider := sdk.NewTracerProvider(sdk.WithSampler(sdk.AlwaysSample()), sdk.WithSpanProcessor(rec))
	old := tracer
	tracer = provider.Tracer("test")
	tracingEnabled.Store(true)
	defer func() { tracer = old; tracingEnabled.Store(false); _ = provider.Shutdown(context.Background()) }()
	ctx, root := tracer.Start(WithRequest(context.Background(), ""), "root")
	SetRoute(ctx, "GET /api/v1/calendar")
	tr := PGTracer{}
	query := func(ctx context.Context) {
		q := tr.TraceQueryStart(ctx, nil, pgx.TraceQueryStartData{})
		tr.TraceQueryEnd(q, nil, pgx.TraceQueryEndData{})
	}
	for range 10 {
		query(ctx)
	}
	outer, done := StartStage(ctx, PlanningSettle)
	query(outer)
	inner, finish := StartStage(outer, PlanningMaterialize)
	for range 3 {
		query(inner)
	}
	finish()
	done()
	for range 30 {
		_, end := StartStage(ctx, CalendarLoadDays)
		end()
	}
	root.End()
	summary := StageSummary(ctx)
	if summary[string(PlanningSettle)].Queries != 1 || summary[string(PlanningMaterialize)].Queries != 3 || summary[string(CalendarLoadDays)].Calls != 30 {
		t.Fatal(summary)
	}
	if len(rec.Ended()) != 25 {
		t.Fatalf("want root + eight DB + sixteen stage spans, got %d", len(rec.Ended()))
	}
	for _, span := range rec.Ended() {
		if span.Name() == string(PlanningSettle) && span.Parent().SpanID() != root.SpanContext().SpanID() {
			t.Fatal("detached stage")
		}
	}
}

func TestPanicOverridesCanceledOutcome(t *testing.T) {
	ctx, cancel := context.WithCancel(WithRequest(context.Background(), ""))
	cancel()
	if !CancelRequest(ctx, context.Canceled) {
		t.Fatal("not canceled")
	}
	RecordPanic(ctx)
	if from(ctx).canceled || SafeContext(ctx)["error_category"] != "panic" {
		t.Fatal("panic masked by cancellation")
	}
}

func TestUnsampledStagesAndSafeCorrelation(t *testing.T) {
	ctx := WithRequest(context.Background(), "")
	ctx, end := StartStage(ctx, CalendarLoadDays)
	q := PGTracer{}.TraceQueryStart(ctx, nil, pgx.TraceQueryStartData{})
	PGTracer{}.TraceQueryEnd(q, nil, pgx.TraceQueryEndData{})
	end()
	if StageSummary(ctx)[string(CalendarLoadDays)].Queries != 1 {
		t.Fatal("unsampled metrics missing")
	}
	safe := safeLog(map[string]any{"event": "http_request_completed", "trace_id": "11111111111111111111111111111111", "span_id": "2222222222222222", "outcome": "canceled", "operations": map[string]any{"calendar.load_days": map[string]any{"queries": float64(7), "secret": "private"}, "private": map[string]any{"queries": float64(8)}}})
	if safe["span"] == nil || safe["outcome"] != "canceled" {
		t.Fatal(safe)
	}
	ops, ok := safe["operations"].(map[string]any)
	if !ok || len(ops) != 1 || len(ops["calendar.load_days"].(map[string]any)) != 1 {
		t.Fatal(safe)
	}
	invalid := safeLog(map[string]any{"event": "http_request_completed", "trace_id": "secret", "span_id": "2222222222222222", "span": map[string]any{"trace_id": "untrusted"}})
	if invalid["span"] != nil {
		t.Fatal(invalid)
	}
}

func TestAnalyticsStageKeepsNestedQueryAttribution(t *testing.T) {
	ctx := WithRequest(context.Background(), "")
	analytics, finish := StartStage(ctx, Stage("analytics.period"))
	tr := PGTracer{}
	q := tr.TraceQueryStart(analytics, nil, pgx.TraceQueryStartData{})
	tr.TraceQueryEnd(q, nil, pgx.TraceQueryEndData{})
	child, end := StartStage(analytics, CalendarLoadDays)
	q = tr.TraceQueryStart(child, nil, pgx.TraceQueryStartData{})
	tr.TraceQueryEnd(q, nil, pgx.TraceQueryEndData{})
	end()
	finish()
	summary := StageSummary(ctx)
	if summary["analytics.period"].Queries != 1 || summary["calendar.load_days"].Queries != 1 {
		t.Fatalf("nested queries must belong to their innermost stage: %+v", summary)
	}
	if summary["analytics.period"].DurationMS < summary["calendar.load_days"].DurationMS {
		t.Fatal("outer duration must include nested work")
	}
	safe := safeLog(map[string]any{"event": "http_request_completed", "operations": map[string]any{"analytics.period": map[string]any{"queries": float64(1)}}})
	ops, ok := safe["operations"].(map[string]any)
	if !ok || len(ops) != 1 {
		t.Fatal("analytics summary removed from safe log")
	}
}
