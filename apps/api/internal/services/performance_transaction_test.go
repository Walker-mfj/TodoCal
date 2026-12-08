package services_test

import (
	"context"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/perftest"
	"focuscalendar/internal/services"
	"net/url"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var performanceClock = time.Date(2030, 3, 20, 12, 0, 0, 0, time.UTC)

// This fixture commits intentionally: a savepoint cannot model WithTx's batch
// commits. Cleanup is account-scoped, registered before the first commit, and
// never truncates tables or deletes a pre-existing fixture.
type committedPerformanceFixture struct {
	pool  *pgxpool.Pool
	user  string
	size  int
	state string
}

func newCommittedPerformanceFixture(t testing.TB, size int, state string) *committedPerformanceFixture {
	t.Helper()
	raw := os.Getenv("PERF_TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("PERF_TEST_DATABASE_URL required")
	}
	pool, err := perftest.Open(context.Background(), "performance", raw)
	if err != nil {
		t.Fatal(err)
	}
	// Reuse the validated config, retaining production diagnostics.
	cfg := pool.Config()
	pool.Close()
	cfg.ConnConfig.Tracer = performanceQueryTracer{}
	pool, err = pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("performance environment: family=TransactionalPerformance fixture=transaction-v1 pool_max_conns=%d", pool.Config().MaxConns)
	t.Cleanup(pool.Close)
	f := &committedPerformanceFixture{pool: pool, size: size, state: state}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if err := f.remove(ctx); err != nil {
			t.Errorf("remove owned performance fixture: %v", err)
		}
	})
	return f
}

func (f *committedPerformanceFixture) remove(ctx context.Context) error {
	if f.user == "" {
		return nil
	}
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	// Child rows first. Cascading account-owned tables (settings, auth and
	// notification state) are deleted by users' FK actions.
	for _, table := range []string{"focus_intervals", "focus_sessions", "daily_plan_entries", "daily_snapshots", "recurrence_exceptions", "schedule_undos", "task_events", "tasks", "recurrence_series", "groups", "planning_state", "mutation_receipts"} {
		if _, err = tx.Exec(ctx, "DELETE FROM "+pgx.Identifier{table}.Sanitize()+" WHERE user_id=$1", f.user); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(ctx, "DELETE FROM users WHERE id=$1", f.user); err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	f.user = ""
	return nil
}

func (f *committedPerformanceFixture) reset(ctx context.Context) error {
	if err := f.remove(ctx); err != nil {
		return err
	}
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	m, err := perftest.Seed(ctx, tx, perftest.Options{Profile: perftest.Profile{Name: "transaction-v1", Accounts: 1, TasksPerAccount: f.size}, Seed: 65, AsOf: performanceClock, State: "unsettled"})
	if err != nil {
		return err
	}
	user := m.Accounts[0].ID
	// Recurrence begins before the catch-up window ends; create it at an
	// earlier clock so CreateSeries does not pre-materialize all the history.
	date, endDate := "2030-01-17", "2030-04-15"
	if _, err = services.CreateSeries(ctx, tx, user, "UTC", performanceClock.AddDate(0, 0, -100), models.SeriesInput{Task: models.TaskInput{Title: "transaction recurrence", Priority: "medium", ScheduledDate: &date}, Cadence: "daily", EndDate: &endDate}); err != nil {
		return err
	}
	var taskID string
	if err = tx.QueryRow(ctx, "SELECT id::text FROM tasks WHERE user_id=$1 AND series_id IS NULL ORDER BY title LIMIT 1", user).Scan(&taskID); err != nil {
		return err
	}
	for _, day := range []string{"2030-02-12", "2030-03-12", "2030-03-19"} {
		at, err := time.Parse(time.RFC3339, day+"T10:00:00Z")
		if err != nil {
			return err
		}
		if _, err = services.Start(ctx, tx, user, &taskID, "focus", at, 25); err != nil {
			return err
		}
		if _, err = services.Active(ctx, tx, user, at.Add(25*time.Minute)); err != nil {
			return err
		}
	}
	if f.state == "settled" {
		for {
			done, err := services.Settle(ctx, tx, user, "UTC", performanceClock)
			if err != nil {
				return err
			}
			if done {
				break
			}
		}
	}
	// Record ownership before commit: even an ambiguous commit failure must
	// attempt cleanup, while failed/nonempty Seed never grants ownership.
	f.user = m.Accounts[0].ID
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	return vacuumPerformanceDatabase(ctx, f.pool)
}

// Only callers with a perftest.Open-guarded disposable pool may use this.
// Run without an open fixture transaction and outside benchmark timers. Unlike
// repeated ANALYZE alone, synchronous VACUUM completes reclamation itself even
// when its lock request interrupts an ordinary autovacuum. Never use VACUUM FULL:
// this is maintenance of reusable pages, not a physical snapshot/cache reset.
func vacuumPerformanceDatabase(ctx context.Context, pool *pgxpool.Pool) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	_, err := pool.Exec(ctx, "VACUUM (ANALYZE)")
	return err
}

