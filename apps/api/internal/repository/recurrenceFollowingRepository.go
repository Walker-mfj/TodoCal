package repository

import (
	"context"
	"time"

	"focuscalendar/internal/models"
)

// Tail membership follows the original slot even after an occurrence is moved.
func TailTasks(ctx context.Context, db DBTX, user, id, cutoff string) ([]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND series_id=$2 AND original_occurrence_date >= $3::date`)+` ORDER BY original_occurrence_date`, user, id, cutoff)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}

func InsertFollowingSeries(ctx context.Context, db DBTX, user, original, id string, raw []byte, group *string, cutoff string, deadlineOffset *int, deadlineTime *string, now time.Time, offset int) error {
	_, err := db.Exec(ctx, `INSERT INTO recurrence_series(
 user_id,id,template,group_id,start_date,cadence,interval_days,end_date,stopped_after,
 deadline_offset,deadline_time,created_at,schedule_offset_days,original_cutoff,timezone)
 SELECT user_id,$3,$4,$5,$6,cadence,interval_days,end_date,stopped_after,
 $7,$8,$9,$10,original_cutoff,timezone FROM recurrence_series
 WHERE user_id=$1 AND id=$2`, user, original, id, raw, group, cutoff,
		deadlineOffset, deadlineTime, now, offset)
	return err
}

func UpdateSeriesCadence(ctx context.Context, db DBTX, user, id, cadence string, intervalDays int, end *string) error {
	_, err := db.Exec(ctx, `UPDATE recurrence_series SET cadence=$3,interval_days=$4,end_date=$5 WHERE user_id=$1 AND id=$2`, user, id, cadence, intervalDays, end)
	return err
}

func SetSeriesCutoff(ctx context.Context, db DBTX, user, id string, cutoff *string) error {
	_, err := db.Exec(ctx, `UPDATE recurrence_series SET original_cutoff=$3,revision=revision+1,stop_undo=NULL,stop_undo_expires_at=NULL WHERE user_id=$1 AND id=$2`, user, id, cutoff)
	return err
}

func MoveTailTasks(ctx context.Context, db DBTX, user, original, cutoff, next string) error {
	_, err := db.Exec(ctx, `UPDATE tasks SET series_id=$4,revision=revision+1 WHERE user_id=$1 AND series_id=$2 AND original_occurrence_date >= $3::date`, user, original, cutoff, next)
	return err
}

func MoveTailExceptions(ctx context.Context, db DBTX, user, original, cutoff, next string) error {
	_, err := db.Exec(ctx, `UPDATE recurrence_exceptions SET series_id=$4 WHERE user_id=$1 AND series_id=$2 AND original_occurrence_date >= $3::date`, user, original, cutoff, next)
	return err
}

func SaveTailStop(ctx context.Context, db DBTX, user, id, cutoff string, raw []byte, now time.Time) error {
	_, err := db.Exec(ctx, `UPDATE recurrence_series SET original_cutoff=$3,revision=revision+1,stop_undo=$4,
 stop_undo_expires_at=(SELECT greatest(started_at,$5::timestamptz)+interval '720 hours' FROM restore_policy)
 WHERE user_id=$1 AND id=$2`, user, id, cutoff, raw, now)
	return err
}

type TailEditState struct {
	Protected bool
	Exception string
}

// Read protections and exceptions at the same immutable slots as TailTasks,
// before ownership moves. Missing exceptions correspond to ordinary slots.
func TailEditStates(ctx context.Context, db DBTX, user, series, cutoff string) (map[string]TailEditState, error) {
	rows, err := db.Query(ctx, `SELECT t.id::text,
		EXISTS(SELECT 1 FROM focus_sessions f WHERE f.user_id=t.user_id AND f.task_id=t.id)
		OR EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=t.user_id AND p.task_id=t.id),
		COALESCE(e.reason,'')
		FROM tasks t LEFT JOIN recurrence_exceptions e
		  ON e.user_id=t.user_id AND e.series_id=t.series_id AND e.original_occurrence_date=t.original_occurrence_date
		WHERE t.user_id=$1 AND t.series_id=$2 AND t.original_occurrence_date >= $3::date`, user, series, cutoff)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	states := make(map[string]TailEditState)
	for rows.Next() {
		var id string
		var state TailEditState
		if err := rows.Scan(&id, &state.Protected, &state.Exception); err != nil {
			return nil, err
		}
		states[id] = state
	}
	return states, rows.Err()
}

func DeleteRuleExclusions(ctx context.Context, db DBTX, user string, ids []string) error {
	_, err := db.Exec(ctx, `DELETE FROM recurrence_exceptions e USING tasks t
			WHERE t.user_id=$1 AND t.id=ANY($2::uuid[]) AND e.user_id=t.user_id AND e.series_id=t.series_id
			AND e.original_occurrence_date=t.original_occurrence_date AND e.reason='rule_excluded'`, user, ids)
	return err
}
