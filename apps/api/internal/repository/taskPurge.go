package repository

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type PurgeKey struct {
	At       time.Time
	User, ID uuid.UUID
	Revision int64
}

// Scan without task locks. The worker stops at the first change of account.
func PurgeCandidates(ctx context.Context, tx pgx.Tx, scope string, groups bool, cutoff time.Time, last PurgeKey, limit int) ([]PurgeKey, error) {
	query := `SELECT deleted_at,user_id,id,revision FROM tasks
 WHERE deleted_at <= $1 AND (deleted_at,user_id,id)>($2,$3,$4)
 AND ($6='recurring' OR (series_id IS NULL AND ($6='settled' OR (scheduled_date IS NULL AND scheduled_start_at IS NULL))))
 ORDER BY deleted_at,user_id,id LIMIT $5`
	if groups {
		query = `SELECT stop_undo_expires_at,user_id,id,revision FROM recurrence_series
 WHERE stop_undo_expires_at <= $1 AND (stop_undo_expires_at,user_id,id)>($2,$3,$4) AND $6='recurring'
 ORDER BY stop_undo_expires_at,user_id,id LIMIT $5`
	}
	rows, err := tx.Query(ctx, query, cutoff, last.At, last.User, last.ID, limit, scope)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[PurgeKey])
}

func LockPurgeAccount(ctx context.Context, tx pgx.Tx, user string) (string, error) {
	var zone string
	err := tx.QueryRow(ctx, "SELECT timezone FROM settings WHERE user_id=$1 FOR UPDATE SKIP LOCKED", user).Scan(&zone)
	return zone, err
}

func LockPurgeTask(ctx context.Context, tx pgx.Tx, k PurgeKey) error {
	var one int
	return tx.QueryRow(ctx, `SELECT 1 FROM tasks WHERE user_id=$1 AND id=$2 AND deleted_at=$3 AND revision=$4 FOR UPDATE SKIP LOCKED`, k.User, k.ID, k.At, k.Revision).Scan(&one)
}

const PurgeChildLimit = 500

type PurgeChildren struct{ Focus, Exceptions, Events int64 }

func (c PurgeChildren) Total() int64 { return c.Focus + c.Exceptions + c.Events }

func CountPurgeChildren(ctx context.Context, tx pgx.Tx, user, id string) (PurgeChildren, error) {
	var c PurgeChildren
	err := tx.QueryRow(ctx, `SELECT
 (SELECT count(*) FROM (SELECT 1 FROM focus_sessions WHERE user_id=$1 AND task_id=$2 LIMIT $3) f),
 (SELECT count(*) FROM (SELECT 1 FROM recurrence_exceptions WHERE user_id=$1 AND task_id=$2 LIMIT $3) x),
 (SELECT count(*) FROM (SELECT 1 FROM task_events WHERE user_id=$1 AND task_id=$2 LIMIT $3) e)`, user, id, PurgeChildLimit+1).Scan(&c.Focus, &c.Exceptions, &c.Events)
	return c, err
}

// PurgeTask requires the account and task locks and a successful assessment.
// Any error must abort the caller's entire transaction.
func PurgeTask(ctx context.Context, tx pgx.Tx, user, id string, deletedAt time.Time) error {
	c, err := CountPurgeChildren(ctx, tx, user, id)
	if err != nil {
		return err
	}
	if c.Total() > PurgeChildLimit {
		return errors.New("task exceeds purge budget")
	}
	for _, step := range []struct {
		sql  string
		want int64
	}{
		{`UPDATE focus_sessions SET task_id=NULL WHERE user_id=$1 AND task_id=$2 AND ended_at IS NOT NULL AND status IN ('completed','ended')`, c.Focus},
		{`UPDATE recurrence_exceptions SET task_id=NULL WHERE user_id=$1 AND task_id=$2 AND reason='deleted'`, c.Exceptions},
		{`DELETE FROM task_events WHERE user_id=$1 AND task_id=$2`, c.Events},
	} {
		tag, err := tx.Exec(ctx, step.sql, user, id)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != step.want {
			return errors.New("purge dependency changed")
		}
	}
	tag, err := tx.Exec(ctx, "DELETE FROM tasks WHERE user_id=$1 AND id=$2 AND deleted_at=$3", user, id, deletedAt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("purge target changed")
	}
	return nil
}
