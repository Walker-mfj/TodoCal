package services

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Record the query while letting the production entry point execute and scan it.
type focusQueryCapture struct {
	repository.DBTX
	query string
	args  []any
	calls int
}

func (c *focusQueryCapture) Query(ctx context.Context, query string, args ...any) (pgx.Rows, error) {
	c.query, c.args = query, args
	c.calls++
	return c.DBTX.Query(ctx, query, args...)
}

type focusPlanNode struct {
	Type       string   `json:"Node Type"`
	Relation   string   `json:"Relation Name"`
	GroupKey   []string `json:"Group Key"`
	Loops      int      `json:"Actual Loops"`
	Rows       float64  `json:"Actual Rows"`
	SharedHits int      `json:"Shared Hit Blocks"`
	SharedRead int      `json:"Shared Read Blocks"`
	Plans      []focusPlanNode
}

type focusPlan struct {
	Plan focusPlanNode
	Time float64 `json:"Execution Time"`
}

type focusPlanStats struct {
	scans      []int
	aggregates []int
	grouped    int
}

// Count only aggregate nodes with a focus_sessions scan underneath. Other
// subplans read settings, recurrence and snapshot rows in these projections.
func (s *focusPlanStats) visit(node focusPlanNode) bool {
	focus := node.Relation == "focus_sessions"
	if focus {
		s.scans = append(s.scans, node.Loops)
	}
	for _, child := range node.Plans {
		if s.visit(child) {
			focus = true
		}
	}
	if focus && node.Type == "Aggregate" {
		s.aggregates = append(s.aggregates, node.Loops)
		if len(node.GroupKey) != 0 {
			s.grouped++
		}
	}
	return focus
}

