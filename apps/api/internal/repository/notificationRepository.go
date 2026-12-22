package repository

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"time"

	"focuscalendar/internal/models"
	"github.com/jackc/pgx/v5"
)

func NotificationPreferences(ctx context.Context, tx pgx.Tx, user string) (models.NotificationPreferences, error) {
	p := models.NotificationPreferences{LeadMinutes: 5, Revision: 1}
	_, e := tx.Exec(ctx, "INSERT INTO notification_preferences(user_id) VALUES($1) ON CONFLICT DO NOTHING", user)
	if e != nil {
		return p, e
	}
	e = tx.QueryRow(ctx, `SELECT task_start,deadline,focus_complete,break_complete,lead_minutes,quiet_start,quiet_end,revision FROM notification_preferences WHERE user_id=$1`, user).Scan(&p.TaskStart, &p.Deadline, &p.FocusComplete, &p.BreakComplete, &p.LeadMinutes, &p.QuietStart, &p.QuietEnd, &p.Revision)
	return p, e
}
func SaveNotificationPreferences(ctx context.Context, tx pgx.Tx, user string, p models.NotificationPreferences) error {
	_, e := tx.Exec(ctx, `UPDATE notification_preferences SET task_start=$2,deadline=$3,focus_complete=$4,break_complete=$5,lead_minutes=$6,quiet_start=$7,quiet_end=$8,revision=revision+1 WHERE user_id=$1`, user, p.TaskStart, p.Deadline, p.FocusComplete, p.BreakComplete, p.LeadMinutes, p.QuietStart, p.QuietEnd)
	return e
}

type PushDevice struct {
	DeviceName    string    `json:"deviceName"`
	EndpointHash  string    `json:"endpointHash"`
	ID            string    `json:"id"`
	CreatedAt     time.Time `json:"createdAt"`
	CurrentDevice bool      `json:"currentDevice"`
}

func ListPushDevices(ctx context.Context, tx pgx.Tx, user, session string, now time.Time) ([]PushDevice, error) {
	rows, e := tx.Query(ctx, `SELECT p.id,p.created_at,p.session_id=$2::uuid,p.device_name,p.endpoint FROM push_subscriptions p JOIN auth_sessions a ON a.id=p.session_id WHERE p.user_id=$1 AND p.revoked_at IS NULL AND a.revoked_at IS NULL ORDER BY p.created_at,p.id`, user, session)
	if e != nil {
		return nil, e
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (PushDevice, error) {
		var d PushDevice
		var endpoint string
		if err := row.Scan(&d.ID, &d.CreatedAt, &d.CurrentDevice, &d.DeviceName, &endpoint); err != nil {
			return d, err
		}
		hash := sha256.Sum256([]byte(endpoint))
		d.EndpointHash = hex.EncodeToString(hash[:])
		return d, nil
	})
}

func RevokeOtherBrowserAccounts(ctx context.Context, db DBTX, browserID, userID string, now time.Time) error {
	_, err := db.Exec(ctx, `UPDATE push_subscriptions p SET revoked_at=$3 FROM auth_sessions a WHERE p.session_id=a.id AND a.browser_id=$1::uuid AND p.user_id<>$2 AND p.revoked_at IS NULL`, browserID, userID, now)
	return err
}

func RebindBrowserSubscriptions(ctx context.Context, db DBTX, id, userID, browserID string) error {
	_, err := db.Exec(ctx, `UPDATE push_subscriptions p SET session_id=$1 FROM auth_sessions a WHERE p.session_id=a.id AND p.user_id=$2 AND a.browser_id=$3::uuid AND a.revoked_at IS NULL AND p.revoked_at IS NULL`, id, userID, browserID)
	return err
}

func CountOtherPushDevices(ctx context.Context, db DBTX, user, endpoint string) (int, error) {
	var count int
	err := db.QueryRow(ctx, `SELECT count(*) FROM push_subscriptions s JOIN auth_sessions a ON a.id=s.session_id
 WHERE s.user_id=$1 AND s.revoked_at IS NULL AND a.revoked_at IS NULL AND s.endpoint<>$2`, user, endpoint).Scan(&count)
	return count, err
}

func DeletePushEndpoint(ctx context.Context, db DBTX, endpoint string) error {
	_, err := db.Exec(ctx, "DELETE FROM push_subscriptions WHERE endpoint=$1", endpoint)
	return err
}

func InsertPushSubscription(ctx context.Context, db DBTX, id, user, session string, in models.PushInput, now time.Time) error {
	_, err := db.Exec(ctx, `INSERT INTO push_subscriptions(id,user_id,session_id,endpoint,p256dh,auth,created_at,device_name)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, id, user, session, in.Endpoint, in.Keys.P256dh, in.Keys.Auth, now, in.DeviceName)
	return err
}

func RevokePushDevice(ctx context.Context, db DBTX, id, user string, now time.Time) (bool, error) {
	tag, err := db.Exec(ctx, "UPDATE push_subscriptions SET revoked_at=$3 WHERE id=$1 AND user_id=$2", id, user, now)
	return tag.RowsAffected() != 0, err
}
