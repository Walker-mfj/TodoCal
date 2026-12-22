package repository

import (
	"context"
	"iter"
	"time"

	"github.com/jackc/pgx/v5"
)

type RetentionTask struct {
	ID, Zone                                  string
	DeletedAt                                 *time.Time
	Revision                                  int64
	Through                                   *string
	Scheduled, Plan, Undo, Focus, InvalidSlot bool
}

func ReadRetentionTask(ctx context.Context, tx pgx.Tx, user, id string) (RetentionTask, error) {
	var t RetentionTask
	err := tx.QueryRow(ctx, `SELECT t.id::text,s.timezone,t.deleted_at,t.revision,p.caught_up_through::text,
 t.scheduled_date IS NOT NULL OR t.scheduled_start_at IS NOT NULL,
 EXISTS(SELECT 1 FROM daily_plan_entries d WHERE d.user_id=t.user_id AND d.task_id=t.id),
 EXISTS(SELECT 1 FROM schedule_undos u WHERE u.user_id=t.user_id AND u.task_id=t.id),
 EXISTS(SELECT 1 FROM focus_sessions f WHERE f.user_id=t.user_id AND f.task_id=t.id
 AND (f.status IN ('running','paused') OR f.ended_at IS NULL)),
 (t.series_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM recurrence_exceptions x WHERE x.user_id=t.user_id AND x.task_id=t.id
 AND x.series_id=t.series_id AND x.original_occurrence_date=t.original_occurrence_date AND x.reason='deleted'))
 OR EXISTS(SELECT 1 FROM recurrence_exceptions x WHERE x.user_id=t.user_id AND x.task_id=t.id
 AND (x.series_id,x.original_occurrence_date) IS DISTINCT FROM (t.series_id,t.original_occurrence_date))
 FROM tasks t JOIN settings s ON s.user_id=t.user_id
 LEFT JOIN planning_state p ON p.user_id=t.user_id
 WHERE t.user_id=$1 AND t.id=$2`, user, id).Scan(&t.ID, &t.Zone, &t.DeletedAt, &t.Revision, &t.Through, &t.Scheduled, &t.Plan, &t.Undo, &t.Focus, &t.InvalidSlot)
	return t, err
}

type RetentionStopGroup struct {
	Undo    []byte
	Expires *time.Time
}

type RetentionEvent struct {
	Kind       string
	At         time.Time
	Historical bool
	State      []byte
}

func RetentionStopGroups(ctx context.Context, tx pgx.Tx, user string) iter.Seq2[RetentionStopGroup, error] {
	return retentionRows[RetentionStopGroup](ctx, tx, `SELECT stop_undo,stop_undo_expires_at FROM recurrence_series
 WHERE user_id=$1 AND (stop_undo IS NOT NULL OR stop_undo_expires_at IS NOT NULL)`, user)
}

func RetentionEvents(ctx context.Context, tx pgx.Tx, user, id string) iter.Seq2[RetentionEvent, error] {
	return retentionRows[RetentionEvent](ctx, tx, `SELECT kind,occurred_at,historical_adjustment,
 CASE WHEN after_state ?& ARRAY['id','revision','scheduledDate'] THEN after_state END
 FROM task_events
 WHERE user_id=$1 AND task_id=$2`, user, id)
}

// Stream potentially large histories. A decision can stop the scan early,
// so release the rows before the next query on the same transaction.
func retentionRows[T any](ctx context.Context, tx pgx.Tx, query string, args ...any) iter.Seq2[T, error] {
	return func(yield func(T, error) bool) {
		var zero T
		rows, err := tx.Query(ctx, query, args...)
		if err != nil {
			yield(zero, err)
			return
		}
		defer rows.Close()
		for rows.Next() {
			row, err := pgx.RowToStructByPos[T](rows)
			if !yield(row, err) || err != nil {
				return
			}
		}
		if err := rows.Err(); err != nil {
			yield(zero, err)
		}
	}
}
