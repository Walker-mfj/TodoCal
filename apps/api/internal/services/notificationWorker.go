package services

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PushSender interface {
	Send(context.Context, models.PushInput, []byte) (int, error)
}
type NotificationWorker struct {
	Pool   *pgxpool.Pool
	Now    func() time.Time
	Sender PushSender
	// The embedded scheduler enables bounded lateness for background delivery.
	EnforceLateness bool
	OnOutcome       func(string)
}

// Run queues only currently valid schedules and revalidates immediately before each
// attempt. A quiet-hour event is suppressed, not delivered as an unexpected backlog.
// Delivery is at-least-once across a crash after provider acceptance; payload tags
// give service workers a stable browser notification replacement identity.
func (w NotificationWorker) Run(ctx context.Context, limit int) (int, error) {
	if w.Sender == nil {
		return 0, nil
	}
	if limit < 1 || limit > 1000 {
		limit = 100
	}
	now := w.Now()
	e := repository.EnqueueNotifications(ctx, w.Pool, now, limit, w.EnforceLateness)
	if e != nil {
		return 0, e
	}
	count := 0
	for i := 0; i < limit; i++ {
		sent, found, err := w.deliver(ctx, w.Now())
		if err != nil {
			return count, err
		}
		if !found {
			break
		}
		if sent {
			count++
		}
	}
	return count, nil
}
func (w NotificationWorker) deliver(ctx context.Context, now time.Time) (bool, bool, error) {
	tx, e := w.Pool.Begin(ctx)
	if e != nil {
		return false, false, e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	claim, e := repository.ClaimNotification(ctx, tx, now)
	if errors.Is(e, pgx.ErrNoRows) {
		return false, false, nil
	}
	if e != nil {
		return false, false, e
	}
	finish := func(outcome string) (bool, bool, error) {
		err := repository.FinishNotification(ctx, tx, claim.ID, now, outcome)
		if err == nil {
			err = tx.Commit(ctx)
		}
		if err == nil && w.OnOutcome != nil {
			w.OnOutcome(outcome)
		}
		return outcome == "sent", true, err
	}
	// Refresh after acquiring locks: a slow DB must not use the batch's old clock
	// to start a send beyond its cutoff or during newly entered quiet hours.
	now = w.Now()
	kind, due, leadMinutes := claim.Kind, claim.Due, claim.Preferences.LeadMinutes
	if !claim.Valid || (w.EnforceLateness && !notificationCanSend(kind, due, leadMinutes, now)) {
		return finish("canceled")
	}
	quiet := NotificationPreferences(claim.Preferences)
	if quiet.IsQuiet(now, claim.Zone) || quiet.IsQuiet(due, claim.Zone) {
		return finish("quiet_hours")
	}
	body := "You have a TodoCal reminder."
	switch kind {
	case "task_start":
		body = "Your scheduled time is starting."
	case "task_lead":
		body = "Your scheduled time is approaching."
	case "deadline":
		body = "A task deadline is approaching."
	case "focus_complete":
		body = "Your focus session is complete."
	case "break_complete":
		body = "Your break is complete. Start your next session when ready."
	}
	// No task title, identifiers, account details or auth credentials in the payload.
	destination := "/?notification=calendar"
	if kind == "focus_complete" || kind == "break_complete" {
		destination = "/?notification=focus"
	}
	payload, _ := json.Marshal(map[string]string{"title": "TodoCal", "body": body, "url": destination, "tag": "todocal-" + uuid.NewSHA1(uuid.NameSpaceOID, []byte(claim.EventKey)).String()})
	attemptCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	status, sendErr := w.Sender.Send(attemptCtx, claim.Input, payload)
	cancel()
	if sendErr == nil && status >= 200 && status < 300 {
		return finish("sent")
	}
	if status == 404 || status == 410 {
		if e = repository.ExpirePushSubscription(ctx, tx, claim.SubscriptionID, now); e != nil {
			return false, true, e
		}
		return finish("expired")
	}
	attempts := claim.Attempts + 1
	if attempts >= 6 || (sendErr == nil && status >= 400 && status < 500 && status != 408 && status != 429) {
		return finish("failed")
	}
	delay := time.Minute * time.Duration(1<<uint(attempts-1))
	next := w.Now().Add(delay)
	if w.EnforceLateness && !notificationCanSend(kind, due, leadMinutes, next) {
		return finish("canceled")
	}
	e = repository.RetryNotification(ctx, tx, claim.ID, attempts, next)
	if e == nil {
		e = tx.Commit(ctx)
	}
	if e == nil && w.OnOutcome != nil {
		w.OnOutcome("retry")
	}
	return false, true, e
}
