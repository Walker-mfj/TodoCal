package database

import (
	"fmt"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5"
)

// Concurrent index builds require autocommit. Isolate the schema on one
// dedicated connection instead of rolling back an outer transaction.
func TestLifecycleIndexes(t *testing.T) {
	dsn := os.Getenv("NOTIFICATIONS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("integration database required")
	}
	ctx := t.Context()
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close(ctx) }()
	if !strings.HasSuffix(conn.Config().Database, "_test") {
		t.Fatal("test database required")
	}
	exec := func(sql string) {
		t.Helper()
		if _, err := conn.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	schema := fmt.Sprintf("index_test_%d", time.Now().UnixNano())
	exec("CREATE SCHEMA " + schema)
	defer func() {
		if _, err := conn.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	}()
	exec("SET search_path TO " + schema)
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	params := u.Query()
	params.Set("search_path", schema)
	u.RawQuery = params.Encode()
	// Exercise the lifecycle index migrations at their historical boundary.
	// Later migrations create named schemas outside this fixture's search_path.
	// Full upgrades run independently in the application integration databases.
	source, err := iofs.New(migrationFiles, "migrations")
	if err != nil {
		t.Fatal(err)
	}
	runner, err := migrate.NewWithSourceInstance("iofs", source, u.String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = runner.Close() }()
	if err = runner.Migrate(35); err != nil {
		t.Fatal(err)
	}
	check := func(want int) {
		var count int
		if err := conn.QueryRow(ctx, `SELECT count(*) FROM pg_index WHERE indexrelid IN
 (SELECT oid FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname LIKE 'lifecycle_idx_%') AND indisvalid AND indisready`).Scan(&count); err != nil || count != want {
			t.Fatalf("valid indexes %d want %d: %v", count, want, err)
		}
	}
	check(5)
	for i := 35; i >= 31; i-- {
		data, e := migrationFiles.ReadFile(fmt.Sprintf("migrations/%06d_lifecycle_index.down.sql", i))
		if e != nil {
			t.Fatal(e)
		}
		exec(string(data))
	}
	check(0)
}
