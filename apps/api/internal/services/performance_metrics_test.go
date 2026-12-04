package services_test

import (
	"focuscalendar/internal/diagnostics"
	"testing"
)

// Query counts are exclusive to the innermost stage. Durations remain inclusive;
// there is intentionally no sum-of-stage-duration metric.
type performanceOperations map[string]diagnostics.StageMetrics

var performanceOperationStages = map[string][]diagnostics.Stage{
	"settle":        {diagnostics.PlanningSettle},
	"materialize":   {diagnostics.PlanningMaterialize},
	"calendar-read": {diagnostics.CalendarLoadDays, diagnostics.CalendarLoadLiveTasks, diagnostics.CalendarLoadOverlappingHistory, diagnostics.CalendarLoadWarnings},
	"analytics":     {diagnostics.AnalyticsPeriod},
}

func (totals performanceOperations) add(summary map[string]diagnostics.StageMetrics) {
	for name, stages := range performanceOperationStages {
		total := totals[name]
		for _, stage := range stages {
			value := summary[string(stage)]
			total.Queries += value.Queries
			total.DurationMS += value.DurationMS
		}
		totals[name] = total
	}
}

func (totals performanceOperations) averages(iterations int) map[string]float64 {
	out := map[string]float64{}
	if iterations <= 0 {
		return out
	}
	for name, total := range totals {
		out[name+"-queries/op"] = float64(total.Queries) / float64(iterations)
		out[name+"-ms/op"] = total.DurationMS / float64(iterations)
	}
	return out
}

func TestPerformanceOperationAveragesPreserveNestedAccounting(t *testing.T) {
	totals := performanceOperations{}
	totals.add(map[string]diagnostics.StageMetrics{
		"planning.settle":          {Queries: 8, DurationMS: 40},
		"planning.materialize":     {Queries: 3, DurationMS: 10},
		"calendar.load_days":       {Queries: 5, DurationMS: 6},
		"calendar.load_live_tasks": {Queries: 1, DurationMS: 2},
		"analytics.period":         {Queries: 11, DurationMS: 20},
	})
	totals.add(map[string]diagnostics.StageMetrics{
		"planning.settle":        {Queries: 4, DurationMS: 20},
		"planning.materialize":   {Queries: 1, DurationMS: 4},
		"calendar.load_days":     {Queries: 3, DurationMS: 2},
		"calendar.load_warnings": {Queries: 1, DurationMS: 2},
		"analytics.period":       {Queries: 7, DurationMS: 12},
	})
	want := map[string]float64{"settle-queries/op": 6, "settle-ms/op": 30, "materialize-queries/op": 2, "materialize-ms/op": 7, "calendar-read-queries/op": 5, "calendar-read-ms/op": 6, "analytics-queries/op": 9, "analytics-ms/op": 16}
	got := totals.averages(2)
	if len(got) != len(want) {
		t.Fatalf("unexpected metrics: %+v", got)
	}
	for name, value := range want {
		if got[name] != value {
			t.Errorf("%s: got %v want %v", name, got[name], value)
		}
	}
}
