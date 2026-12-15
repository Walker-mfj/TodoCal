package services_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"sort"
	"strings"
	"testing"

	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/perftest"
	"focuscalendar/internal/services"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Shared with the timed benchmark: evidence is captured AFTER recurrence setup,
// not from Seed's earlier manifest, and before the measured operation.
func setupCalendarPerformanceFixture(t testing.TB, ctx context.Context, tx pgx.Tx, size int, state string) string {
	t.Helper()
	m, err := perftest.Seed(ctx, tx, perftest.Options{Profile: perftest.Profile{Name: "benchmark", Accounts: 1, TasksPerAccount: size}, Seed: 65, AsOf: performanceClock, State: state})
	if err != nil {
		t.Fatal(err)
	}
	user := m.Accounts[0].ID
	date, endDate := "2030-03-20", "2030-06-30"
	_, err = services.CreateSeries(ctx, tx, user, "UTC", performanceClock, models.SeriesInput{Task: models.TaskInput{Title: "synthetic recurrence", Priority: "medium", ScheduledDate: &date}, Cadence: "daily", EndDate: &endDate})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, "ANALYZE"); err != nil {
		t.Fatal(err)
	}
	return user
}
func executeCalendarPerformance(ctx context.Context, tx pgx.Tx, user, state string, days int) (any, error) {
	if state == "unsettled" {
		for {
			done, err := services.Settle(ctx, tx, user, "UTC", performanceClock)
			if err != nil {
				return nil, err
			}
			if done {
				break
			}
		}
	}
	params := services.Parameters{Query: url.Values{"from": {"2030-03-01"}, "to": {localdate.Add("2030-03-01", days)}}}
	return services.CalendarCommand(ctx, tx, services.Principal{User: models.User{ID: user}}, "UTC", performanceClock, nil, params)
}

type performanceEvidenceCase struct {
	Counts             map[string]int  `json:"counts"`
	FixtureFingerprint string          `json:"fixtureFingerprint"`
	AfterCounts        map[string]int  `json:"afterCounts"`
	AfterFingerprint   string          `json:"afterFingerprint"`
	Output             json.RawMessage `json:"output"`
}
type performanceEvidence struct {
	Version int                                `json:"version"`
	Cases   map[string]performanceEvidenceCase `json:"cases"`
}

// These are the persisted domain inputs consumed by Calendar/Period, including
// full event before/after state, snapshots, recurrence and focus attribution.
var performanceEvidenceTables = []string{"users", "settings", "groups", "recurrence_series", "tasks", "task_events", "daily_snapshots", "daily_plan_entries", "recurrence_exceptions", "planning_state", "focus_sessions", "focus_intervals"}

type evidenceQuery interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}
type evidenceRows map[string][]map[string]any

