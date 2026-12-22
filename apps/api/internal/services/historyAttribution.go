package services

import (
	"context"
	"encoding/json"
	"errors"

	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
)

// Keep deletion provenance in the journal even after the reporting entry is
// removed. A snapshot for the date alone does not prove task attribution.
type deletionState struct {
	Task
	HistoricalAttribution map[string]string `json:"historicalAttribution,omitempty"`
}

func restoredAttribution(ctx context.Context, tx pgx.Tx, user string, before Task) (map[string]string, error) {
	raw, err := repository.LatestDeletionState(ctx, tx, user, before.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return decodeRestoredAttribution(raw, before)
}

func decodeRestoredAttribution(raw []byte, before Task) (map[string]string, error) {
	var saved deletionState
	if err := json.Unmarshal(raw, &saved); err != nil {
		return nil, err
	}
	// Never reuse provenance from an earlier deletion or a different schedule.
	// PostgreSQL stores timestamps at microsecond precision; journal JSON may
	// retain nanoseconds from the command clock.
	if saved.DeletedAt == nil || before.DeletedAt == nil || saved.DeletedAt.UnixMicro() != before.DeletedAt.UnixMicro() || !sameScheduledStart(saved.Task, before) {
		return nil, nil
	}
	return saved.HistoricalAttribution, nil
}
