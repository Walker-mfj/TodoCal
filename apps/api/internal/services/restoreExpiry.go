package services

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func RestoreDeadline(deletedAt, policyStart time.Time) time.Time {
	if deletedAt.Before(policyStart) {
		deletedAt = policyStart
	}
	return deletedAt.UTC().Add(720 * time.Hour)
}

// StopUndoTasks validates the legacy revision map and the following envelope.
// Unknown data cannot prove a task safe to purge.
func StopUndoTasks(raw []byte) (map[string]int64, error) {
	undo, valid := decodeStopUndo(raw)
	if !valid {
		return nil, Conflict()
	}
	return undo.Tasks, nil
}

func decodeStopUndo(raw []byte) (tailUndo, bool) {
	var fields map[string]json.RawMessage
	var undo tailUndo
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		return tailUndo{}, false
	}
	if _, ok := fields["kind"]; ok {
		if len(fields) != 3 || fields["tasks"] == nil || fields["previousCutoff"] == nil || json.Unmarshal(raw, &undo) != nil || undo.Kind != "following" || undo.Tasks == nil {
			return tailUndo{}, false
		}
		if undo.PreviousCutoff != nil {
			if _, err := time.Parse(time.DateOnly, *undo.PreviousCutoff); err != nil {
				return tailUndo{}, false
			}
		}
	} else if json.Unmarshal(raw, &undo.Tasks) != nil {
		return tailUndo{}, false
	}
	for key, rev := range undo.Tasks {
		id, err := uuid.Parse(key)
		if err != nil || id.String() != key || rev < 1 {
			return tailUndo{}, false
		}
	}
	return undo, true
}

// RetireStopUndo processes one candidate under the caller's settings lock.
// Scan by series, independently of task candidates, to include empty groups.
func RetireStopUndo(ctx context.Context, tx pgx.Tx, user, seriesID string, now time.Time) (bool, error) {
	raw, err := repository.LockExpiredStopUndo(ctx, tx, user, seriesID, now)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if _, valid := decodeStopUndo(raw); !valid {
		return false, nil
	}
	return repository.ClearExpiredStopUndo(ctx, tx, user, seriesID)
}
