package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// RestorePolicyStart returns nil until explicit publication.
func RestorePolicyStart(ctx context.Context, db DBTX) (*time.Time, error) {
	var start *time.Time
	err := db.QueryRow(ctx, "SELECT (SELECT started_at FROM restore_policy)").Scan(&start)
	return start, err
}

func LockExpiredStopUndo(ctx context.Context, tx pgx.Tx, user, seriesID string, now time.Time) ([]byte, error) {
	var raw []byte
	err := tx.QueryRow(ctx, `SELECT stop_undo FROM recurrence_series
 WHERE user_id=$1 AND id=$2 AND stop_undo_expires_at <= $3
 AND EXISTS (SELECT 1 FROM restore_policy WHERE started_at + interval '720 hours' <= $3)
 FOR UPDATE SKIP LOCKED`, user, seriesID, now).Scan(&raw)
	return raw, err
}

func ClearExpiredStopUndo(ctx context.Context, tx pgx.Tx, user, seriesID string) (bool, error) {
	tag, err := tx.Exec(ctx, `UPDATE recurrence_series SET stop_undo=NULL,stop_undo_expires_at=NULL WHERE user_id=$1 AND id=$2`, user, seriesID)
	return tag.RowsAffected() == 1, err
}
