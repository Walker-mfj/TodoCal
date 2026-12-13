package repository

import (
	"context"
	"github.com/jackc/pgx/v5"
	"time"
)

type LifecycleRun struct {
	Scanned, Eligible, Deleted, Blocked, Duration, Batches int64
}

func saveDaily(ctx context.Context, tx pgx.Tx, job, mode string, at time.Time, page BatchResult, elapsed time.Duration, total LifecycleRun) error {
	// A partial page affects activity only. Use the entire completed keyset
	// traversal for backlog, including deferred rows and excluding committed deletes.
	var measured *time.Time
	if !page.More && job != "outbox" {
		measured = &at
	}
	_, err := tx.Exec(ctx, `INSERT INTO lifecycle_daily AS d
 (day,job,mode,scanned,eligible,deleted,blocked,duration_ms,batch_count,measured_at,complete,backlog,measured_blocked)
 VALUES (($1::timestamptz AT TIME ZONE 'UTC')::date,$2,$3,$4,$5,$6,$7,$8,1,$9::timestamptz,$9 IS NOT NULL,
 CASE WHEN $9 IS NOT NULL THEN $10::bigint END,CASE WHEN $9 IS NOT NULL THEN $11::bigint END)
 ON CONFLICT(day,job,mode) DO UPDATE SET
 scanned=d.scanned+excluded.scanned,eligible=d.eligible+excluded.eligible,
 deleted=d.deleted+excluded.deleted,blocked=d.blocked+excluded.blocked,
 duration_ms=d.duration_ms+excluded.duration_ms,batch_count=d.batch_count+1,
 complete=d.complete OR excluded.complete,measured_at=coalesce(excluded.measured_at,d.measured_at),
 backlog=coalesce(excluded.backlog,d.backlog),measured_blocked=coalesce(excluded.measured_blocked,d.measured_blocked)`,
		at, job, mode, page.Scanned, page.Eligible, page.Deleted, page.Blocked, elapsed.Milliseconds(), measured, total.Eligible-total.Deleted+total.Blocked, total.Blocked)
	return err
}

func SaveOutbox(ctx context.Context, tx pgx.Tx, at, next time.Time, n int64, elapsed time.Duration) (LifecycleRun, error) {
	var r LifecycleRun
	err := tx.QueryRow(ctx, `UPDATE notification_maintenance SET next_run_at=$1,
 consecutive_failures=0,last_success_at=CASE WHEN $2::bigint<500 THEN $3 ELSE last_success_at END,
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
	return r, saveDaily(ctx, tx, "outbox", "apply", at, BatchResult{Scanned: n, Eligible: n, Deleted: n}, elapsed, r)
}

// Count in bounded pages with a fixed cutoff. SKIP LOCKED on the delete
// path can leave old rows even after a short batch.
func MeasureOutbox(ctx context.Context, db DBTX, now time.Time) error {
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
			return err
		}
		total += n
		if n < 500 {
			break
		}
	}
	_, err := db.Exec(ctx, `INSERT INTO lifecycle_daily(day,job,mode,measured_at,complete,backlog,measured_blocked)
 VALUES (($1::timestamptz AT TIME ZONE 'UTC')::date,'outbox','apply',$1,true,$2,0)
 ON CONFLICT(day,job,mode) DO UPDATE SET measured_at=$1,complete=true,backlog=$2,measured_blocked=0`, now, total)
	return err
}

type LifecycleHealth struct {
	Paused                   bool
	Job, Mode                string
	Success, Enabled         *time.Time
	Failures, Today          int64
	Measured                 *time.Time
	Backlog, Blocked, Growth *int64
}

func LifecycleHealthRows(ctx context.Context, db DBTX, now time.Time) ([]LifecycleHealth, error) {
	rows, err := db.Query(ctx, `WITH jobs AS (
 SELECT job,mode,last_success_at,enabled_at,consecutive_failures,mode='apply' AND canary_used>=canary_limit AS paused FROM lifecycle_jobs
 UNION ALL SELECT 'outbox','apply',last_success_at,enabled_at,consecutive_failures,false FROM notification_maintenance WHERE name='cleanup'
 ), samples AS (
 SELECT *,lag(backlog) OVER w AS previous FROM lifecycle_daily
 WHERE complete AND measured_at IS NOT NULL AND backlog IS NOT NULL
 WINDOW w AS (PARTITION BY job,mode ORDER BY day))
 SELECT j.paused,j.job,j.mode,j.last_success_at,j.enabled_at,j.consecutive_failures,coalesce(d.deleted,0),
 s.measured_at,s.backlog,s.measured_blocked,
 (SELECT CASE WHEN count(*)=4 THEN
 least(3,coalesce(s.day-max(x.day) FILTER(WHERE x.backlog<=x.previous),3)) END
 FROM samples x WHERE x.job=j.job AND x.mode=j.mode AND x.day BETWEEN s.day-3 AND s.day)
 FROM jobs j LEFT JOIN lifecycle_daily d ON d.job=j.job AND d.mode=j.mode AND d.day=($1::timestamptz AT TIME ZONE 'UTC')::date
 LEFT JOIN LATERAL (SELECT * FROM samples WHERE job=j.job AND mode=j.mode AND measured_at>=j.enabled_at ORDER BY day DESC LIMIT 1) s ON true`, now)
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
