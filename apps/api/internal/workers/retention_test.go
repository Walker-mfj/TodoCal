package workers

import (
	"testing"
	"time"
)

func TestRetentionConfig(t *testing.T) {
	env := map[string]string{}
	load := func() (RetentionConfig, error) { return LoadRetention(func(k string) string { return env[k] }) }
	cfg, err := load()
	if err != nil || len(cfg.Jobs) != 4 || cfg.ApplyEnabled || cfg.RestoreEnabled || cfg.UndoPublished {
		t.Fatal(cfg, err)
	}
	for job, hours := range map[string]int{"undo": 24, "sessions": 720, "receipts": 168, "tasks": 720} {
		p := cfg.Jobs[job]
		size := 500
		if job == "tasks" {
			size = 25
		}
		if p.Mode != "off" || p.TTL != time.Duration(hours)*time.Hour || p.BatchSize != size || p.Limit(1000, 0) != 0 {
			t.Fatal(job, p)
		}
	}
	for _, env = range []map[string]string{
		{"RETENTION_UNDO_MODE": "unknown"},
		{"RETENTION_SESSIONS_MODE": "apply"},
		{"RETENTION_BATCH_SIZE": "0"},
		{"RETENTION_BATCH_SIZE": "501"},
		{"RETENTION_UNDO_TTL": "-1h"},
		{"RETENTION_TASKS_TTL": "719h"},
		{"RETENTION_APPLY_ENABLED": "yes"},
		{"RETENTION_APPLY_ENABLED": "true", "RETENTION_UNDO_MODE": "apply"},
		{"RETENTION_APPLY_ENABLED": "true", "RETENTION_TASKS_MODE": "apply"},
		{"RETENTION_APPLY_ENABLED": "true", "RETENTION_RECEIPTS_MODE": "apply"},
	} {
		if _, err := load(); err == nil {
			t.Fatal("accepted", env)
		}
	}
	env = map[string]string{"RETENTION_APPLY_ENABLED": "true", "RETENTION_UNDO_PUBLISHED": "true", "RETENTION_UNDO_MODE": "apply", "RETENTION_SESSIONS_MODE": "apply", "RETENTION_TASKS_MODE": "dry_run", "RETENTION_BATCH_SIZE": "12", "RETENTION_UNDO_TTL": "48h"}
	cfg, err = load()
	if err != nil {
		t.Fatal(err)
	}
	p := cfg.Jobs["undo"]
	if p.TTL != 48*time.Hour || p.Limit(15, 13) != 2 || p.Limit(15, 15) != 0 || p.Limit(100, 1) != 12 || cfg.Jobs["tasks"].Limit(0, 0) != 12 || cfg.RestoreEnabled {
		t.Fatal(cfg)
	}
}
