package workers

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
	"time"

	"focuscalendar/internal/config"
	"focuscalendar/internal/diagnostics"
)

func TestLifecycleReceiptMeasurement(t *testing.T) {
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	now := time.Now().UTC().Truncate(time.Second).Add(time.Hour)
	exec("TRUNCATE lifecycle_daily; UPDATE lifecycle_jobs SET mode='off'")
	defer exec("UPDATE lifecycle_jobs SET mode='off'; TRUNCATE lifecycle_daily")
	for i, age := range []time.Duration{192 * time.Hour, 192 * time.Hour, 168 * time.Hour, 168*time.Hour - time.Microsecond} {
		exec("INSERT INTO mutation_receipts VALUES ($1,$2,'hash',201,'secret',$3)", user, "private-key-value-"+string(rune('a'+i)), now.Add(-age))
	}
	cfg, err := config.LoadRetention(func(k string) string {
		return map[string]string{"RETENTION_RECEIPTS_MODE": "dry_run", "RETENTION_BATCH_SIZE": "1"}[k]
	})
	if err != nil {
		t.Fatal(err)
	}
	s := LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Retention: cfg, Handlers: LifecycleHandlers()}
	if s.Handlers["receipts"] == nil {
		t.Fatal("missing measurement handler")
	}
	var buf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(diagnostics.Logger(&buf, "", "staging"))
	defer slog.SetDefault(old)
	if err = s.RunLifecycle(ctx); err != nil {
		t.Fatal(err)
	}
	var cursor string
	if err = pool.QueryRow(ctx, "SELECT cursor FROM lifecycle_jobs WHERE job='receipts' AND scanned=1 AND deleted=0").Scan(&cursor); err != nil || cursor == "" || strings.Contains(cursor, "private-key") {
		t.Fatal("unsafe or missing cursor", err)
	}
	s.reportLifecycle(ctx, false, 0)
	if strings.Contains(buf.String(), "private-key") || strings.Contains(buf.String(), "secret") || strings.Contains(buf.String(), user) {
		t.Fatal("receipt data logged")
	}
	dec := json.NewDecoder(&buf)
	for dec.More() {
		var m map[string]any
		if err = dec.Decode(&m); err != nil {
			t.Fatal(err)
		}
		if m["job"] == "receipts" && m["event"] == "lifecycle_health" && m["backlog"] == 3.0 && m["blocked"] == 3.0 && m["response_bytes"] == 18.0 && m["oldest_age_seconds"] == 691200.0 {
			return
		}
	}
	t.Fatal("missing receipt totals")
}
