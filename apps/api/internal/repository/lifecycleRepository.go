package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type BatchPolicy struct {
	Mode      string
	TTL       time.Duration
	BatchSize int
	Cutoff    time.Time
	TaskScope string
}

// Deleted counts root records only. Auxiliary operations are tracked separately.
type BatchResult struct {
	ResponseBytes, OldestAgeSeconds     int64
	Scanned, Eligible, Deleted, Blocked int64
	NextCursor                          string
	More                                bool
	ByTable, Reasons                    map[string]int64
}

// CanaryCost charges each independently retired stop group, including empty
// groups, against the same budget as root purges. Linked children are not roots.
func (r BatchResult) CanaryCost() int64 {
	return r.Deleted + r.ByTable["recurrence_series"]
}

type LifecycleJob struct {
	Job, Version, Cursor, TaskScope string
	Cutoff                          *time.Time
	CanaryLimit, CanaryUsed         int64
	Failures                        int
}

const configuredJobs = "jsonb_each_text($1::jsonb) AS cfg(name,desired)"
const runnable = "mode <> 'off' AND (mode <> 'apply' OR canary_used < canary_limit)"

func NextLifecycle(ctx context.Context, db DBTX, modes map[string]string) (time.Time, error) {
	var at *time.Time
	err := db.QueryRow(ctx, `SELECT min(CASE WHEN mode <> desired THEN now() ELSE next_run_at END)
 FROM lifecycle_jobs JOIN `+configuredJobs+` ON job=name WHERE mode<>desired OR (`+runnable+`)`, modes).Scan(&at)
	if at == nil {
		return time.Time{}, err
	}
	return *at, err
}

// Reconcile separately so the mode trigger cannot erase new batch progress,
// and even the first failed batch can persist its retry under the new mode.
func SyncLifecycleModes(ctx context.Context, db DBTX, modes map[string]string) error {
	_, err := db.Exec(ctx, `WITH changed AS (
 SELECT job,desired FROM lifecycle_jobs JOIN `+configuredJobs+` ON job=name
 WHERE mode<>desired ORDER BY job FOR UPDATE SKIP LOCKED)
 UPDATE lifecycle_jobs j SET mode=c.desired FROM changed c WHERE j.job=c.job`, modes)
	return err
}

func ClaimLifecycle(ctx context.Context, tx pgx.Tx, modes map[string]string, now time.Time) (j LifecycleJob, err error) {
	err = tx.QueryRow(ctx, `SELECT job,lifecycle_jobs.xmin::text,cursor,task_scope,run_cutoff,canary_limit,canary_used,consecutive_failures
 FROM lifecycle_jobs JOIN `+configuredJobs+` ON job=name
 WHERE mode=desired AND `+runnable+` AND next_run_at <= $2
 ORDER BY next_run_at,job LIMIT 1 FOR UPDATE SKIP LOCKED`, modes, now).Scan(&j.Job, &j.Version, &j.Cursor, &j.TaskScope, &j.Cutoff, &j.CanaryLimit, &j.CanaryUsed, &j.Failures)
	return
}

// xmin invalidates a stale failure after another worker or operator updates
// the job, including a commit whose acknowledgement was lost.
func FailLifecycle(ctx context.Context, db DBTX, j LifecycleJob, now, retry time.Time) (bool, error) {
	tag, err := db.Exec(ctx, `UPDATE lifecycle_jobs SET last_attempt_at=$3,next_run_at=$4,
 consecutive_failures=consecutive_failures+1 WHERE job=$1 AND xmin::text=$2`, j.Job, j.Version, now, retry)
	return tag.RowsAffected() == 1, err
}

func SaveLifecycle(ctx context.Context, tx pgx.Tx, job, mode string, now, completed, cutoff time.Time, r BatchResult, elapsed time.Duration) (LifecycleRun, error) {
	next := completed.Add(24 * time.Hour)
	if r.More {
		next = completed.Add(time.Second)
	} else {
		r.NextCursor = ""
	}
	var totals LifecycleRun
	err := tx.QueryRow(ctx, `UPDATE lifecycle_jobs SET
 last_attempt_at=$2, next_run_at=$3, consecutive_failures=CASE WHEN $4 THEN consecutive_failures ELSE 0 END,
 last_success_at=CASE WHEN $4 THEN last_success_at ELSE $12 END,
 last_apply_at=CASE WHEN mode='apply' AND NOT $4 THEN $12 ELSE last_apply_at END,
 cursor=$5,run_started_at=CASE WHEN $4 THEN coalesce(run_started_at,$2) END,
 run_cutoff=CASE WHEN $4 THEN $6::timestamptz END,
 scanned=CASE WHEN run_started_at IS NULL THEN 0 ELSE scanned END+$7,
 eligible=CASE WHEN run_started_at IS NULL THEN 0 ELSE eligible END+$8,
 deleted=CASE WHEN run_started_at IS NULL THEN 0 ELSE deleted END+$9,
 blocked=CASE WHEN run_started_at IS NULL THEN 0 ELSE blocked END+$10,
 duration_ms=CASE WHEN run_started_at IS NULL THEN 0 ELSE duration_ms END+$11,
 batch_count=CASE WHEN run_started_at IS NULL THEN 1 ELSE batch_count+1 END,
 canary_used=canary_used+$13
 WHERE job=$1 RETURNING scanned,eligible,deleted,blocked,duration_ms,batch_count`, job, now, next, r.More, r.NextCursor, cutoff, r.Scanned, r.Eligible, r.Deleted, r.Blocked, elapsed.Milliseconds(), completed, r.CanaryCost()).Scan(&totals.Scanned, &totals.Eligible, &totals.Deleted, &totals.Blocked, &totals.Duration, &totals.Batches)
	if err != nil {
		return totals, err
	}
	return totals, saveDaily(ctx, tx, job, mode, completed, &cutoff, r, elapsed)
}
