package workers

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

type RetentionConfig struct {
	Automatic      bool
	Jobs           map[string]RetentionPolicy
	ApplyEnabled   bool
	UndoPublished  bool
	RestoreEnabled bool
}

type RetentionPolicy struct {
	Mode      string
	TTL       time.Duration
	BatchSize int
}

// Limit uses the budget read under the job row lock. A zero budget
// pauses deletion until a daily refill or a manual grant.
func (p RetentionPolicy) Limit(canaryLimit, canaryUsed int64) int {
	switch p.Mode {
	case "dry_run":
		return p.BatchSize
	case "apply":
		if canaryUsed >= 0 && canaryUsed < canaryLimit {
			return int(min(int64(p.BatchSize), canaryLimit-canaryUsed))
		}
	}
	return 0
}

func LoadRetention(getenv func(string) string) (RetentionConfig, error) {
	cfg := RetentionConfig{Jobs: make(map[string]RetentionPolicy)}
	// Only the production blue-green scheduler opts in by default. Local,
	// performance and staging databases retain the manual/off defaults.
	cfg.Automatic = getenv("APP_ENV") == "production" && getenv("SCHEDULER_LOCK_PATH") == "/run/todocal-scheduler/leader.lock"
	switch getenv("RETENTION_AUTOMATIC") {
	case "", "true":
	case "false":
		cfg.Automatic = false
	default:
		return RetentionConfig{}, fmt.Errorf("invalid RETENTION_AUTOMATIC")
	}
	if getenv("RETENTION_APPLY_ENABLED") == "false" {
		cfg.Automatic = false
	}
	for key, dst := range map[string]*bool{
		"RETENTION_APPLY_ENABLED":   &cfg.ApplyEnabled,
		"RETENTION_UNDO_PUBLISHED":  &cfg.UndoPublished,
		"RETENTION_RESTORE_ENABLED": &cfg.RestoreEnabled,
	} {
		switch getenv(key) {
		case "":
			*dst = cfg.Automatic
		case "false":
		case "true":
			*dst = true
		default:
			return RetentionConfig{}, fmt.Errorf("invalid %s", key)
		}
	}
	batch := 500
	if raw := getenv("RETENTION_BATCH_SIZE"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 500 {
			return RetentionConfig{}, fmt.Errorf("invalid RETENTION_BATCH_SIZE")
		}
		batch = n
	}
	for job, minimum := range map[string]time.Duration{
		"undo": 24 * time.Hour, "sessions": 720 * time.Hour, "receipts": 168 * time.Hour, "tasks": 720 * time.Hour,
	} {
		prefix := "RETENTION_" + strings.ToUpper(job)
		p := RetentionPolicy{Mode: getenv(prefix + "_MODE"), TTL: minimum, BatchSize: batch}
		if job == "tasks" {
			p.BatchSize = min(batch, 25)
		}
		if raw := getenv(prefix + "_TTL"); raw != "" {
			ttl, err := time.ParseDuration(raw)
			if err != nil || ttl < minimum {
				return RetentionConfig{}, fmt.Errorf("invalid %s_TTL", prefix)
			}
			p.TTL = ttl
		}
		switch p.Mode {
		case "":
			p.Mode = "off"
			if cfg.Automatic && (job == "sessions" || job == "undo" && cfg.UndoPublished || job == "tasks" && cfg.RestoreEnabled) {
				p.Mode = "apply"
			}
		case "off", "dry_run":
		case "apply":
			// Receipt replay is unbounded until the client contract changes.
			if !cfg.ApplyEnabled || job == "receipts" || (job == "undo" && !cfg.UndoPublished) || (job == "tasks" && !cfg.RestoreEnabled) {
				return RetentionConfig{}, fmt.Errorf("apply prerequisites missing for %s", job)
			}
		default:
			return RetentionConfig{}, fmt.Errorf("invalid %s_MODE", prefix)
		}
		cfg.Jobs[job] = p
	}
	return cfg, nil
}
