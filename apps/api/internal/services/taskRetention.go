package services

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
)

type Decision struct {
	Eligible bool
	Reason   string
}

// AssessTask never writes or settles. Apply must hold the account lock and
// require publication. Before publication this estimates age-only potential.
func AssessTask(ctx context.Context, tx pgx.Tx, user, id string, now time.Time) (Decision, error) {
	t, err := repository.ReadRetentionTask(ctx, tx, user, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Decision{Reason: "missing"}, nil
	}
	if err != nil {
		return Decision{}, err
	}
	if t.DeletedAt == nil {
		return Decision{Reason: "live"}, nil
	}
	start, err := RestorePolicyStart(ctx, tx)
	if err != nil {
		return Decision{}, err
	}
	if start == nil {
		start = t.DeletedAt
	}
	switch {
	case now.Before(RestoreDeadline(*t.DeletedAt, *start)):
		return Decision{Reason: "restore"}, nil
	case t.Plan:
		return Decision{Reason: "plan"}, nil
	case t.Undo:
		// Even expired or consumed links wait for the separately gated undo
		// job. Purging them here would bypass its publication and canary.
		return Decision{Reason: "schedule_undo"}, nil
	case t.Focus:
		return Decision{Reason: "focus"}, nil
	case t.InvalidSlot:
		return Decision{Reason: "occurrence"}, nil
	}
	reason, err := retentionStopReason(ctx, tx, user, t.ID, now)
	if err == nil && reason == "" {
		reason, err = retentionEventReason(ctx, tx, user, t, now)
	}
	return Decision{Eligible: err == nil && reason == "", Reason: reason}, err
}

func retentionStopReason(ctx context.Context, tx pgx.Tx, user, id string, now time.Time) (string, error) {
	rows, err := repository.RetentionStopGroups(ctx, tx, user)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	for rows.Next() {
		var raw []byte
		var expires *time.Time
		if err := rows.Scan(&raw, &expires); err != nil {
			return "", err
		}
		members, err := StopUndoTasks(raw)
		if err != nil {
			return "invalid_stop_undo", nil
		}
		if _, ok := members[id]; ok && (expires == nil || now.Before(*expires)) {
			return "stop_undo", nil
		}
	}
	return "", rows.Err()
}

// A historical deletion wins at every cutoff. Otherwise only accept a
// deletion preceding every possible comparison day. The snapshot zone
// projecting the instant and account zone selecting the cutoff can differ,
// so bound each offset independently across the international date line.
func retentionEventReason(ctx context.Context, tx pgx.Tx, user string, t repository.RetentionTask, now time.Time) (string, error) {
	loc, err := time.LoadLocation(t.Zone)
	if err != nil {
		return "invalid_event", nil
	}
	rows, err := repository.RetentionEvents(ctx, tx, user, t.ID)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var lastDate string
	var deleted, historical, visible, seen bool
	for rows.Next() {
		var raw []byte
		var at time.Time
		var kind string
		var adjusted bool
		if err := rows.Scan(&kind, &at, &adjusted, &raw); err != nil {
			return "", err
		}
		seen = true
		var state deletionState
		if !validDeletionState(raw, &state) || state.ID != t.ID || state.Revision < 1 || state.Revision > t.Revision || at.After(*t.DeletedAt) {
			return "invalid_event", nil
		}
		if state.Revision == t.Revision {
			if deleted || kind != "deleted" || !at.Equal(*t.DeletedAt) || state.DeletedAt == nil || state.DeletedAt.UnixMicro() != at.UnixMicro() {
				return "invalid_event", nil
			}
			if (state.ScheduledDate != nil) != t.Scheduled {
				return "invalid_event", nil
			}
			deleted, historical = true, adjusted
		}
		if state.ScheduledDate == nil {
			if state.ScheduledStartAt != nil {
				return "invalid_event", nil
			}
			continue
		}
		date, err := time.Parse(time.DateOnly, *state.ScheduledDate)
		if err != nil {
			return "invalid_event", nil
		}
		lastDate = max(lastDate, *state.ScheduledDate)
		if state.ScheduledStartAt != nil {
			start := state.ScheduledStartAt.UTC()
			lastDate = max(lastDate, start.In(loc).Format(time.DateOnly), start.Add(14*time.Hour).Format(time.DateOnly))
			date = start.Add(-14 * time.Hour).Truncate(24 * time.Hour)
		}
		if kind != "deleted" && t.DeletedAt.After(date.Add(-14*time.Hour)) {
			visible = true
		}
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	if !deleted && (lastDate != "" || t.Scheduled || seen) {
		return "invalid_event", nil
	}
	if lastDate >= now.In(loc).Format(time.DateOnly) {
		return "future", nil
	}
	if visible && !historical {
		return "comparison", nil
	}
	if lastDate != "" && (t.Through == nil || lastDate > *t.Through) {
		return "unsettled", nil
	}
	return "", nil
}

// JSONB preserves distinct case variants while encoding/json matches struct
// fields case-insensitively. Reject aliases of every field used in the proof.
func validDeletionState(raw []byte, state *deletionState) bool {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return false
	}
	for key := range fields {
		for _, exact := range []string{"id", "revision", "scheduledDate", "scheduledStartAt", "deletedAt"} {
			if key != exact && strings.EqualFold(key, exact) {
				return false
			}
		}
	}
	return json.Unmarshal(raw, state) == nil
}
