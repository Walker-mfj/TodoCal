package repository

import (
	"context"
	"time"

	"focuscalendar/internal/models"

	"github.com/jackc/pgx/v5"
)

type SettlementDay struct {
	Date            string
	Exists, Touched bool
}

// An empty day gets a header only if its original journal date or an exception
// touched it. Timed entries may also qualify on their projected reporting date.
func ListSettlementDays(ctx context.Context, db DBTX, user string, dates []string) ([]SettlementDay, error) {
	rows, err := db.Query(ctx, `WITH requested AS (
		SELECT unnest($2::text[]) AS date
	), touched AS (
		SELECT after_state->>'scheduledDate' AS date FROM task_events
		WHERE user_id=$1 AND after_state->>'scheduledDate'=ANY($2::text[])
		UNION SELECT original_occurrence_date::text FROM recurrence_exceptions
		WHERE user_id=$1 AND original_occurrence_date=ANY($2::text[]::date[])
	)
	SELECT d.date,s.date IS NOT NULL,t.date IS NOT NULL FROM requested d
	LEFT JOIN daily_snapshots s ON s.user_id=$1 AND s.date=d.date::date
	LEFT JOIN touched t ON t.date=d.date ORDER BY d.date`, user, dates)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[SettlementDay])
}

// A task can move between dates after the first date's cutoff. Identify
// candidate task/date pairs, then check the latest eligible event across ALL
// schedules of each task (including moves, deletions and historical edits).
func ListSettlementStates(ctx context.Context, db DBTX, user, zone string, dates []string, cutoffs []time.Time) (map[string][]models.Task, error) {
	rows, err := db.Query(ctx, `WITH days AS (
		SELECT d::date AS date, cutoff FROM unnest($3::text[], $4::timestamptz[]) AS days(d,cutoff)
	), candidates AS (
		SELECT DISTINCT d.date,d.cutoff,e.task_id FROM task_events e
		JOIN days d ON d.date=COALESCE(((e.after_state->>'scheduledStartAt')::timestamptz AT TIME ZONE $2)::date,
			(e.after_state->>'scheduledDate')::date)
		WHERE e.user_id=$1 AND (e.occurred_at<d.cutoff OR e.historical_adjustment)
		AND NOT EXISTS (SELECT 1 FROM daily_plan_entries p WHERE p.user_id=$1 AND p.task_id=e.task_id AND p.date<>d.date)
	)
	SELECT c.date::text,latest.after_state FROM candidates c
	CROSS JOIN LATERAL (
		SELECT e.kind,e.after_state FROM task_events e WHERE e.user_id=$1 AND e.task_id=c.task_id
		AND (e.occurred_at<c.cutoff OR e.historical_adjustment)
		ORDER BY e.occurred_at DESC,(e.after_state->>'revision')::bigint DESC LIMIT 1
	) latest
	WHERE latest.kind<>'deleted' AND c.date=COALESCE(((latest.after_state->>'scheduledStartAt')::timestamptz AT TIME ZONE $2)::date,
		(latest.after_state->>'scheduledDate')::date)`, user, zone, dates, cutoffs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string][]models.Task)
	for rows.Next() {
		var date string
		var task models.Task
		if err := rows.Scan(&date, &task); err != nil {
			return nil, err
		}
		out[date] = append(out[date], task)
	}
	return out, rows.Err()
}

func ListReopenedDates(ctx context.Context, db DBTX, user, today string) ([]string, error) {
	rows, err := db.Query(ctx, `SELECT DISTINCT task_local_date(t)::text FROM tasks t WHERE t.user_id=$1
	AND t.deleted_at IS NULL AND task_local_date(t)<$2::date
	AND NOT EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=t.user_id AND p.task_id=t.id)
	ORDER BY 1`, user, today)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func ListSettlementSupplements(ctx context.Context, db DBTX, user string, dates []string) ([]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND deleted_at IS NULL
	AND task_local_date(tasks)=ANY($2::text[]::date[])
	AND NOT EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=tasks.user_id AND p.task_id=tasks.id)`), user, dates)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}

func InsertSettlementHeaders(ctx context.Context, db DBTX, user, zone string, now time.Time, dates []string, planned, completed []int, ensure bool) error {
	query := `INSERT INTO daily_snapshots(user_id,date,timezone,planned,completed,finalized_at)
	SELECT $1,v.date::date,$2,v.planned,v.completed,$3 FROM unnest($4::text[],$5::int[],$6::int[]) v(date,planned,completed)`
	if ensure {
		query += ` ON CONFLICT(user_id,date) DO NOTHING`
	}
	_, err := db.Exec(ctx, query, user, zone, now, dates, planned, completed)
	return err
}

type DatedSnapshotEntry struct {
	Date, TaskID, State string
}

// Report dates actually changed by a supplemental insert so a retry preserves
// both accepted JSON and the snapshot revision. Initial entries stay strict.
func InsertDatedSnapshotEntries(ctx context.Context, db DBTX, user string, entries []DatedSnapshotEntry, supplemental bool) ([]string, error) {
	dates, ids, states := make([]string, len(entries)), make([]string, len(entries)), make([]string, len(entries))
	for i, entry := range entries {
		dates[i], ids[i], states[i] = entry.Date, entry.TaskID, entry.State
	}
	query := `INSERT INTO daily_plan_entries(user_id,date,task_id,task_state)
		SELECT $1,v.date::date,v.id::uuid,v.state::jsonb FROM unnest($2::text[],$3::text[],$4::text[]) v(date,id,state)`
	if !supplemental {
		_, err := db.Exec(ctx, query, user, dates, ids, states)
		return nil, err
	}
	rows, err := db.Query(ctx, `WITH inserted AS (`+query+` ON CONFLICT DO NOTHING RETURNING date)
		SELECT DISTINCT date::text FROM inserted`, user, dates, ids, states)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func RecountSettlementDates(ctx context.Context, db DBTX, user string, dates []string) error {
	_, err := db.Exec(ctx, `UPDATE daily_snapshots s SET planned=c.planned,completed=c.completed,revision=s.revision+1 FROM (
		SELECT date,count(*) AS planned,count(*) FILTER (WHERE task_state->'task'->>'status'='complete') AS completed
		FROM daily_plan_entries WHERE user_id=$1 AND date=ANY($2::text[]::date[]) GROUP BY date
	) c WHERE s.user_id=$1 AND s.date=c.date`, user, dates)
	return err
}