func (f *committedPerformanceFixture) calendar(ctx context.Context, days int) (any, error) {
	var out any
	err := services.WithTx(ctx, f.pool, f.user, func() time.Time { return performanceClock }, func(tx pgx.Tx, zone string, now time.Time) error {
		var err error
		params := services.Parameters{Query: url.Values{"from": {"2030-03-01"}, "to": {localdate.Add("2030-03-01", days)}}}
		out, err = services.CalendarCommand(ctx, tx, services.Principal{User: models.User{ID: f.user}}, zone, now, nil, params)
		return err
	})
	return out, err
}

// A fixture reset must manually vacuum committed delete/reseed churn, not
// merely refresh planner estimates. Autovacuum cannot satisfy this test, and
// truncation is disabled: successful vacuum need not shrink the heap file.
func TestPerformanceTransactionResetReclaimsDeadRows(t *testing.T) {
	f := newCommittedPerformanceFixture(t, 150, "unsettled")
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	if _, err := f.pool.Exec(ctx, "CREATE TABLE public.performance_vacuum_probe (id integer) WITH (autovacuum_enabled=false, vacuum_truncate=false)"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if _, err := f.pool.Exec(cleanup, "DROP TABLE public.performance_vacuum_probe"); err != nil {
			t.Error(err)
		}
	})
	if _, err := f.pool.Exec(ctx, "INSERT INTO public.performance_vacuum_probe SELECT generate_series(1,10000)"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, "DELETE FROM public.performance_vacuum_probe"); err != nil {
		t.Fatal(err)
	}
	var before, after int64
	const vacuumCount = "SELECT vacuum_count FROM pg_stat_user_tables WHERE relid='public.performance_vacuum_probe'::regclass"
	if err := f.pool.QueryRow(ctx, vacuumCount).Scan(&before); err != nil {
		t.Fatal(err)
	}
	if err := f.reset(ctx); err != nil {
		t.Fatal(err)
	}
	// Cumulative statistics can lag behind completed VACUUM. Each pool query
	// has its own autocommit transaction, so no stale stats snapshot is held.
	pollCtx, stopPolling := context.WithTimeout(ctx, 5*time.Second)
	defer stopPolling()
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		if err := f.pool.QueryRow(pollCtx, vacuumCount).Scan(&after); err != nil {
			t.Fatalf("read manual vacuum count: before=%d after=%d err=%v", before, after, err)
		}
		if after > before {
			break
		}
		select {
		case <-pollCtx.Done():
			t.Fatalf("fixture reset did not advance manual vacuum count: before=%d after=%d", before, after)
		case <-ticker.C:
		}
	}
}

