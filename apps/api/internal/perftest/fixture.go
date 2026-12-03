package perftest

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/services"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"time"
)

type Options struct {
	Profile Profile   `json:"profile"`
	Seed    int64     `json:"seed"`
	AsOf    time.Time `json:"asOf"`
	State   string    `json:"state"`
}
type Account struct {
	ID       string `json:"id"`
	Timezone string `json:"timezone"`
}
type Manifest struct {
	Version     int              `json:"version"`
	Options     Options          `json:"options"`
	Accounts    []Account        `json:"accounts"`
	Counts      map[string]int64 `json:"counts"`
	Fingerprint string           `json:"logicalFingerprint"`
	Schema      int              `json:"schemaRevision"`
}

// Seed uses real domain mutations to preserve events, attribution and validation.
// Caller owns the transaction; failure never requires deleting partial fixtures.
// Accounts intentionally cannot authenticate: Phase 1 has no HTTP load traffic.
func Seed(ctx context.Context, tx pgx.Tx, o Options) (Manifest, error) {
	m := Manifest{Version: 1, Options: o, Counts: map[string]int64{}}
	if o.Profile.Accounts < 1 || o.Profile.TasksPerAccount < 1 || o.Profile.Accounts > 1000 || o.Profile.TasksPerAccount > 10000 || o.Profile.Accounts*o.Profile.TasksPerAccount > 100000 || o.AsOf.IsZero() || o.AsOf.Year() < 2000 || o.AsOf.Year() > 2100 || (o.State != "settled" && o.State != "unsettled") {
		return m, errors.New("invalid bounded fixture options")
	}
	var existing int
	if err := tx.QueryRow(ctx, "SELECT count(*) FROM users").Scan(&existing); err != nil {
		return m, err
	}
	if existing != 0 {
		return m, errors.New("seed requires an empty database; use explicit reset")
	}
	zones := []string{"UTC", "America/Los_Angeles", "Asia/Tokyo"}
	for i := range o.Profile.Accounts {
		a := Account{uuid.NewSHA1(uuid.NameSpaceOID, []byte(fmt.Sprintf("perf-v1-%d-%d", o.Seed, i))).String(), zones[i%len(zones)]}
		if err := seedAccount(ctx, tx, a, o); err != nil {
			return m, err
		}
		m.Accounts = append(m.Accounts, a)
	}
	for _, table := range []string{"users", "settings", "tasks", "task_events", "daily_snapshots", "daily_plan_entries", "recurrence_series", "focus_sessions"} {
		var n int64
		if err := tx.QueryRow(ctx, "SELECT count(*) FROM "+pgx.Identifier{table}.Sanitize()).Scan(&n); err != nil {
			return m, err
		}
		m.Counts[table] = n
	}
	if m.Counts["tasks"] != int64(o.Profile.Accounts*o.Profile.TasksPerAccount) {
		return m, errors.New("unexpected task count")
	}
	if err := tx.QueryRow(ctx, "SELECT version FROM schema_migrations WHERE NOT dirty").Scan(&m.Schema); err != nil {
		return m, err
	}
	fingerprint, err := Fingerprint(ctx, tx, m)
	m.Fingerprint = fingerprint
	return m, err
}

func seedAccount(ctx context.Context, tx pgx.Tx, a Account, o Options) error {
	created := o.AsOf.AddDate(0, 0, -100)
	if _, err := tx.Exec(ctx, `INSERT INTO users(id,email,password_hash,created_at) VALUES($1,$2,'perf-no-login',$3)`, a.ID, a.ID+"@performance.invalid", created); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO settings(user_id,timezone) VALUES($1,$2)`, a.ID, a.Timezone); err != nil {
		return err
	}
	loc, err := time.LoadLocation(a.Timezone)
	if err != nil {
		return err
	}
	today := o.AsOf.In(loc).Format("2006-01-02")
	for i := range o.Profile.TasksPerAccount {
		// Fixed 93-day window includes history, current/future and spring DST.
		offset := int((int64(i)+o.Seed%93+93)%93) - 62
		date := localdate.Add(today, offset)
		start, end := "10:00", "11:00"
		task, err := services.CreateTask(ctx, tx, a.ID, a.Timezone, created, models.TaskInput{Title: fmt.Sprintf("synthetic-%06d", i), Priority: []string{"low", "medium", "high"}[i%3], ScheduledDate: &date, ScheduledEndDate: &date, StartTime: &start, EndTime: &end})
		if err != nil {
			return err
		}
		if offset < 0 && i%4 == 0 {
			at := localdate.Boundary(date, loc).Add(12 * time.Hour)
			if _, err = services.CompleteTask(ctx, tx, a.ID, a.Timezone, at, task, true, false); err != nil {
				return err
			}
		}
	}
	if o.State == "settled" {
		// Fixture setup only: bounded domain batches share the seed transaction.
		// Service benchmarks also exclude per-batch commits; see the runbook.
		for {
			done, err := services.Settle(ctx, tx, a.ID, a.Timezone, o.AsOf)
			if err != nil {
				return err
			}
			if done {
				break
			}
		}
	}
	return nil
}

// Fingerprint hashes persisted logical data, excluding random domain IDs and
// database wall-clock defaults. Not a physical database checksum.
func Fingerprint(ctx context.Context, tx pgx.Tx, m Manifest) (string, error) {
	h := sha256.New()
	metadata, err := json.Marshal(struct {
		Version int
		Options Options
		Counts  map[string]int64
		Schema  int
	}{m.Version, m.Options, m.Counts, m.Schema})
	if err != nil {
		return "", err
	}
	_, _ = h.Write(metadata)
	queries := []string{
		`SELECT jsonb_build_array(user_id,title,priority,status,revision,scheduled_start_at,scheduled_end_at,completed_at,created_at,updated_at)::text FROM tasks ORDER BY user_id,title`,
		`SELECT jsonb_build_array(e.user_id,t.title,e.kind,e.occurred_at,e.local_date,e.timezone,e.historical_adjustment)::text FROM task_events e JOIN tasks t ON t.user_id=e.user_id AND t.id=e.task_id ORDER BY e.user_id,t.title,e.occurred_at,e.kind`,
		`SELECT jsonb_build_array(user_id,date,timezone,planned,completed)::text FROM daily_snapshots ORDER BY user_id,date`,
		`SELECT jsonb_build_array(user_id,date,task_state #- '{task,id}')::text FROM daily_plan_entries ORDER BY user_id,date,task_state->'task'->>'title'`,
	}
	for _, query := range queries {
		rows, err := tx.Query(ctx, query)
		if err != nil {
			return "", err
		}
		for rows.Next() {
			var row string
			if err = rows.Scan(&row); err != nil {
				rows.Close()
				return "", err
			}
			_, _ = h.Write([]byte(row + "\n"))
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return "", err
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
