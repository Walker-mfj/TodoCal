package repository

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// SessionExpiry uses the last right to authenticate unless revocation ended it sooner.
const SessionExpiry = "COALESCE(a.revoked_at,GREATEST(a.expires_at,COALESCE(a.refresh_expires_at,a.expires_at)))"

// The FK is on session_id alone. Even a revoked or mismatched-owner reference
// would cascade to subscriptions and outbox, so check all references.
const hasSessionPush = "EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.session_id=a.id)"

type sessionCursor struct {
	Expiry time.Time
	ID     uuid.UUID
}

func CleanupSessions(ctx context.Context, tx pgx.Tx, _ time.Time, p BatchPolicy, cursor string) (BatchResult, error) {
	var r BatchResult
	var last sessionCursor
	if cursor != "" {
		if err := json.Unmarshal([]byte(cursor), &last); err != nil {
			return r, err
		}
	}
	rows, err := tx.Query(ctx, `SELECT `+SessionExpiry+`,a.id,a.user_id,`+hasSessionPush+`
 FROM auth_sessions a WHERE `+SessionExpiry+` <= $1 AND (`+SessionExpiry+`,a.id)>($2,$3)
 ORDER BY 1,2 LIMIT $4`, p.Cutoff, last.Expiry, last.ID, p.BatchSize)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	var users, ids []uuid.UUID
	var dependencies int64
	for rows.Next() {
		var user uuid.UUID
		var push bool
		if err := rows.Scan(&last.Expiry, &last.ID, &user, &push); err != nil {
			return r, err
		}
		r.Scanned++
		if push {
			dependencies++
			continue
		}
		users = append(users, user)
		ids = append(ids, last.ID)
	}
	if err := rows.Err(); err != nil {
		return r, err
	}
	if r.Scanned > 0 && r.Scanned == int64(p.BatchSize) {
		encoded, err := json.Marshal(last)
		if err != nil {
			return r, err
		}
		r.More, r.NextCursor = true, string(encoded)
	}
	r.Eligible = int64(len(ids))
	if p.Mode == "apply" && len(ids) > 0 {
		// Lock the family first as Refresh does. FOR UPDATE excludes FK KEY SHARE
		// locks. A separate DELETE gets a fresh READ COMMITTED snapshot for push
		// inserts committed between the scan and acquisition of the family lock.
		locked, err := tx.Query(ctx, `SELECT a.user_id,a.id FROM auth_sessions a
 JOIN unnest($2::uuid[],$3::uuid[]) k(user_id,id) USING(user_id,id)
 WHERE `+SessionExpiry+` <= $1 FOR UPDATE OF a SKIP LOCKED`, p.Cutoff, users, ids)
		if err != nil {
			return r, err
		}
		defer locked.Close()
		users, ids = users[:0], ids[:0]
		for locked.Next() {
			var user, id uuid.UUID
			if err := locked.Scan(&user, &id); err != nil {
				return r, err
			}
			users = append(users, user)
			ids = append(ids, id)
		}
		if err := locked.Err(); err != nil {
			return r, err
		}
		// The outer SELECT uses the same snapshot as DELETE, before FK cascades.
		var tokens int64
		err = tx.QueryRow(ctx, `WITH removed AS (DELETE FROM auth_sessions a USING unnest($2::uuid[],$3::uuid[]) k(user_id,id)
 WHERE a.user_id=k.user_id AND a.id=k.id AND `+SessionExpiry+` <= $1 AND NOT `+hasSessionPush+` RETURNING a.id)
 SELECT count(*), (SELECT count(*) FROM auth_refresh_tokens t JOIN removed r ON r.id=t.session_id) FROM removed`, p.Cutoff, users, ids).Scan(&r.Deleted, &tokens)
		if err != nil {
			return r, err
		}
		r.ByTable = map[string]int64{"auth_refresh_tokens": tokens}
		r.Eligible = r.Deleted
		dependencies += int64(len(ids)) - r.Deleted
	}
	r.Blocked = r.Scanned - r.Eligible
	r.Reasons = map[string]int64{"push_dependency": dependencies, "busy_or_changed": r.Blocked - dependencies}
	return r, nil
}
