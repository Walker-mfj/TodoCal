package services_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/services"
)

const regressionBaselinePath = "testdata/performance_regression_v1.json"

type regressionScenario struct {
	name, state string
	size, days  int
}

func regressionScenarios() []regressionScenario {
	var result []regressionScenario
	for _, size := range []int{150, 1000} {
		for _, state := range []string{"settled", "unsettled"} {
			for _, scenario := range []struct {
				name string
				days int
			}{{"calendar_1", 1}, {"calendar_7", 7}, {"calendar_42", 42}, {"calendar_93", 93}, {"week", 0}, {"month", 0}} {
				result = append(result, regressionScenario{fmt.Sprintf("tasks_%d/%s/%s", size, state, scenario.name), state, size, scenario.days})
			}
		}
	}
	return result
}

type regressionCase struct {
	// Integer ceilings are the reviewed main measurements, without headroom.
	Metrics            map[string]int64 `json:"metrics"`
	Counts             map[string]int   `json:"counts"`
	FixtureFingerprint string           `json:"fixtureFingerprint"`
	AfterCounts        map[string]int   `json:"afterCounts"`
	AfterFingerprint   string           `json:"afterFingerprint"`
	OutputFingerprint  string           `json:"outputFingerprint"`
}

type regressionBaseline struct {
	Version        int                       `json:"version"`
	Fixture        string                    `json:"fixture"`
	SourceRevision string                    `json:"sourceRevision"`
	Cases          map[string]regressionCase `json:"cases"`
}

var regressionMetricNames = []string{"queries/op", "tx/op", "settle-queries/op", "materialize-queries/op", "calendar-read-queries/op", "analytics-queries/op"}
var regressionHash = regexp.MustCompile(`^[0-9a-f]{64}$`)
var regressionRevision = regexp.MustCompile(`^[0-9a-f]{40}$`)

func validateRegressionBaseline(b regressionBaseline) error {
	if b.Version != 1 || b.Fixture != "transaction-v1" || !regressionRevision.MatchString(b.SourceRevision) {
		return fmt.Errorf("invalid version, fixture or source revision")
	}
	if len(b.Cases) != len(regressionScenarios()) {
		return fmt.Errorf("case coverage: got %d, want 24", len(b.Cases))
	}
	for _, scenario := range regressionScenarios() {
		c, ok := b.Cases[scenario.name]
		if !ok {
			return fmt.Errorf("missing case %s", scenario.name)
		}
		if len(c.Metrics) != len(regressionMetricNames) {
			return fmt.Errorf("%s: metric coverage", scenario.name)
		}
		for _, metric := range regressionMetricNames {
			value, ok := c.Metrics[metric]
			if !ok || value < 0 {
				return fmt.Errorf("%s: missing or invalid metric %s", scenario.name, metric)
			}
			// Period also uses calendar.load_days; only Calendar's analytics
			// bucket is intentionally inactive.
			unused := metric == "analytics-queries/op" && scenario.days != 0
			if (unused && value != 0) || (!unused && value == 0) {
				return fmt.Errorf("%s: invalid active/inactive metric %s=%d", scenario.name, metric, value)
			}
		}
		for _, counts := range []map[string]int{c.Counts, c.AfterCounts} {
			if len(counts) != len(performanceEvidenceTables) {
				return fmt.Errorf("%s: count coverage", scenario.name)
			}
			for _, table := range performanceEvidenceTables {
				if n, ok := counts[table]; !ok || n < 0 {
					return fmt.Errorf("%s: missing or invalid count %s", scenario.name, table)
				}
			}
		}
		if !regressionHash.MatchString(c.FixtureFingerprint) || !regressionHash.MatchString(c.AfterFingerprint) || !regressionHash.MatchString(c.OutputFingerprint) {
			return fmt.Errorf("%s: missing or invalid semantic fingerprint", scenario.name)
		}
	}
	return nil
}

