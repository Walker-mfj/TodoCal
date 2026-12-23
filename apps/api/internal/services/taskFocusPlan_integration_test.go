package services

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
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

	// Every visible fixture task falls within the 42-day range. Read its
	// identity and fixture category independently of the focus projection.
	rows, err := tx.Query(ctx, `SELECT id::text, series_id IS NOT NULL FROM tasks
 WHERE user_id=$1 AND deleted_at IS NULL ORDER BY start_time NULLS FIRST,id`, user)
	if err != nil {
		t.Fatal(err)
	}
	type fixtureTask struct {
		id        string
		recurring bool
	}
	calendar, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (fixtureTask, error) {
		var f fixtureTask
		err := row.Scan(&f.id, &f.recurring)
		return f, err
	})
	if err != nil || len(calendar) != 1099 {
		t.Fatalf("visible fixture tasks: got %d, want 1099, err=%v", len(calendar), err)
	}
	page := slices.Clone(calendar)
	slices.SortFunc(page, func(a, b fixtureTask) int { return strings.Compare(a.id, b.id) })
	for _, tc := range []struct {
		name string
		want []fixtureTask
		load func(repository.DBTX) ([]models.Task, error)
	}{
		{"ListTasks100", page[:100], func(db repository.DBTX) ([]models.Task, error) {
			return repository.ListTasks(ctx, db, user, "", "", "", "", "", "all", "2030-03-20", now, 100, false, nil)
		}},
		{"ListDateScheduledTasks42", calendar, func(db repository.DBTX) ([]models.Task, error) {
			return repository.ListDateScheduledTasks(ctx, db, user, reportDates(42))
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
			if len(got) != len(tc.want) {
				t.Fatalf("got %d tasks, want %d", len(got), len(tc.want))
			}
			for i, f := range tc.want {
				task := got[i]
				if task.ID != f.id {
					t.Fatalf("row %d: got %s, want %s", i, task.ID, f.id)
				}
				var seconds int64
				var progress float64
				switch {
				case f.id == probe:
					seconds = 4 // Paused focus contributes elapsed time only.
				case !f.recurring && f.id[0] != '0':
					seconds = 93 // PostgreSQL rounds 30 + 62.75 seconds.
					progress = 30.0/1500 + 62.75/120
				}
				if f.id == probe {
					if task.FinishedFocusSeconds == nil || *task.FinishedFocusSeconds != 0 {
						t.Fatal("paused first session must report zero finished seconds")
					}
				} else if task.FinishedFocusSeconds != nil {
					t.Fatalf("task %s: unexpected separate finished time", f.id)
				}
				if task.ActualFocusSeconds != seconds || !(math.Abs(task.FocusProgress-progress) <= 1e-12) {
					t.Fatalf("task %s: got (%d, %g), want (%d, %g)", f.id, task.ActualFocusSeconds, task.FocusProgress, seconds, progress)
				}
			}

			p, raw := explainFocusQuery(t, tx, capture.query, capture.args)
			var stats focusPlanStats
			stats.visit(p.Plan)
			if !slices.Equal(stats.aggregates, []int{1}) || stats.grouped != 1 || len(stats.scans) != 1 {
				t.Fatalf("expected one grouped focus aggregation, got %+v", stats)
			}
			t.Logf("rows=%.0f execution_ms=%.3f shared_hits=%d shared_reads=%d focus_scan_loops=%v",
				p.Plan.Rows, p.Time, p.Plan.SharedHits, p.Plan.SharedRead, stats.scans)
			if dir := os.Getenv("TASK_FOCUS_PLAN_DIR"); dir != "" {
				if err := os.WriteFile(filepath.Join(dir, tc.name+".json"), raw, 0600); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}