func explainFocusQuery(t *testing.T, tx pgx.Tx, query string, args []any) (focusPlan, []byte) {
	t.Helper()
	var raw []byte
	if err := tx.QueryRow(t.Context(), "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+query, args...).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var plan []focusPlan
	if err := json.Unmarshal(raw, &plan); err != nil {
		t.Fatal(err)
	}
	if len(plan) != 1 {
		t.Fatalf("expected one query plan, got %d", len(plan))
	}
	return plan[0], raw
}

func TestPerformanceTaskFocusPlans(t *testing.T) {
	tx, user, now := rangeFixture(t, 1000)
	ctx := t.Context()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	// Match the 42-day audit cardinality, including 100 recurrence projections.
	exec(`INSERT INTO recurrence_series(user_id,id,template,start_date,end_date,cadence,interval_days,created_at,timezone)
 SELECT $1,md5('plan-series-'||n)::uuid,'{}','2030-03-25','2030-04-03','daily',1,$2,'UTC' FROM generate_series(1,10) n`, user, now)
	exec(`INSERT INTO tasks(user_id,id,title,series_id,original_occurrence_date,scheduled_date,created_at,updated_at)
 SELECT user_id,md5(id::text||d)::uuid,'recurring',id,start_date+d,start_date+d,$2,$2
 FROM recurrence_series CROSS JOIN generate_series(0,9) d WHERE user_id=$1`, user, now)
	// Keep some tasks without focus. Give the rest a second target length and
	// sub-second duration, and seed breaks for both groups.
	exec(`DELETE FROM focus_sessions WHERE user_id=$1 AND left(task_id::text,1)='0'`, user)
	exec(`INSERT INTO focus_sessions(user_id,id,task_id,kind,status,target_seconds,accumulated_us,started_at,ended_at)
 SELECT user_id,md5(id::text||k.kind)::uuid,id,k.kind,k.status,k.target,k.us,$2::timestamptz-interval '5 minutes',$2
 FROM tasks CROSS JOIN (VALUES ('focus','completed',120,62750000),('short_break','ended',300,155000000)) k(kind,status,target,us)
 WHERE user_id=$1 AND series_id IS NULL AND (k.kind<>'focus' OR left(id::text,1)<>'0')`, user, now)
	var probe string
	if err := tx.QueryRow(ctx, `SELECT id::text FROM tasks WHERE user_id=$1 AND deleted_at IS NULL AND series_id IS NULL AND left(id::text,1)='0' ORDER BY id LIMIT 1`, user).Scan(&probe); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO focus_sessions(user_id,id,task_id,kind,status,target_seconds,accumulated_us,started_at)
 VALUES($1,md5('paused')::uuid,$2,'focus','paused',1500,4000000,$3)`, user, probe, now)
	foreign := uuid.NewString()
	exec(`INSERT INTO users(id,email,password_hash) VALUES($1,$2,'test-only')`, foreign, foreign+"@focus-plan.test")
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at) VALUES($1,$2,'foreign focus',$3,$3)`, foreign, probe, now)
	exec(`INSERT INTO focus_sessions(user_id,id,task_id,kind,status,target_seconds,accumulated_us,started_at,ended_at)
 VALUES($1,$2,$2,'focus','completed',1500,1500000000,$3,$3)`, foreign, probe, now)
	exec(`ANALYZE tasks, focus_sessions, daily_plan_entries`)

	dates := reportDates(42)
	for _, tc := range []struct {
		name     string
		baseline string
		args     []any
		size     int
		load     func(repository.DBTX) ([]models.Task, error)
	}{
		{"ListTasks100", legacyFocusTaskList, []any{user, "", "", "", "", "", "all", "2030-03-20", now, 100}, 100,
			func(db repository.DBTX) ([]models.Task, error) {
				return repository.ListTasks(ctx, db, user, "", "", "", "", "", "all", "2030-03-20", now, 100)
			}},
		{"ListDateScheduledTasks42", legacyFocusDateTasks, []any{user, dates}, 1099,
			func(db repository.DBTX) ([]models.Task, error) {
				return repository.ListDateScheduledTasks(ctx, db, user, dates)
			}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			capture := &focusQueryCapture{DBTX: tx}
			got, err := tc.load(capture)
			if err != nil {
				t.Fatal(err)
			}
			if capture.calls != 1 {
				t.Fatalf("production read issued %d queries", capture.calls)
			}
			rows, err := tx.Query(ctx, tc.baseline, tc.args...)
			if err != nil {
				t.Fatal(err)
			}
			want, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (models.Task, error) { return repository.ScanTask(r) })
			if err != nil {
				t.Fatal(err)
			}
			if len(want) != tc.size || len(got) != tc.size {
				t.Fatalf("row counts: before=%d after=%d expected=%d", len(want), len(got), tc.size)
			}
			for i := range want {
				if !reflect.DeepEqual(got[i], want[i]) {
					t.Fatalf("ordered task %d differs\nbefore=%+v\nafter=%+v", i, want[i], got[i])
				}
			}
			probeIndex := slices.IndexFunc(got, func(task models.Task) bool { return task.ID == probe })
			if probeIndex == -1 {
				t.Fatal("missing paused-task probe")
			}
			if task := got[probeIndex]; task.ActualFocusSeconds != 4 || task.FocusProgress != 0 {
				t.Fatalf("task with paused focus, break and same-ID foreign focus: %+v", task)
			}

			// One unmeasured warm-up per query, then six interleaved pairs.
			// Structural repetition is a stable gate across hosts. Latency and
			// buffers are reported from actual plans for the current PostgreSQL.
			var timings [2][]float64
			for pair := -1; pair < 6; pair++ {
				for j := range 2 {
					side := j
					if pair%2 == 1 {
						side = 1 - j
					}
					label, query, args := "before", tc.baseline, tc.args
					if side == 1 {
						label, query, args = "after", capture.query, capture.args
					}
					p, raw := explainFocusQuery(t, tx, query, args)
					if pair < 0 {
						continue
					}
					timings[side] = append(timings[side], p.Time)
					var stats focusPlanStats
					stats.visit(p.Plan)
					if side == 0 && !slices.Equal(stats.aggregates, []int{tc.size, tc.size}) {
						t.Fatalf("baseline focus aggregates: %+v", stats)
					}
					if side == 1 && (!slices.Equal(stats.aggregates, []int{1}) || stats.grouped != 1 || len(stats.scans) != 1) {
						t.Fatalf("expected one grouped focus aggregation, got %+v", stats)
					}
					if pair == 0 {
						t.Logf("%s rows=%.0f shared_hits=%d shared_reads=%d focus_scan_loops=%v focus_aggregate_loops=%v grouped=%d",
							label, p.Plan.Rows, p.Plan.SharedHits, p.Plan.SharedRead, stats.scans, stats.aggregates, stats.grouped)
						if dir := os.Getenv("TASK_FOCUS_PLAN_DIR"); dir != "" {
							if err := os.WriteFile(filepath.Join(dir, tc.name+"-"+label+".json"), raw, 0600); err != nil {
								t.Fatal(err)
							}
						}
					}
				}
			}
			for i, label := range []string{"before", "after"} {
				samples := timings[i]
				ordered := slices.Sorted(slices.Values(samples))
				t.Logf("%s execution_ms=%v median_ms=%.3f", label, samples, (ordered[2]+ordered[3])/2)
			}
		})
	}
}
