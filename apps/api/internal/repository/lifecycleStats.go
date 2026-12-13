package repository

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"time"
)

type LifecycleRun struct {
	Scanned, Eligible, Deleted, Blocked, Duration, Batches int64
}

func saveDaily(ctx context.Context, tx pgx.Tx, job, mode string, at time.Time, cutoff *time.Time, page BatchResult, elapsed time.Duration) error {
	// Reject unexpected labels before sending anything to PostgreSQL.
	for key, n := range page.Reasons {
		switch key {
		case "push_dependency", "busy_or_changed", "retry_contract", "busy", "changed", "oversized",
			"missing", "live", "restore", "plan", "schedule_undo", "focus", "occurrence",
			"invalid_stop_undo", "stop_undo", "invalid_event", "future", "comparison", "unsettled":
		default:
			return errors.New("invalid lifecycle reason")
		}
		if n < 0 || n > page.Blocked {
			return errors.New("invalid lifecycle reason count")
		}
	}
	for key, n := range page.ByTable {
		switch key {
		case "auth_refresh_tokens", "task_events", "focus_sessions", "recurrence_exceptions", "recurrence_series":
		default:
			return errors.New("invalid lifecycle table")
		}
		if n < 0 {
			return errors.New("invalid lifecycle side count")
		}
	}
	if page.Reasons == nil {
		page.Reasons = map[string]int64{}
	}
	if page.ByTable == nil {
		page.ByTable = map[string]int64{}
	}
	// Only activity belongs to the cleanup transaction. Its fixed cutoff may
	// predate today, and a paused canary may never reach the end of its scan.
	_, err := tx.Exec(ctx, `INSERT INTO lifecycle_daily AS d
 (day,job,mode,scanned,eligible,deleted,blocked,duration_ms,batch_count,last_cutoff,blocked_reasons,side_counts)
 VALUES (($1::timestamptz AT TIME ZONE 'UTC')::date,$2,$3,$4,$5,$6,$7,$8,1,$9,$10,$11)
 ON CONFLICT(day,job,mode) DO UPDATE SET
 last_cutoff=excluded.last_cutoff,
 blocked_reasons=lifecycle_add_counts(d.blocked_reasons,excluded.blocked_reasons),
 side_counts=lifecycle_add_counts(d.side_counts,excluded.side_counts),
 scanned=d.scanned+excluded.scanned,eligible=d.eligible+excluded.eligible,
 deleted=d.deleted+excluded.deleted,blocked=d.blocked+excluded.blocked,
 duration_ms=d.duration_ms+excluded.duration_ms,batch_count=d.batch_count+1`,
		at, job, mode, page.Scanned, page.Eligible, page.Deleted, page.Blocked, elapsed.Milliseconds(), cutoff, page.Reasons, page.ByTable)
	return err
}

func SaveOutbox(ctx context.Context, tx pgx.Tx, at, next time.Time, n int64, elapsed time.Duration) (LifecycleRun, error) {
	var r LifecycleRun
	err := tx.QueryRow(ctx, `UPDATE notification_maintenance SET next_run_at=$1,
 consecutive_failures=CASE WHEN $2::bigint<500 THEN 0 ELSE consecutive_failures END,last_success_at=CASE WHEN $2::bigint<500 THEN $3 ELSE last_success_at END,
 run_deleted=run_deleted+$2,duration_ms=duration_ms+$4,batch_count=batch_count+1
 WHERE name='cleanup' RETURNING run_deleted,duration_ms,batch_count`, next, n, at, elapsed.Milliseconds()).Scan(&r.Deleted, &r.Duration, &r.Batches)
	if err != nil {
		return r, err
	}
	r.Scanned, r.Eligible = r.Deleted, r.Deleted
	if n < 500 {
		if _, err := tx.Exec(ctx, `UPDATE notification_maintenance SET run_deleted=0,duration_ms=0,batch_count=0 WHERE name='cleanup'`); err != nil {
			return r, err
		}
	}
	return r, saveDaily(ctx, tx, "outbox", "apply", at, nil, BatchResult{Scanned: n, Eligible: n, Deleted: n}, elapsed)
}

// Count in bounded pages with a fixed cutoff. SKIP LOCKED on the delete
// path can leave old rows even after a short batch.
func MeasureOutbox(ctx context.Context, db DBTX, now time.Time) (int64, error) {
	var after *time.Time
	var id *string
	var total int64
	for {
		var n int64
		err := db.QueryRow(ctx, `WITH page AS (
 SELECT finished_at,id FROM notification_outbox WHERE finished_at IS NOT NULL
 AND finished_at < $1::timestamptz-interval '30 days'
 AND ($2::timestamptz IS NULL OR (finished_at,id)>($2,$3::uuid))
 ORDER BY finished_at,id LIMIT 500)
 SELECT count(*),max(finished_at),(SELECT id::text FROM page ORDER BY finished_at DESC,id DESC LIMIT 1) FROM page`, now, after, id).Scan(&n, &after, &id)
		if err != nil {
			return 0, err
		}
		total += n
		if n < 500 {
			break
		}
	}
	return total, nil
}