func TestPerformanceTransactionRestoresColdState(t *testing.T) {
	f := newCommittedPerformanceFixture(t, 150, "unsettled")
	ctx := context.Background()
	for range 2 {
		if err := f.reset(ctx); err != nil {
			t.Fatal(err)
		}
		var snapshots, focus, series int
		if err := f.pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM daily_snapshots WHERE user_id=$1), (SELECT count(*) FROM focus_sessions WHERE user_id=$1), (SELECT count(*) FROM recurrence_series WHERE user_id=$1)`, f.user).Scan(&snapshots, &focus, &series); err != nil {
			t.Fatal(err)
		}
		if snapshots != 0 || focus != 3 || series != 1 {
			t.Fatalf("cold fixture: snapshots=%d focus=%d series=%d", snapshots, focus, series)
		}
		measured := diagnostics.WithRequest(ctx, "")
		out, err := f.calendar(measured, 42)
		if err != nil {
			t.Fatal(err)
		}
		if len(out.(map[string]any)["days"].([]services.Day)) != 42 {
			t.Fatal("missing Calendar days")
		}
		stages := diagnostics.StageSummary(measured)
		batches := stages[string(diagnostics.PlanningSettle)].Calls
		if batches < 2 || stages[string(diagnostics.AccountLockAcquire)].Calls != batches || stages[string(diagnostics.AccountLockHold)].Calls != batches {
			t.Fatalf("not a full batched transaction: %+v", stages)
		}
		var through string
		if err := f.pool.QueryRow(ctx, "SELECT caught_up_through::text FROM planning_state WHERE user_id=$1", f.user).Scan(&through); err != nil {
			t.Fatal(err)
		}
		if through != "2030-03-19" {
			t.Fatalf("cursor not committed: %s", through)
		}
		if f.pool.Stat().AcquiredConns() != 0 {
			t.Fatal("request leaked a connection")
		}
	}
}

func TestPerformanceTransactionCleanupPreservesOtherAccounts(t *testing.T) {
	f := newCommittedPerformanceFixture(t, 12, "settled")
	ctx := context.Background()
	if err := f.reset(ctx); err != nil {
		t.Fatal(err)
	}
	const foreign = "00000000-0000-0000-0000-000000006565"
	if _, err := f.pool.Exec(ctx, `INSERT INTO users(id,email,password_hash) VALUES($1,'foreign@performance.invalid','perf-no-login')`, foreign); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = f.pool.Exec(ctx, "DELETE FROM users WHERE id=$1", foreign) }()
	if err := f.reset(ctx); err == nil {
		t.Fatal("reset should refuse reseeding alongside another account")
	}
	var present bool
	if err := f.pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM users WHERE id=$1)", foreign).Scan(&present); err != nil {
		t.Fatal(err)
	}
	if !present {
		t.Fatal("deleted unrelated account")
	}
	// Failed Seed must not claim ownership of a pre-existing account.
	if f.user != "" {
		t.Fatalf("claimed ownership after rejected seed: %s", f.user)
	}
}

// Count executed SQL including transaction/control statements.
// Context-local totals exclude setup/cleanup and avoid shared global state.
type performanceQueryKey struct{}
type performanceQueryTracer struct{ diagnostics.PGTracer }

func (p performanceQueryTracer) TraceQueryEnd(ctx context.Context, conn *pgx.Conn, data pgx.TraceQueryEndData) {
	p.PGTracer.TraceQueryEnd(ctx, conn, data)
	if n, ok := ctx.Value(performanceQueryKey{}).(*atomic.Int64); ok {
		n.Add(1)
	}
}
func (performanceQueryTracer) TraceBatchStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceBatchStartData) context.Context {
	return ctx
}
func (performanceQueryTracer) TraceBatchQuery(ctx context.Context, _ *pgx.Conn, _ pgx.TraceBatchQueryData) {
	if n, ok := ctx.Value(performanceQueryKey{}).(*atomic.Int64); ok {
		n.Add(1)
	}
}
func (performanceQueryTracer) TraceBatchEnd(context.Context, *pgx.Conn, pgx.TraceBatchEndData) {}

func (f *committedPerformanceFixture) period(ctx context.Context, period string) (services.Report, error) {
	var out services.Report
	err := services.WithTx(ctx, f.pool, f.user, func() time.Time { return performanceClock }, func(tx pgx.Tx, zone string, now time.Time) error {
		var err error
		out, err = services.Period(ctx, tx, f.user, zone, period, "2030-03-20", now)
		return err
	})
	return out, err
}

func TestPerformanceTransactionReportsIncludeFocus(t *testing.T) {
	f := newCommittedPerformanceFixture(t, 150, "settled")
	for _, period := range []string{"week", "month"} {
		t.Run(period, func(t *testing.T) {
			ctx := context.Background()
			if err := f.reset(ctx); err != nil {
				t.Fatal(err)
			}
			queries := &atomic.Int64{}
			measured := diagnostics.WithRequest(context.WithValue(ctx, performanceQueryKey{}, queries), "")
			report, err := f.period(measured, period)
			if err != nil {
				t.Fatal(err)
			}
			wantSeconds, wantPomodoros := float64(1500), 1
			if period == "month" {
				wantSeconds, wantPomodoros = 3000, 2
			}
			if report.Metrics.FocusSeconds != wantSeconds || report.Metrics.Pomodoros != wantPomodoros || report.Comparison.Metrics.FocusSeconds != 1500 {
				t.Fatalf("missing current/comparison focus: current=%+v comparison=%+v", report.Metrics, report.Comparison.Metrics)
			}
			if report.Metrics.Planned == 0 {
				t.Fatal("empty report fixture")
			}
			stages := diagnostics.StageSummary(measured)
			if stages[string(diagnostics.PlanningSettle)].Calls != 1 {
				t.Fatalf("settled fixture still catching up: %+v", stages)
			}
			if analytics := stages[string(diagnostics.AnalyticsPeriod)]; analytics.Calls != 1 || analytics.Queries == 0 || analytics.DurationMS <= 0 {
				t.Fatalf("analytics operation missing: %+v", stages)
			}
			stageQueries := 0
			for _, stage := range stages {
				stageQueries += stage.Queries
			}
			if queries.Load() < int64(stageQueries+2) {
				t.Fatalf("analytics/control queries not counted: total=%d stages=%d", queries.Load(), stageQueries)
			}
		})
	}
}