func compareRegressionCase(name string, want, got regressionCase) error {
	if len(got.Metrics) != len(want.Metrics) {
		return fmt.Errorf("%s: metric coverage changed", name)
	}
	for _, metric := range regressionMetricNames {
		budget, budgetOK := want.Metrics[metric]
		value, valueOK := got.Metrics[metric]
		if !budgetOK || !valueOK || value < 0 {
			return fmt.Errorf("%s: missing or invalid metric %s", name, metric)
		}
		if value > budget {
			return fmt.Errorf("%s: %s=%d exceeds reviewed budget %d", name, metric, value, budget)
		}
	}
	if !reflect.DeepEqual(want.Counts, got.Counts) || want.FixtureFingerprint != got.FixtureFingerprint {
		return fmt.Errorf("%s: input fixture changed", name)
	}
	if !reflect.DeepEqual(want.AfterCounts, got.AfterCounts) || want.AfterFingerprint != got.AfterFingerprint || want.OutputFingerprint != got.OutputFingerprint {
		return fmt.Errorf("%s: persisted state or business output changed", name)
	}
	return nil
}

func regressionMetrics(scenario regressionScenario, queries int64, stages map[string]diagnostics.StageMetrics) (map[string]int64, error) {
	required := []diagnostics.Stage{diagnostics.AccountLockAcquire, diagnostics.AccountLockHold, diagnostics.PlanningSettle, diagnostics.PlanningMaterialize}
	if scenario.days == 0 {
		required = append(required, diagnostics.AnalyticsPeriod, diagnostics.CalendarLoadDays)
	} else {
		required = append(required, performanceOperationStages["calendar-read"]...)
	}
	for _, stage := range required {
		value, ok := stages[string(stage)]
		if !ok || value.Calls <= 0 {
			return nil, fmt.Errorf("missing diagnostic stage %s", stage)
		}
		if stage != diagnostics.AccountLockHold && value.Queries <= 0 {
			return nil, fmt.Errorf("missing query instrumentation in stage %s", stage)
		}
	}
	tx := stages[string(diagnostics.AccountLockAcquire)].Calls
	if tx != stages[string(diagnostics.AccountLockHold)].Calls || tx != stages[string(diagnostics.PlanningSettle)].Calls || (scenario.state == "settled" && tx != 1) || (scenario.state == "unsettled" && tx < 2) {
		return nil, fmt.Errorf("incomplete transaction/settlement diagnostics")
	}
	stageQueries := 0
	for _, stage := range stages {
		if stage.Queries < 0 {
			return nil, fmt.Errorf("negative diagnostic query count")
		}
		stageQueries += stage.Queries
	}
	if queries < int64(stageQueries+2*tx) {
		return nil, fmt.Errorf("total SQL count omits stage or transaction/control statements")
	}
	operations := performanceOperations{}
	operations.add(stages)
	metrics := map[string]int64{"queries/op": queries, "tx/op": int64(tx)}
	for name, value := range operations {
		metrics[name+"-queries/op"] = int64(value.Queries)
	}
	return metrics, nil
}

func readRegressionBaseline(t *testing.T) regressionBaseline {
	t.Helper()
	data, err := os.ReadFile(regressionBaselinePath)
	if err != nil {
		t.Fatal(err)
	}
	var b regressionBaseline
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&b); err != nil {
		t.Fatal(err)
	}
	if err := validateRegressionBaseline(b); err != nil {
		t.Fatal(err)
	}
	return b
}

