package repository

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Measurement is separate from the deletion cursor, daily budget and retries.
// Version fences overlapping ticks and a leader handoff after a page was read.
type Measurement struct {
	Version, Cursor               string
	Started, Cutoff               time.Time
	Eligible, Blocked, Bytes, Age int64
}

func BeginMeasurement(ctx context.Context, db DBTX, j LifecycleHealth, now time.Time, ttl time.Duration) (Measurement, error) {
	var m Measurement
	// Preserve the initial timestamp across midnight. A different activation,
	// scope or retention policy invalidates the entire partial traversal.
	_, err := db.Exec(ctx, `INSERT INTO lifecycle_measurements AS m(job,mode,task_scope,enabled_at,started_at,cutoff)
 VALUES ($1,$2,$3,$4,$5,$6)
 ON CONFLICT(job) DO UPDATE SET mode=excluded.mode,task_scope=excluded.task_scope,
 enabled_at=excluded.enabled_at,started_at=excluded.started_at,cutoff=excluded.cutoff,
 cursor='',eligible=0,blocked=0,response_bytes=0,oldest_age_seconds=0,failures=0
 WHERE (m.mode,m.task_scope,m.enabled_at,m.started_at-m.cutoff) IS DISTINCT FROM
 (excluded.mode,excluded.task_scope,excluded.enabled_at,excluded.started_at-excluded.cutoff)`,
		j.Job, j.Mode, j.TaskScope, j.Enabled, now, now.Add(-ttl))
	if err != nil {
		return m, err
	}
	err = db.QueryRow(ctx, `SELECT xmin::text,cursor,started_at,cutoff,eligible,blocked,response_bytes,oldest_age_seconds
 FROM lifecycle_measurements WHERE job=$1 AND mode=$2 AND task_scope=$3 AND enabled_at=$4
 AND started_at-cutoff=$5::timestamptz-$6::timestamptz`, j.Job, j.Mode, j.TaskScope, j.Enabled, now, now.Add(-ttl)).
		Scan(&m.Version, &m.Cursor, &m.Started, &m.Cutoff, &m.Eligible, &m.Blocked, &m.Bytes, &m.Age)
	return m, err
}

func FailMeasurement(ctx context.Context, db DBTX, job, version string) error {
	_, err := db.Exec(ctx, "UPDATE lifecycle_measurements SET failures=failures+1 WHERE job=$1 AND xmin::text=$2", job, version)
	return err
}

// Advance only after the read-only page transaction commits. The final
// checkpoint removal and publication run in the same write transaction.
func (m *Measurement) Advance(ctx context.Context, db *pgxpool.Pool, j LifecycleHealth, page BatchResult) error {
	m.Eligible += page.Eligible
	m.Blocked += page.Blocked
	m.Bytes += page.ResponseBytes
	m.Age = max(m.Age, page.OldestAgeSeconds)
	if page.More {
		m.Cursor = page.NextCursor
		return db.QueryRow(ctx, `UPDATE lifecycle_measurements SET cursor=$3,eligible=$4,blocked=$5,
 response_bytes=$6,oldest_age_seconds=$7 WHERE job=$1 AND xmin::text=$2 RETURNING xmin::text`,
			j.Job, m.Version, m.Cursor, m.Eligible, m.Blocked, m.Bytes, m.Age).Scan(&m.Version)
	}
	return pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `DELETE FROM lifecycle_measurements m WHERE job=$1 AND xmin::text=$2
 AND (job='outbox' OR EXISTS(SELECT 1 FROM lifecycle_jobs j WHERE j.job=m.job AND j.mode=m.mode
 AND j.task_scope=m.task_scope AND j.enabled_at=m.enabled_at))`, j.Job, m.Version)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return pgx.ErrNoRows
		}
		return SaveMeasurement(ctx, tx, m.Started, j, BatchResult{Eligible: m.Eligible, Blocked: m.Blocked, ResponseBytes: m.Bytes, OldestAgeSeconds: m.Age})
	})
}

type outboxPosition struct {
	Finished *time.Time
	ID       *string
}

func MeasureOutboxPage(ctx context.Context, tx pgx.Tx, _ time.Time, p BatchPolicy, cursor string) (BatchResult, error) {
	var last outboxPosition
	var page BatchResult
	if cursor != "" {
		if err := json.Unmarshal([]byte(cursor), &last); err != nil {
			return page, err
		}
	}
	err := tx.QueryRow(ctx, `WITH page AS (
 SELECT finished_at,id FROM notification_outbox WHERE finished_at IS NOT NULL
 AND finished_at<$1 AND ($2::timestamptz IS NULL OR (finished_at,id)>($2,$3::uuid))
 ORDER BY finished_at,id LIMIT $4)
 SELECT count(*),max(finished_at),(SELECT id::text FROM page ORDER BY finished_at DESC,id DESC LIMIT 1) FROM page`,
		p.Cutoff, last.Finished, last.ID, p.BatchSize).Scan(&page.Scanned, &last.Finished, &last.ID)
	if err != nil {
		return page, err
	}
	page.Eligible = page.Scanned
	if page.Scanned == int64(p.BatchSize) {
		raw, err := json.Marshal(last)
		page.More, page.NextCursor = true, string(raw)
		return page, err
	}
	return page, nil
}