func SaveMeasurement(ctx context.Context, db DBTX, now time.Time, j LifecycleHealth, sample BatchResult) error {
	var size, age *int64
	if j.Job == "receipts" {
		size = &sample.ResponseBytes
		if sample.Blocked > 0 {
			age = &sample.OldestAgeSeconds
		}
	}
	_, err := db.Exec(ctx, `INSERT INTO lifecycle_daily(day,job,mode,measured_at,complete,backlog,measured_blocked,response_bytes,oldest_age_seconds)
 VALUES (($1::timestamptz AT TIME ZONE 'UTC')::date,$2,$3,$1,true,$4,$5,$6,$7)
 ON CONFLICT(day,job,mode) DO UPDATE SET measured_at=$1,complete=true,backlog=$4,measured_blocked=$5,response_bytes=$6,oldest_age_seconds=$7
 WHERE lifecycle_daily.measured_at IS NULL OR lifecycle_daily.measured_at < $1`, now, j.Job, j.Mode, sample.Eligible+sample.Blocked, sample.Blocked, size, age)
	return err
}

type DailyTotal struct {
	Job, Mode string
	Deleted   int64
}

func FinalizedTotals(ctx context.Context, db DBTX, day time.Time) ([]DailyTotal, error) {
	rows, err := db.Query(ctx, "SELECT job,mode,deleted FROM lifecycle_daily WHERE day=$1::date", day.UTC())
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[DailyTotal])
}

type LifecycleHealth struct {
	ResponseBytes, OldestAgeSeconds *int64
	Paused                          bool
	Job, Mode, TaskScope            string
	Success, Enabled                *time.Time
	Failures, Today                 int64
	Measured                        *time.Time
	Backlog, Blocked, Growth        *int64
}

func LifecycleHealthRows(ctx context.Context, db DBTX, now time.Time) ([]LifecycleHealth, error) {
	rows, err := db.Query(ctx, `WITH jobs AS (
 SELECT job,mode,task_scope,last_success_at,enabled_at,consecutive_failures,mode='apply' AND canary_used>=canary_limit AS paused FROM lifecycle_jobs
 UNION ALL SELECT 'outbox','apply','',last_success_at,enabled_at,consecutive_failures,false FROM notification_maintenance WHERE name='cleanup'
 ), samples AS (
 SELECT d.*,lag(backlog) OVER w AS previous FROM lifecycle_daily d JOIN jobs j USING(job,mode)
 WHERE complete AND measured_at>=j.enabled_at AND backlog IS NOT NULL
 WINDOW w AS (PARTITION BY job,mode ORDER BY day))
 SELECT s.response_bytes,s.oldest_age_seconds,j.paused,j.job,j.mode,j.task_scope,j.last_success_at,j.enabled_at,j.consecutive_failures,coalesce(d.deleted,0),
 s.measured_at,s.backlog,s.measured_blocked,
 (SELECT CASE WHEN count(*)=4 THEN
 least(3,coalesce(s.day-max(x.day) FILTER(WHERE x.backlog<=x.previous),3)) END
 FROM samples x WHERE x.job=j.job AND x.mode=j.mode AND x.day BETWEEN s.day-3 AND s.day)
 FROM jobs j LEFT JOIN lifecycle_daily d ON d.job=j.job AND d.mode=j.mode AND d.day=($1::timestamptz AT TIME ZONE 'UTC')::date
 LEFT JOIN LATERAL (SELECT * FROM samples WHERE job=j.job AND mode=j.mode ORDER BY day DESC LIMIT 1) s ON true`, now)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[LifecycleHealth])
}

type TableHealth struct {
	Name              string
	Bytes, Dead, Live *int64
	Vacuum            *time.Time
	Count             *int64
}

func PostgresTables(ctx context.Context, db DBTX) ([]TableHealth, error) {
	rows, err := db.Query(ctx, `SELECT relname,pg_total_relation_size(relid),n_dead_tup,n_live_tup,last_autovacuum,autovacuum_count
 FROM pg_stat_user_tables WHERE schemaname=current_schema() AND relname IN
 ('tasks','task_events','schedule_undos','mutation_receipts','auth_sessions','auth_refresh_tokens','notification_outbox','focus_sessions','daily_snapshots','daily_plan_entries','recurrence_exceptions')`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[TableHealth])
}
