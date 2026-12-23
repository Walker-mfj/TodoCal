package repository

import (
	"context"
	"time"

	"focuscalendar/internal/models"
	"github.com/jackc/pgx/v5"
)

type RefreshFamily struct {
	ID        string
	User      models.User
	Expires   time.Time
	Revoked   *time.Time
	BrowserID string
}

func LockRefreshFamily(ctx context.Context, tx pgx.Tx, hash string) (RefreshFamily, error) {
	var f RefreshFamily
	err := tx.QueryRow(ctx, `SELECT a.id::text,u.id::text,u.email,a.refresh_expires_at,a.revoked_at,COALESCE(a.browser_id::text,'')
 FROM auth_sessions a JOIN auth_refresh_tokens t ON t.session_id=a.id JOIN users u ON u.id=a.user_id
 WHERE t.token_hash=$1 FOR UPDATE OF a`, hash).Scan(&f.ID, &f.User.ID, &f.User.Email, &f.Expires, &f.Revoked, &f.BrowserID)
	return f, err
}

// Read separately after the family lock so a concurrent rotation is visible.
func ReadRefreshToken(ctx context.Context, db DBTX, hash string) (*time.Time, []byte, error) {
	var consumed *time.Time
	var response []byte
	err := db.QueryRow(ctx, "SELECT consumed_at,retry_response FROM auth_refresh_tokens WHERE token_hash=$1", hash).Scan(&consumed, &response)
	return consumed, response, err
}

func LastRefreshRotation(ctx context.Context, db DBTX, id string) (*time.Time, error) {
	var last *time.Time
	err := db.QueryRow(ctx, "SELECT max(consumed_at) FROM auth_refresh_tokens WHERE session_id=$1", id).Scan(&last)
	return last, err
}

func ClearExpiredRefreshResponses(ctx context.Context, db DBTX, id string, cutoff time.Time) error {
	_, err := db.Exec(ctx, "UPDATE auth_refresh_tokens SET retry_response=NULL WHERE session_id=$1 AND consumed_at<=$2 AND retry_response IS NOT NULL", id, cutoff)
	return err
}

func ConsumeRefreshToken(ctx context.Context, db DBTX, hash string, now time.Time, response []byte) error {
	_, err := db.Exec(ctx, "UPDATE auth_refresh_tokens SET consumed_at=$2,retry_response=$3 WHERE token_hash=$1", hash, now, response)
	return err
}

func InsertRefreshSuccessor(ctx context.Context, db DBTX, hash, id string, response []byte) error {
	_, err := db.Exec(ctx, "INSERT INTO auth_refresh_tokens(token_hash,session_id,retry_response) VALUES($1,$2,$3)", hash, id, response)
	return err
}

func RotateSession(ctx context.Context, db DBTX, id, tokenHash, csrfHash string, expires, refreshExpires time.Time) error {
	_, err := db.Exec(ctx, `UPDATE auth_sessions SET token_hash=$2,csrf_hash=$3,expires_at=$4,refresh_expires_at=$5 WHERE id=$1`, id, tokenHash, csrfHash, expires, refreshExpires)
	return err
}

func SetSessionRefresh(ctx context.Context, db DBTX, id string, expires time.Time, browserID string) error {
	_, err := db.Exec(ctx, "UPDATE auth_sessions SET refresh_expires_at=$2,browser_id=NULLIF($3,'')::uuid WHERE id=$1", id, expires, browserID)
	return err
}

func InsertRefreshToken(ctx context.Context, db DBTX, hash, id string) error {
	_, err := db.Exec(ctx, "INSERT INTO auth_refresh_tokens(token_hash,session_id) VALUES($1,$2)", hash, id)
	return err
}