// Uses precisely the transactional benchmark's measured context boundary.
// Fixture setup, semantic evidence reads and cleanup never use that context.
func TestPerformanceRegression(t *testing.T) {
	record := os.Getenv("PERF_REGRESSION_RECORD")
	var baseline regressionBaseline
	if record != "" {
		if os.Getenv("CI") != "" {
			t.Fatal("recording performance budgets is forbidden in CI")
		}
		if !regressionRevision.MatchString(os.Getenv("PERF_REGRESSION_SOURCE")) {
			t.Fatal("PERF_REGRESSION_SOURCE must identify the measured 40-character revision")
		}
	} else {
		baseline = readRegressionBaseline(t)
	}
	if os.Getenv("PERF_TEST_DATABASE_URL") == "" {
		if record != "" {
			t.Fatal("PERF_TEST_DATABASE_URL required for recording")
		}
		t.Skip("PERF_TEST_DATABASE_URL required; baseline schema validated")
	}
	measuredCases := regressionBaseline{Version: 1, Fixture: "transaction-v1", SourceRevision: os.Getenv("PERF_REGRESSION_SOURCE"), Cases: map[string]regressionCase{}}
	for _, scenario := range regressionScenarios() {
		t.Run(scenario.name, func(t *testing.T) {
			f := newCommittedPerformanceFixture(t, scenario.size, scenario.state)
			setup, cancelSetup := context.WithTimeout(context.Background(), 2*time.Minute)
			if err := f.reset(setup); err != nil {
				cancelSetup()
				t.Fatal(err)
			}
			before := readPerformanceRows(t, setup, f.pool, f.user)
			cancelSetup()
			if len(before["tasks"]) < scenario.size || len(before["recurrence_series"]) != 1 || len(before["focus_sessions"]) != 3 || (scenario.state == "unsettled" && len(before["daily_snapshots"]) != 0) || (scenario.state == "settled" && len(before["daily_snapshots"]) == 0) {
				t.Fatal("missing task, recurrence, focus or settlement workload")
			}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			n := &atomic.Int64{}
			measured := diagnostics.WithRequest(context.WithValue(ctx, performanceQueryKey{}, n), "")
			var output any
			var err error
			if scenario.days == 0 {
				output, err = f.period(measured, scenario.name[strings.LastIndex(scenario.name, "/")+1:])
			} else {
				output, err = f.calendar(measured, scenario.days)
			}
			cancel()
			if err != nil {
				t.Fatal(err)
			}
			metrics, err := regressionMetrics(scenario, n.Load(), diagnostics.StageSummary(measured))
			if err != nil {
				t.Fatal(err)
			}
			if scenario.days != 0 {
				if len(output.(map[string]any)["days"].([]services.Day)) != scenario.days {
					t.Fatal("missing calendar days")
				}
			} else {
				report := output.(services.Report)
				wantFocus, wantPomodoros := float64(1500), 1
				if strings.HasSuffix(scenario.name, "/month") {
					wantFocus, wantPomodoros = 3000, 2
				}
				if report.Metrics.Planned == 0 || report.Metrics.FocusSeconds != wantFocus || report.Metrics.Pomodoros != wantPomodoros || report.Comparison.Metrics.FocusSeconds != 1500 {
					t.Fatal("missing report task or current/comparison focus workload")
				}
			}
			evidenceCtx, cancelEvidence := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancelEvidence()
			evidence := makePerformanceEvidence(t, before, readPerformanceRows(t, evidenceCtx, f.pool, f.user), f.user, output)
			sum := sha256.Sum256(evidence.Output)
			got := regressionCase{metrics, evidence.Counts, evidence.FixtureFingerprint, evidence.AfterCounts, evidence.AfterFingerprint, hex.EncodeToString(sum[:])}
			measuredCases.Cases[scenario.name] = got
			t.Logf("deterministic metrics: %v", metrics)
			if record == "" {
				if err := compareRegressionCase(scenario.name, baseline.Cases[scenario.name], got); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
	if t.Failed() {
		return
	}
	if record != "" {
		if err := validateRegressionBaseline(measuredCases); err != nil {
			t.Fatal(err)
		}
		// Never overwrite a baseline or previous report. Publishing a reviewed
		// report into testdata is a separate, deliberate repository change.
		file, err := os.OpenFile(record, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			t.Fatal(err)
		}
		encoder := json.NewEncoder(file)
		encoder.SetIndent("", "  ")
		err = encoder.Encode(measuredCases)
		closeErr := file.Close()
		if err != nil || closeErr != nil {
			t.Fatalf("write report: %v; close: %v", err, closeErr)
		}
	}
}

func TestPerformanceRegressionRejectsBrokenBudgets(t *testing.T) {
	baseline := readRegressionBaseline(t)
	clone := func() regressionBaseline {
		var copy regressionBaseline
		if err := json.Unmarshal(canonicalJSON(t, baseline), &copy); err != nil {
			t.Fatal(err)
		}
		return copy
	}
	name := regressionScenarios()[0].name
	for _, metric := range regressionMetricNames {
		t.Run("exceed/"+metric, func(t *testing.T) {
			got := clone().Cases[name]
			got.Metrics[metric]++
			if err := compareRegressionCase(name, baseline.Cases[name], got); err == nil {
				t.Fatal("accepted exceeded budget")
			}
		})
		t.Run("missing/"+metric, func(t *testing.T) {
			got := clone()
			delete(got.Cases[name].Metrics, metric)
			if validateRegressionBaseline(got) == nil || compareRegressionCase(name, baseline.Cases[name], got.Cases[name]) == nil {
				t.Fatal("accepted missing metric")
			}
		})
	}
	gotMetric := clone()
	delete(gotMetric.Cases[name].Metrics, "queries/op")
	gotMetric.Cases[name].Metrics["unknown"] = 1
	if validateRegressionBaseline(gotMetric) == nil || compareRegressionCase(name, baseline.Cases[name], gotMetric.Cases[name]) == nil {
		t.Fatal("accepted substituted metric")
	}
	for _, scenario := range regressionScenarios() {
		got := clone()
		delete(got.Cases, scenario.name)
		if validateRegressionBaseline(got) == nil {
			t.Fatalf("accepted missing case %s", scenario.name)
		}
	}
	got := clone()
	delete(got.Cases, name)
	got.Cases["unknown"] = baseline.Cases[name]
	if validateRegressionBaseline(got) == nil {
		t.Fatal("accepted substituted case")
	}
	for _, mutation := range []func(*regressionCase){
		func(c *regressionCase) { c.Counts["tasks"]-- },
		func(c *regressionCase) { c.AfterCounts["daily_plan_entries"]-- },
		func(c *regressionCase) { c.FixtureFingerprint = strings.Repeat("a", 64) },
		func(c *regressionCase) { c.AfterFingerprint = strings.Repeat("a", 64) },
		func(c *regressionCase) { c.OutputFingerprint = strings.Repeat("a", 64) },
	} {
		c := clone().Cases[name]
		c.Metrics["queries/op"] = 1 // Lower SQL cannot compensate for lost work.
		mutation(&c)
		if compareRegressionCase(name, baseline.Cases[name], c) == nil {
			t.Fatal("accepted changed semantic workload")
		}
	}
}

func TestPerformanceRegressionRejectsMissingDiagnostics(t *testing.T) {
	scenario := regressionScenarios()[0]
	stages := map[string]diagnostics.StageMetrics{}
	for _, stage := range []diagnostics.Stage{diagnostics.AccountLockAcquire, diagnostics.AccountLockHold, diagnostics.PlanningSettle, diagnostics.PlanningMaterialize, diagnostics.CalendarLoadDays, diagnostics.CalendarLoadLiveTasks, diagnostics.CalendarLoadOverlappingHistory, diagnostics.CalendarLoadWarnings} {
		stages[string(stage)] = diagnostics.StageMetrics{Calls: 1, Queries: 1}
	}
	if _, err := regressionMetrics(scenario, 10, stages); err != nil {
		t.Fatal(err)
	}
	for name, stage := range stages {
		delete(stages, name)
		if _, err := regressionMetrics(scenario, 10, stages); err == nil {
			t.Fatalf("accepted missing stage %s", name)
		}
		stages[name] = stage
		if name != string(diagnostics.AccountLockHold) {
			stages[name] = diagnostics.StageMetrics{Calls: 1}
			if _, err := regressionMetrics(scenario, 10, stages); err == nil {
				t.Fatalf("accepted missing query instrumentation in stage %s", name)
			}
			stages[name] = stage
		}
	}
	if _, err := regressionMetrics(scenario, 1, stages); err == nil {
		t.Fatal("accepted missing total query instrumentation")
	}
	scenario.days = 0
	if _, err := regressionMetrics(scenario, 10, stages); err == nil {
		t.Fatal("accepted missing analytics stage")
	}
}
