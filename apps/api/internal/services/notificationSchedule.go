package services

import (
	"context"
	"time"

	"focuscalendar/internal/repository"
)

// NextDue separates unqueued per-device candidates from delivery retries. A
// missing sender disables only delivery; Focus settlement still runs.
func (w NotificationWorker) NextDue(ctx context.Context) (time.Time, error) {
	if w.Sender == nil {
		return time.Time{}, nil
	}
	due, err := repository.NextNotificationDue(ctx, w.Pool, w.Now(), w.EnforceLateness)
	if due == nil {
		return time.Time{}, err
	}
	return *due, err
}
