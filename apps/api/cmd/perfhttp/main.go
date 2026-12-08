// perfhttp is a disposable HTTP benchmark harness, never a production entrypoint.
// It uses production controllers, router, security and authentication. Scheduler,
// notification delivery, reverse proxy and telemetry exporters are excluded.
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"focuscalendar/internal/controllers"
	"focuscalendar/internal/perftest"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/argon2"
)

const address = "127.0.0.1:55440"
const origin = "http://" + address

// Public disposable fixture credential; valid only in the guarded local database.
const password = "TodoCal-local-perf-only-2026"

type account struct {
	ID     string `json:"id"`
	Email  string `json:"email"`
	TaskID string `json:"taskId"`
}
type manifest struct {
	Version         int               `json:"version"`
	PoolMaxConns    int32             `json:"poolMaxConns"`
	PostgresVersion string            `json:"postgresVersion"`
	Origin          string            `json:"origin"`
	Date            string            `json:"date"`
	NextDate        string            `json:"nextDate"`
	Accounts        []account         `json:"accounts"`
	Fixture         perftest.Manifest `json:"fixture"`
	Inventory       inventory         `json:"inventory"`
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "performance harness:", err)
		os.Exit(1)
	}
}
func run() error {
	path := flag.String("manifest", "", "nonsecret fixture manifest path")
	accounts := flag.Int("accounts", 10, "isolated accounts (2–20)")
	tasks := flag.Int("tasks", 100, "tasks per account (1–1000)")
	summary := flag.String("summary", "", "k6 summary evidence required for verification")
	verify := flag.Bool("verify", false, "verify completed workload invariants without serving")
	cleanup := flag.Bool("cleanup", false, "delete only accounts owned by the manifest")
	flag.Parse()
	if *path == "" || *accounts < 2 || *accounts > 20 || *tasks < 1 || *tasks > 1000 || (*verify && *cleanup) {
		return errors.New("invalid bounded harness options")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	pool, err := perftest.Open(ctx, os.Getenv("PERF_ENV"), os.Getenv("PERF_DATABASE_URL"))
	if err != nil {
		return err
	}
	defer pool.Close()
	if *verify || *cleanup {
		operation, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		ctx = operation
		m, err := readManifest(*path)
		if err != nil {
			return err
		}
		if *cleanup {
			return clean(ctx, pool, m)
		}
		expected, err := readEvidence(*summary, m)
		if err != nil {
			return err
		}
		return validate(ctx, pool, m, expected)
	}
	// Acquire the fixed listener before mutating the disposable fixture.
	var listenConfig net.ListenConfig
	ln, err := listenConfig.Listen(ctx, "tcp", address)
	if err != nil {
		return errors.New("local performance listener unavailable")
	}
	defer func() { _ = ln.Close() }()
	startup, cancelStartup := context.WithTimeout(ctx, 120*time.Second)
	m, err := seed(startup, pool, *accounts, *tasks)
	cancelStartup()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(m, "", "  ")
	if err == nil {
		err = os.WriteFile(*path, data, 0600)
	}
	if err != nil {
		cleanup, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		_ = clean(cleanup, pool, m)
		return errors.New("manifest publication failed")
	}
	app := controllers.New(pool, origin, false)
	server := &http.Server{Handler: app.Handler(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16384}
	done := make(chan error, 1)
	go func() { done <- server.Serve(ln) }()
	fmt.Println(`{"status":"ready","address":"127.0.0.1:55440","scheduler":false,"exporters":false}`)
	select {
	case err = <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
	}
	end, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return server.Shutdown(end)
}
func seed(ctx context.Context, pool *pgxpool.Pool, n, tasks int) (manifest, error) {
	now := time.Now().UTC()
	m := manifest{Version: 1, Origin: origin, Date: now.Format("2006-01-02"), NextDate: now.AddDate(0, 0, 1).Format("2006-01-02")}
	m.PoolMaxConns = pool.Config().MaxConns
	if err := pool.QueryRow(ctx, "SELECT version()").Scan(&m.PostgresVersion); err != nil {
		return m, err
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return m, err
	}
	defer func() {
		rollback, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = tx.Rollback(rollback)
	}()
	m.Fixture, err = perftest.Seed(ctx, tx, perftest.Options{Profile: perftest.Profile{Name: "http", Accounts: n, TasksPerAccount: tasks}, Seed: 65, AsOf: now, State: "settled"})
	if err != nil {
		return m, err
	}
	// Fixture-only credential provisioning uses the production Argon2id format and
	// cost. HTTP clients must still pass real Login, session cookies and CSRF checks.
	salt := make([]byte, 16)
	if _, err = rand.Read(salt); err != nil {
		return m, err
	}
	hash := fmt.Sprintf("$argon2id$v=19$m=65536,t=3,p=2$%s$%s", base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(argon2.IDKey([]byte(password), salt, 3, 65536, 2, 32)))
	for _, a := range m.Fixture.Accounts {
		entry := account{ID: a.ID, Email: a.ID + "@performance.invalid"}
		if _, err = tx.Exec(ctx, "UPDATE users SET password_hash=$1 WHERE id=$2", hash, a.ID); err != nil {
			return m, err
		}
		if err = tx.QueryRow(ctx, "SELECT id FROM tasks WHERE user_id=$1 ORDER BY title LIMIT 1", a.ID).Scan(&entry.TaskID); err != nil {
			return m, err
		}
		m.Accounts = append(m.Accounts, entry)
	}
	m.Inventory, err = captureInventory(ctx, tx, m)
	if err != nil {
		return m, err
	}
	err = tx.Commit(ctx)
	return m, err
}
func readManifest(path string) (manifest, error) {
	var m manifest
	data, err := os.ReadFile(path)
	if err != nil {
		return m, err
	}
	err = json.Unmarshal(data, &m)
	if err != nil || m.Version != 1 || m.Origin != origin || len(m.Accounts) < 2 || len(m.Accounts) > 20 || len(m.Accounts) != len(m.Fixture.Accounts) {
		return m, errors.New("invalid harness manifest")
	}
	seen := map[string]bool{}
	for i, a := range m.Accounts {
		if a.ID != m.Fixture.Accounts[i].ID || a.Email != a.ID+"@performance.invalid" || seen[a.ID] {
			return m, errors.New("invalid fixture ownership")
		}
		seen[a.ID] = true
	}
	return m, nil
}
func clean(ctx context.Context, pool *pgxpool.Pool, m manifest) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() {
		rollback, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = tx.Rollback(rollback)
	}()
	for _, a := range m.Accounts {
		var email string
		err = tx.QueryRow(ctx, "SELECT email FROM users WHERE id=$1 FOR UPDATE", a.ID).Scan(&email)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		if email != a.Email {
			return errors.New("cleanup account ownership mismatch")
		}
		for _, table := range []string{"focus_intervals", "focus_sessions", "schedule_undos", "recurrence_exceptions", "daily_plan_entries", "daily_snapshots", "task_events", "mutation_receipts", "tasks", "recurrence_series", "groups", "planning_state"} {
			if _, err = tx.Exec(ctx, "DELETE FROM "+pgx.Identifier{table}.Sanitize()+" WHERE user_id=$1", a.ID); err != nil {
				return err
			}
		}
		emailHash := sha256.Sum256([]byte(a.Email))
		if _, err = tx.Exec(ctx, "DELETE FROM auth_attempts WHERE key=$1", "email:"+hex.EncodeToString(emailHash[:])); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, "DELETE FROM users WHERE id=$1 AND email=$2", a.ID, a.Email); err != nil {
			return err
		}
	}
	// The loopback limiter belongs to this harness only when no accounts remain.
	ipHash := sha256.Sum256([]byte("127.0.0.1"))
	if _, err = tx.Exec(ctx, "DELETE FROM auth_attempts WHERE key=$1 AND NOT EXISTS(SELECT 1 FROM users)", "ip:"+hex.EncodeToString(ipHash[:])); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
func validate(ctx context.Context, pool queryer, m manifest, expected map[string]int64) error {
	current, err := captureInventory(ctx, pool, m)
	if err != nil {
		return err
	}
	if err = retained(m.Inventory, current); err != nil {
		return err
	}
	for _, a := range m.Accounts {
		want, ok := expected[a.ID]
		if !ok || want < 0 {
			return errors.New("missing mutation evidence")
		}
		var count int64
		if err = pool.QueryRow(ctx, "SELECT count(*) FROM tasks WHERE user_id=$1 AND title LIKE 'k6:%'", a.ID).Scan(&count); err != nil {
			return err
		}
		if count != want {
			return errors.New("successful mutation count does not match persisted workload tasks")
		}
	}
	for _, a := range m.Accounts {
		var exists bool
		if err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND email=$2)", a.ID, a.Email).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return errors.New("fixture account missing")
		}
	}
	// Every workload task has exactly one create and completion event despite
	// replayed HTTP requests, belongs to its title's account, and ends completed.
	var bad int
	err = pool.QueryRow(ctx, `SELECT count(*) FROM tasks t WHERE title LIKE 'k6:%' AND (title NOT LIKE 'k6:'||user_id::text||':%' OR status<>'complete' OR revision<>2 OR (SELECT count(*) FROM task_events e WHERE e.task_id=t.id AND e.user_id=t.user_id)<>2 OR (SELECT count(*) FROM task_events e WHERE e.task_id=t.id AND e.kind='created')<>1 OR (SELECT count(*) FROM task_events e WHERE e.task_id=t.id AND e.kind='completed')<>1)`).Scan(&bad)
	if err != nil {
		return err
	}
	if bad != 0 {
		return errors.New("workload task state/event/ownership invariant failed")
	}
	if err = pool.QueryRow(ctx, `SELECT count(*) FROM task_events e JOIN tasks t ON t.id=e.task_id WHERE e.user_id<>t.user_id`).Scan(&bad); err != nil {
		return err
	}
	if bad != 0 {
		return errors.New("cross-account event invariant failed")
	}
	if err = pool.QueryRow(ctx, `SELECT count(*) FROM (SELECT user_id, title FROM tasks WHERE title LIKE 'k6:%' GROUP BY user_id, title HAVING count(*)<>1) duplicates`).Scan(&bad); err != nil {
		return err
	}
	if bad != 0 {
		return errors.New("duplicate workload task invariant failed")
	}
	fmt.Println(`{"correctness":"passed"}`)
	return nil
}
