package repository

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type UndoKey struct {
	UserID, ID uuid.UUID
}

type undoCursor struct {
	ExpiresAt time.Time
	UndoKey
}

// Scan before locking so a busy row counts toward the limit and the cursor
// advances past it. A later traversal starts from the beginning.
func CleanupUndos(ctx context.Context, tx pgx.Tx, _ time.Time, p BatchPolicy, cursor string) (BatchResult, error) {
	var r BatchResult
	var last undoCursor
	if cursor != "" {
		if err := json.Unmarshal([]byte(cursor), &last); err != nil {
			return r, err
		}
	}
	rows, err := tx.Query(ctx, `SELECT expires_at,user_id,id FROM schedule_undos
 WHERE expires_at <= $1 AND (expires_at,user_id,id) > ($2,$3,$4)
 ORDER BY expires_at,user_id,id LIMIT $5`, p.Cutoff, last.ExpiresAt, last.UserID, last.ID, p.BatchSize)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	var keys []UndoKey
	for rows.Next() {
		if err := rows.Scan(&last.ExpiresAt, &last.UserID, &last.ID); err != nil {
			return r, err
		}
		keys = append(keys, last.UndoKey)
	}
	if err := rows.Err(); err != nil {
		return r, err
	}
	r.Scanned = int64(len(keys))
	if len(keys) == 0 {
		return r, nil
	}
	if len(keys) == p.BatchSize {
		encoded, err := json.Marshal(last)
		if err != nil {
			return r, err
		}
		r.More, r.NextCursor = true, string(encoded)
	}
	if p.Mode != "apply" {
		r.Eligible = r.Scanned
		return r, nil
	}
	r.Deleted, err = DeleteExpiredUndos(ctx, tx, p.Cutoff, keys)
	r.Eligible = r.Deleted
	r.Blocked = r.Scanned - r.Deleted
	r.Reasons = map[string]int64{"busy_or_changed": r.Blocked}
	return r, err
}

func DeleteExpiredUndos(ctx context.Context, tx pgx.Tx, cutoff time.Time, keys []UndoKey) (int64, error) {
	users, ids := make([]uuid.UUID, len(keys)), make([]uuid.UUID, len(keys))
	for i, k := range keys {
		users[i], ids[i] = k.UserID, k.ID
	}
	tag, err := tx.Exec(ctx, `WITH locked AS (
 SELECT u.user_id,u.id FROM schedule_undos u
 JOIN unnest($2::uuid[],$3::uuid[]) k(user_id,id) USING(user_id,id)
 WHERE u.expires_at <= $1 FOR UPDATE OF u SKIP LOCKED
 )
 DELETE FROM schedule_undos u USING locked l
 WHERE u.user_id=l.user_id AND u.id=l.id AND u.expires_at <= $1`, cutoff, users, ids)
	return tag.RowsAffected(), err
}