func readPerformanceRows(t testing.TB, ctx context.Context, db evidenceQuery, user string) evidenceRows {
	t.Helper()
	result := evidenceRows{}
	for _, table := range performanceEvidenceTables {
		ownerColumn := "user_id"
		if table == "users" {
			ownerColumn = "id"
		}
		rows, err := db.Query(ctx, "SELECT to_jsonb(r) FROM "+pgx.Identifier{table}.Sanitize()+" r WHERE "+ownerColumn+"=$1", user)
		if err != nil {
			t.Fatal(err)
		}
		result[table] = []map[string]any{}
		for rows.Next() {
			var raw []byte
			if err = rows.Scan(&raw); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			var row map[string]any
			if err = json.Unmarshal(raw, &row); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			// Migration 30 added an optional deadline. Its absence has the
			// same meaning as legacy NULL. Keep every actual deadline in
			// both fingerprints so unexpected activation fails the budget.
			if table == "recurrence_series" && row["stop_undo_expires_at"] == nil {
				delete(row, "stop_undo_expires_at")
			}
			result[table] = append(result[table], row)
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			t.Fatal(err)
		}
	}
	return result
}
func canonicalJSON(t testing.TB, value any) []byte {
	t.Helper()
	b, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// IDs are replaced with semantic identities, never erased. References in nested
// event/snapshot JSON and business responses use the SAME map. Unknown UUIDs or
// ambiguous identities fail closed. Response slice order is left untouched.
func normalizePerformanceValue(value any, identities map[string]string) (any, error) {
	switch v := value.(type) {
	case string:
		if id, ok := identities[v]; ok {
			return id, nil
		}
		if _, err := uuid.Parse(v); err == nil {
			return nil, fmt.Errorf("unmapped UUID %s", v)
		}
		return v, nil
	case []any:
		out := make([]any, len(v))
		for i, item := range v {
			n, err := normalizePerformanceValue(item, identities)
			if err != nil {
				return nil, err
			}
			out[i] = n
		}
		return out, nil
	case map[string]any:
		out := map[string]any{}
		for k, item := range v {
			n, err := normalizePerformanceValue(item, identities)
			if err != nil {
				return nil, err
			}
			out[k] = n
		}
		return out, nil
	default:
		return v, nil
	}
}
func performanceIdentities(t testing.TB, rows evidenceRows, user string) map[string]string {
	t.Helper()
	ids := map[string]string{user: "account"}
	seen := map[string]string{}
	// Establish parent identities before dependents. Every logical field is still
	// fingerprinted later; these small keys establish only referential identity.
	fields := map[string][]string{"groups": {"name"}, "recurrence_series": {"template", "start_date"}, "tasks": {"title", "series_id", "original_occurrence_date"}, "focus_sessions": {"task_id", "kind", "started_at"}}
	for _, table := range []string{"groups", "recurrence_series", "tasks", "focus_sessions", "task_events"} {
		for _, row := range rows[table] {
			id, ok := row["id"].(string)
			if !ok {
				t.Fatalf("%s missing ID", table)
			}
			key := map[string]any{}
			if table == "task_events" {
				for k, v := range row {
					if k != "id" {
						key[k] = v
					}
				}
			} else {
				for _, field := range fields[table] {
					key[field] = row[field]
				}
			}
			normalized, err := normalizePerformanceValue(key, ids)
			if err != nil {
				t.Fatal(err)
			}
			identity := table + ":" + string(canonicalJSON(t, normalized))
			if old, exists := seen[identity]; exists && old != id {
				t.Fatalf("ambiguous semantic identity in %s", table)
			}
			seen[identity] = id
			ids[id] = identity
		}
	}
	return ids
}
func performanceFixtureEvidence(t testing.TB, rows evidenceRows, identities map[string]string) (map[string]int, string) {
	t.Helper()
	counts := map[string]int{}
	canonical := map[string][]string{}
	for _, table := range performanceEvidenceTables {
		counts[table] = len(rows[table])
		canonical[table] = []string{}
		// PostgreSQL allocates focus sequence globally, even across rollbacks.
		// Keep account-local order while ignoring the unrelated global offset.
		sequenceRank := map[float64]int{}
		if table == "focus_sessions" {
			sequences := []float64{}
			for _, row := range rows[table] {
				if sequence, ok := row["sequence"].(float64); ok {
					sequences = append(sequences, sequence)
				}
			}
			sort.Float64s(sequences)
			for i, sequence := range sequences {
				if _, exists := sequenceRank[sequence]; exists {
					t.Fatal("duplicate focus sequence")
				}
				sequenceRank[sequence] = i + 1
			}
		}
		for _, row := range rows[table] {
			if table == "focus_sessions" {
				clone := map[string]any{}
				for k, v := range row {
					clone[k] = v
				}
				if sequence, ok := row["sequence"].(float64); ok {
					clone["sequence"] = sequenceRank[sequence]
				}
				row = clone
			}
			v, err := normalizePerformanceValue(row, identities)
			if err != nil {
				t.Fatal(err)
			}
			canonical[table] = append(canonical[table], string(canonicalJSON(t, v)))
		}
		// SQL relations have no ordering; keep duplicates, but sort full normalized
		// rows. This does NOT sort business response arrays.
		sort.Strings(canonical[table])
	}
	sum := sha256.Sum256(canonicalJSON(t, canonical))
	return counts, hex.EncodeToString(sum[:])
}
func makePerformanceEvidence(t testing.TB, before, after evidenceRows, user string, output any) performanceEvidenceCase {
	t.Helper()
	ids := performanceIdentities(t, after, user)
	counts, fingerprint := performanceFixtureEvidence(t, before, ids)
	var generic any
	if err := json.Unmarshal(canonicalJSON(t, output), &generic); err != nil {
		t.Fatal(err)
	}
	normalized, err := normalizePerformanceValue(generic, ids)
	if err != nil {
		t.Fatal(err)
	}
	normalizePerformanceOutputOrder(normalized)
	afterCounts, afterFingerprint := performanceFixtureEvidence(t, after, ids)
	return performanceEvidenceCase{Counts: counts, FixtureFingerprint: fingerprint, AfterCounts: afterCounts, AfterFingerprint: afterFingerprint, Output: canonicalJSON(t, normalized)}
}

// The shell runner sets a distinct output path for each revision, then requires
// byte-identical evidence before even warmup. No timing assertions are involved.
func TestPerformanceControlledEquivalence(t *testing.T) {
	path := os.Getenv("PERF_EQUIVALENCE_OUTPUT")
	if path == "" {
		t.Skip("PERF_EQUIVALENCE_OUTPUT required")
	}
	ctx := context.Background()
	evidence := performanceEvidence{Version: 1, Cases: map[string]performanceEvidenceCase{}}
	for _, size := range []int{150, 1000} {
		for _, state := range []string{"settled", "unsettled"} {
			for _, days := range []int{1, 7, 42, 93} {
				key := fmt.Sprintf("BenchmarkCalendarPerformance/tasks_%d/%s/days_%d", size, state, days)
				t.Run(key, func(t *testing.T) {
					pool, err := perftest.Open(ctx, "performance", os.Getenv("PERF_TEST_DATABASE_URL"))
					if err != nil {
						t.Fatal(err)
					}
					defer pool.Close()
					tx, err := pool.Begin(ctx)
					if err != nil {
						t.Fatal(err)
					}
					defer func() { _ = tx.Rollback(context.Background()) }()
					user := setupCalendarPerformanceFixture(t, ctx, tx, size, state)
					before := readPerformanceRows(t, ctx, tx, user)
					output, err := executeCalendarPerformance(ctx, tx, user, state, days)
					if err != nil {
						t.Fatal(err)
					}
					evidence.Cases[key] = makePerformanceEvidence(t, before, readPerformanceRows(t, ctx, tx, user), user, output)
				})
			}
			for _, scenario := range []struct {
				name string
				days int
			}{{"calendar_1", 1}, {"calendar_7", 7}, {"calendar_42", 42}, {"calendar_93", 93}, {"week", 0}, {"month", 0}} {
				key := fmt.Sprintf("BenchmarkTransactionalPerformance/tasks_%d/%s/%s", size, state, scenario.name)
				t.Run(key, func(t *testing.T) {
					f := newCommittedPerformanceFixture(t, size, state)
					if err := f.reset(ctx); err != nil {
						t.Fatal(err)
					}
					before := readPerformanceRows(t, ctx, f.pool, f.user)
					var output any
					var err error
					if scenario.days == 0 {
						output, err = f.period(ctx, scenario.name)
					} else {
						output, err = f.calendar(ctx, scenario.days)
					}
					if err != nil {
						t.Fatal(err)
					}
					evidence.Cases[key] = makePerformanceEvidence(t, before, readPerformanceRows(t, ctx, f.pool, f.user), f.user, output)
				})
			}
		}
	}
	if t.Failed() {
		return
	}
	if len(evidence.Cases) != 40 {
		t.Fatalf("incomplete evidence: %d cases", len(evidence.Cases))
	}
	if err := os.WriteFile(path, append(canonicalJSON(t, evidence), '\n'), 0600); err != nil {
		t.Fatal(err)
	}
	t.Log("performance equivalence: cases=40")
}

func TestPerformanceNormalizationPreservesReferencesAndOrder(t *testing.T) {
	a, b := "00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000002"
	ids := map[string]string{a: "tasks:A", b: "tasks:B"}
	value := []any{map[string]any{"id": b, "parent": a}, map[string]any{"id": a, "value": float64(7)}}
	got, err := normalizePerformanceValue(value, ids)
	if err != nil {
		t.Fatal(err)
	}
	want := `[{"id":"tasks:B","parent":"tasks:A"},{"id":"tasks:A","value":7}]`
	if string(canonicalJSON(t, got)) != want {
		t.Fatal("normalization lost order, values or references")
	}
	if _, err = normalizePerformanceValue("00000000-0000-0000-0000-000000000003", ids); err == nil {
		t.Fatal("unknown identity accepted")
	}
}

func TestPerformanceEvidenceDetectsFixtureAndOutputChanges(t *testing.T) {
	// A minimal logical fixture isolates the evidence contract from PostgreSQL.
	rows := evidenceRows{}
	for _, table := range performanceEvidenceTables {
		rows[table] = []map[string]any{}
	}
	user := "00000000-0000-0000-0000-000000000010"
	series := "00000000-0000-0000-0000-000000000011"
	task := "00000000-0000-0000-0000-000000000012"
	focus := "00000000-0000-0000-0000-000000000013"
	rows["recurrence_series"] = []map[string]any{{"id": series, "user_id": user, "template": map[string]any{"title": "recurring"}, "start_date": "2030-01-17", "cadence": "daily"}}
	rows["tasks"] = []map[string]any{{"id": task, "user_id": user, "title": "recurring", "series_id": series, "original_occurrence_date": "2030-01-17"}}
	rows["daily_plan_entries"] = []map[string]any{{"user_id": user, "task_id": task, "date": "2030-01-17", "task_state": map[string]any{"task": map[string]any{"id": task, "seriesId": series, "title": "recurring"}}}}
	rows["focus_sessions"] = []map[string]any{{"user_id": user, "id": focus, "task_id": task, "kind": "focus", "started_at": "2030-03-19T10:00:00Z", "accumulated_us": float64(1500000000)}}
	rows["focus_intervals"] = []map[string]any{{"user_id": user, "session_id": focus, "ordinal": float64(1), "started_at": "2030-03-19T10:00:00Z"}}
	ids := performanceIdentities(t, rows, user)
	counts, original := performanceFixtureEvidence(t, rows, ids)
	for _, table := range []string{"daily_plan_entries", "recurrence_series", "focus_sessions", "focus_intervals"} {
		saved := rows[table]
		rows[table] = nil
		changedCounts, changed := performanceFixtureEvidence(t, rows, ids)
		if changed == original || counts[table] == changedCounts[table] {
			t.Fatalf("missing %s was not detected", table)
		}
		rows[table] = saved
	}
	rows["focus_sessions"][0]["accumulated_us"] = float64(42)
	_, changed := performanceFixtureEvidence(t, rows, ids)
	if changed == original {
		t.Fatal("changed focus content was not detected")
	}
	rows["focus_sessions"][0]["accumulated_us"] = float64(1500000000)
	a := makePerformanceEvidence(t, rows, rows, user, map[string]any{"planned": float64(1), "taskId": task})
	b := makePerformanceEvidence(t, rows, rows, user, map[string]any{"planned": float64(2), "taskId": task})
	if string(a.Output) == string(b.Output) {
		t.Fatal("business result change was not detected")
	}
	// A different random ID allocation must preserve logical fingerprints and
	// references, including those inside nested snapshot task state.
	encoded := string(canonicalJSON(t, rows))
	for _, old := range []string{series, task, focus} {
		encoded = strings.ReplaceAll(encoded, old, "10000000"+old[8:])
	}
	var rerun evidenceRows
	if err := json.Unmarshal([]byte(encoded), &rerun); err != nil {
		t.Fatal(err)
	}
	_, rerunHash := performanceFixtureEvidence(t, rerun, performanceIdentities(t, rerun, user))
	if rerunHash != original {
		t.Fatal("random IDs changed logical fixture fingerprint")
	}
}

// Repository ordering ends in random task UUIDs. Canonicalize ONLY those ties:
// entries: start_time NULLS FIRST, id; Calendar tasks: local date, scheduled
// instant, start_time, id; completedIds: id only. Keep day order, focus sequence,
// and order between different semantic sort keys intact (including regressions).
func normalizePerformanceOutputOrder(value any) {
	switch v := value.(type) {
	case []any:
		for _, item := range v {
			normalizePerformanceOutputOrder(item)
		}
	case map[string]any:
		for key, item := range v {
			normalizePerformanceOutputOrder(item)
			list, ok := item.([]any)
			if !ok {
				continue
			}
			if key == "completedIds" {
				sort.SliceStable(list, func(i, j int) bool { return fmt.Sprint(list[i]) < fmt.Sprint(list[j]) })
				continue
			}
			if key != "entries" && key != "tasks" {
				continue
			}
			taskAt := func(i int) map[string]any {
				task, _ := list[i].(map[string]any)
				if key == "entries" {
					task, _ = task["task"].(map[string]any)
				}
				return task
			}
			sortKey := func(i int) string {
				task := taskAt(i)
				fields := []any{task["startTime"]}
				if key == "tasks" {
					fields = []any{task["scheduledDate"], task["scheduledStartAt"], task["startTime"]}
				}
				b, _ := json.Marshal(fields)
				return string(b)
			}
			for start := 0; start < len(list); {
				end := start + 1
				for end < len(list) && sortKey(start) == sortKey(end) {
					end++
				}
				// Stable semantic task identity replaces only the random UUID tie-break.
				sort.SliceStable(list[start:end], func(i, j int) bool { return fmt.Sprint(taskAt(start + i)["id"]) < fmt.Sprint(taskAt(start + j)["id"]) })
				start = end
			}
		}
	}
}

func TestPerformanceOutputCanonicalizesOnlyUUIDTies(t *testing.T) {
	entry := func(id, start string) any {
		return map[string]any{"task": map[string]any{"id": id, "startTime": start}}
	}
	value := map[string]any{"days": []any{map[string]any{"date": "2030-03-20", "entries": []any{entry("B", "10:00"), entry("A", "10:00"), entry("D", "09:00"), entry("C", "09:00")}}, map[string]any{"date": "2030-03-19"}}, "focusSessions": []any{"B", "A"}, "completedIds": []any{"B", "A"}}
	normalizePerformanceOutputOrder(value)
	days := value["days"].([]any)
	if days[0].(map[string]any)["date"] != "2030-03-20" {
		t.Fatal("day order was erased")
	}
	entries := days[0].(map[string]any)["entries"].([]any)
	for i, want := range []string{"A", "B", "C", "D"} {
		if entries[i].(map[string]any)["task"].(map[string]any)["id"] != want {
			t.Fatal("UUID tie normalization changed semantic ordering")
		}
	}
	if value["focusSessions"].([]any)[0] != "B" {
		t.Fatal("focus sequence was erased")
	}
	if value["completedIds"].([]any)[0] != "A" {
		t.Fatal("UUID-only completion set was not normalized")
	}
}

func TestPerformanceEvidencePreservesFocusSequenceOrder(t *testing.T) {
	rows := evidenceRows{"focus_sessions": {
		{"id": "first", "sequence": float64(100), "started_at": "2030-03-01T10:00:00Z"},
		{"id": "second", "sequence": float64(101), "started_at": "2030-03-02T10:00:00Z"},
	}}
	ids := map[string]string{}
	_, initial := performanceFixtureEvidence(t, rows, ids)
	rows["focus_sessions"][0]["sequence"] = float64(500)
	rows["focus_sessions"][1]["sequence"] = float64(501)
	_, shifted := performanceFixtureEvidence(t, rows, ids)
	if initial != shifted {
		t.Fatal("global sequence offset changed logical state")
	}
	rows["focus_sessions"][0]["sequence"] = float64(502)
	_, reordered := performanceFixtureEvidence(t, rows, ids)
	if initial == reordered {
		t.Fatal("focus ordering change was erased")
	}
}
