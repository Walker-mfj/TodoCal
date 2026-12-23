package repository

import (
	"context"
	"time"

	"focuscalendar/internal/models"
	"github.com/jackc/pgx/v5"
)

// Shared by enqueue and NextDue. Join alias p is notification_preferences.
// Using the same predicate keeps expired candidates from spinning the timer.
const notificationCandidateWindow = ` AND c.due_at >= $1::timestamptz - CASE c.kind
 WHEN 'task_start' THEN interval '10 minutes'
 WHEN 'deadline' THEN interval '15 minutes' ELSE interval '5 minutes' END
 AND (c.kind <> 'task_lead' OR c.due_at + make_interval(mins=>p.lead_minutes) > $1)`

func candidateWindow(enforceLateness bool) string {
	if enforceLateness {
		return notificationCandidateWindow
	}
	return ""
}

func EnqueueNotifications(ctx context.Context, db DBTX, now time.Time, limit int, enforceLateness bool) error {
	window := candidateWindow(enforceLateness)
	_, err := db.Exec(ctx, `INSERT INTO notification_outbox(id,subscription_id,event_key,due_at,kind,next_attempt_at)
 SELECT gen_random_uuid(),s.id,c.event_key,c.due_at,c.kind,$1 FROM notification_candidates c
 JOIN push_subscriptions s ON s.user_id=c.user_id JOIN auth_sessions a ON a.id=s.session_id
 JOIN notification_preferences p ON p.user_id=c.user_id
 WHERE s.revoked_at IS NULL AND a.revoked_at IS NULL
 AND c.due_at>=$1::timestamptz-interval '24 hours' AND c.due_at<=$1 AND c.due_at>=s.created_at
 AND NOT EXISTS(SELECT 1 FROM notification_outbox o WHERE o.subscription_id=s.id AND o.event_key=c.event_key)
 `+window+` ORDER BY c.due_at,s.id LIMIT $2 ON CONFLICT DO NOTHING`, now, limit)
	return err
}

func NextNotificationDue(ctx context.Context, db DBTX, now time.Time, enforceLateness bool) (*time.Time, error) {
	window := candidateWindow(enforceLateness)
	var due *time.Time
	// Probe the earliest candidates before doing a subscription/outbox lookup
	// for every future event. A hit is necessarily a global minimum. When
	// the entire prefix is ineligible, fall back in the same MVCC snapshot.
	const deliverable = `EXISTS (SELECT 1 FROM push_subscriptions s JOIN auth_sessions a ON a.id=s.session_id
 WHERE s.user_id=c.user_id AND s.revoked_at IS NULL AND a.revoked_at IS NULL AND c.due_at>=s.created_at
 AND NOT EXISTS (SELECT 1 FROM notification_outbox o WHERE o.subscription_id=s.id AND o.event_key=c.event_key))`
	err := db.QueryRow(ctx, `WITH candidates AS NOT MATERIALIZED (
 SELECT c.user_id,c.event_key,c.due_at FROM notification_candidates c
 JOIN notification_preferences p ON p.user_id=c.user_id
 WHERE c.due_at >= $1::timestamptz-interval '24 hours' `+window+`
 ), earliest AS (
 SELECT * FROM candidates ORDER BY due_at LIMIT 64
 )
 SELECT LEAST(
   (SELECT min(next_attempt_at) FROM notification_outbox WHERE finished_at IS NULL),
   COALESCE(
     (SELECT min(c.due_at) FROM earliest c WHERE `+deliverable+`),
     (SELECT min(c.due_at) FROM candidates c WHERE `+deliverable+`)
   )
 )`, now).Scan(&due)
	return due, err
}

type NotificationClaim struct {
	ID, SubscriptionID, Kind, EventKey, Zone string
	Due                                      time.Time
	Attempts                                 int
	Valid                                    bool
	Input                                    models.PushInput
	Preferences                              models.NotificationPreferences
}

