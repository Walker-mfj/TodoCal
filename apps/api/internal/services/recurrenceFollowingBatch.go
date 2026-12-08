package services

import (
	"context"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

type tailEditState struct {
	protected bool
	exception string
}

// Read protections and exceptions at the same immutable slots as tailTasks,
// before ownership moves. Missing exceptions correspond to ordinary slots.
func tailEditStates(ctx context.Context, tx pgx.Tx, user, series, cutoff string) (map[string]tailEditState, error) {
	rows, err := tx.Query(ctx, `SELECT t.id::text,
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
	states := make(map[string]tailEditState)
	for rows.Next() {
		var id string
		var state tailEditState
		if err := rows.Scan(&id, &state.protected, &state.exception); err != nil {
			return nil, err
		}
		states[id] = state
	}
	return states, rows.Err()
}

func restoreRuleOccurrences(ctx context.Context, tx pgx.Tx, user, zone string, now time.Time, tasks []Task) (map[string]Task, error) {
	revisions := make(map[string]int64, len(tasks))
	for chunk := range slices.Chunk(tasks, 500) {
		ids := make([]string, 0, len(chunk))
		for _, t := range chunk {
			revisions[t.ID] = t.Revision
			ids = append(ids, t.ID)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM recurrence_exceptions e USING tasks t
			WHERE t.user_id=$1 AND t.id=ANY($2::uuid[]) AND e.user_id=t.user_id AND e.series_id=t.series_id
			AND e.original_occurrence_date=t.original_occurrence_date AND e.reason='rule_excluded'`, user, ids); err != nil {
			return nil, err
		}
	}
	return restoreOccurrences(ctx, tx, user, zone, now, revisions)
}
