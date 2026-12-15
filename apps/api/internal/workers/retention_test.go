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

func TestProductionRetention(t *testing.T) {
	env := map[string]string{"APP_ENV": "production", "SCHEDULER_LOCK_PATH": "/run/todocal-scheduler/leader.lock"}
	load := func() RetentionConfig {
		t.Helper()
		c, err := LoadRetention(func(k string) string { return env[k] })
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	c := load()
	for _, j := range []string{"undo", "sessions", "tasks"} {
		if c.Jobs[j].Mode != "apply" || !c.Automatic {
			t.Fatal(c)
		}
	}
	if c.Jobs["receipts"].Mode != "off" {
		t.Fatal(c)
	}
	for _, key := range []string{"RETENTION_AUTOMATIC", "RETENTION_APPLY_ENABLED"} {
		env[key] = "false"
		if c = load(); c.Automatic || c.Jobs["tasks"].Mode != "off" {
			t.Fatal(c)
		}
		delete(env, key)
	}
	env["RETENTION_TASKS_MODE"] = "off"
	if c = load(); c.Jobs["tasks"].Mode != "off" || c.Jobs["undo"].Mode != "apply" {
		t.Fatal(c)
	}
	delete(env, "RETENTION_TASKS_MODE")
	env["APP_ENV"] = "staging"
	if load().Automatic {
		t.Fatal("enabled outside production")
	}
	env["APP_ENV"] = "production"
	delete(env, "SCHEDULER_LOCK_PATH")
	if load().Automatic {
		t.Fatal("enabled outside deployed scheduler")
	}
}