// ClaimNotification locks the outbox row and subscription until the
// caller records a terminal outcome or a retry in this same transaction.
func ClaimNotification(ctx context.Context, tx pgx.Tx, now time.Time) (NotificationClaim, error) {
	var c NotificationClaim
	var sessionID string
	err := tx.QueryRow(ctx, `SELECT o.id,s.id,o.kind,o.event_key,o.due_at,o.attempts,s.session_id,s.endpoint,s.p256dh,s.auth,st.timezone,
 COALESCE(p.quiet_start,''),COALESCE(p.quiet_end,''),COALESCE(p.lead_minutes,0),
 s.revoked_at IS NULL AND a.revoked_at IS NULL AND o.due_at>=$1::timestamptz-interval '24 hours'
 AND EXISTS(SELECT 1 FROM notification_candidates c WHERE c.user_id=s.user_id AND c.event_key=o.event_key AND c.due_at=o.due_at)
 FROM notification_outbox o JOIN push_subscriptions s ON s.id=o.subscription_id JOIN auth_sessions a ON a.id=s.session_id
 JOIN settings st ON st.user_id=s.user_id LEFT JOIN notification_preferences p ON p.user_id=s.user_id
 WHERE o.finished_at IS NULL AND o.next_attempt_at<=$1 ORDER BY o.next_attempt_at,o.id
 LIMIT 1 FOR UPDATE OF o,s SKIP LOCKED`, now).Scan(
		&c.ID, &c.SubscriptionID, &c.Kind, &c.EventKey, &c.Due, &c.Attempts, &sessionID,
		&c.Input.Endpoint, &c.Input.Keys.P256dh, &c.Input.Keys.Auth, &c.Zone,
		&c.Preferences.QuietStart, &c.Preferences.QuietEnd, &c.Preferences.LeadMinutes, &c.Valid)
	if err != nil || !c.Valid {
		return c, err
	}
	// Serialize only with revocations (migration 40). A separate statement
	// after acquiring the lock sees a concurrent logout that committed while
	// the claim was being read. Never send based on the earlier snapshot.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(push_session_key($1))", sessionID); err != nil {
		return c, err
	}
	err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM auth_sessions WHERE id=$1 AND revoked_at IS NULL)", sessionID).Scan(&c.Valid)
	return c, err
}

func FinishNotification(ctx context.Context, db DBTX, id string, now time.Time, outcome string) error {
	_, err := db.Exec(ctx, "UPDATE notification_outbox SET finished_at=$2,outcome=$3 WHERE id=$1", id, now, outcome)
	return err
}

func ExpirePushSubscription(ctx context.Context, db DBTX, subID string, now time.Time) error {
	_, err := db.Exec(ctx, "UPDATE push_subscriptions SET revoked_at=$2 WHERE id=$1", subID, now)
	return err
}

func RetryNotification(ctx context.Context, db DBTX, id string, attempts int, next time.Time) error {
	_, err := db.Exec(ctx, "UPDATE notification_outbox SET attempts=$2,next_attempt_at=$3,outcome='retry' WHERE id=$1", id, attempts, next)
	return err
}

func RecordOutboxFailure(ctx context.Context, db DBTX, version string) (int, error) {
	var failures int
	err := db.QueryRow(ctx, `UPDATE notification_maintenance SET consecutive_failures=consecutive_failures+1 WHERE name='cleanup' AND xmin::text=$1 RETURNING consecutive_failures`, version).Scan(&failures)
	return failures, err
}

func LockOutboxCleanup(ctx context.Context, tx pgx.Tx) (time.Time, string, error) {
	var due time.Time
	var version string
	err := tx.QueryRow(ctx, "SELECT next_run_at,xmin::text FROM notification_maintenance WHERE name='cleanup' FOR UPDATE").Scan(&due, &version)
	return due, version, err
}

func DeleteExpiredNotifications(ctx context.Context, tx pgx.Tx, now time.Time, limit int) (int64, error) {
	tag, err := tx.Exec(ctx, `WITH expired AS (
 SELECT id FROM notification_outbox WHERE finished_at IS NOT NULL
 AND finished_at < $1::timestamptz-interval '30 days'
 ORDER BY finished_at,id LIMIT $2 FOR UPDATE SKIP LOCKED
 ) DELETE FROM notification_outbox o USING expired e WHERE o.id=e.id`, now, limit)
	return tag.RowsAffected(), err
}
