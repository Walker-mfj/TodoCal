package perftest

import (
	"context"
	"encoding/json"
	"errors"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Explain runs only SELECTs, in a read-only transaction on the guarded DB.
// The scheduled-task plan uses the same SQL as the production range read.
func Explain(ctx context.Context, pool *pgxpool.Pool) (map[string]json.RawMessage, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	if _, err = tx.Exec(ctx, "SET TRANSACTION READ ONLY"); err != nil {
		return nil, err
	}
	var user string
	if err = tx.QueryRow(ctx, "SELECT id::text FROM users ORDER BY id LIMIT 1").Scan(&user); err != nil {
		return nil, errors.New("seed a fixture before EXPLAIN")
	}
	var dates []string
	if err = tx.QueryRow(ctx, `SELECT array_agg(DISTINCT task_local_date(tasks)::text ORDER BY task_local_date(tasks)::text) FROM tasks WHERE user_id=$1`, user).Scan(&dates); err != nil {
		return nil, err
	}
	queries := map[string]string{
		"snapshotSummaries": `SELECT date::text,timezone,planned,completed FROM daily_snapshots WHERE user_id=$1 AND date=ANY($2::text[]::date[])`,
		"scheduledTasks":    repository.DateScheduledTasksSQL(),
	}
	out := map[string]json.RawMessage{}
	for name, query := range queries {
		var raw []byte
		if err = tx.QueryRow(ctx, "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+query, user, dates).Scan(&raw); err != nil {
			return nil, err
		}
		out[name] = raw
	}
	return out, nil
}
