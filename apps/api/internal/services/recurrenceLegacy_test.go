package services

import (
	"context"
	"time"

	"focuscalendar/internal/repository"
)

// Frozen scalar guard for recurrence parity tests; production uses batched reads.
func legacyOccurrenceIsMaterialized(ctx context.Context, db repository.DBTX, userID string, seriesID string, original string, date string, explicit string, startAt *time.Time, zone string, resultExists *bool) error {
	return db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM recurrence_series WHERE user_id=$1 AND id=$2 AND original_cutoff <= $3::date) OR EXISTS(SELECT 1 FROM tasks WHERE user_id=$1 AND series_id=$2 AND original_occurrence_date=$3) OR EXISTS(SELECT 1 FROM recurrence_exceptions WHERE user_id=$1 AND series_id=$2 AND original_occurrence_date=$3) OR ($2::text<>$5 AND EXISTS(SELECT 1 FROM daily_snapshots WHERE user_id=$1 AND date=$4 AND NOT ($6::timestamptz IS NOT NULL AND $6 >= (($4::date+1)::timestamp AT TIME ZONE timezone) AND $6 < (($4::date+1)::timestamp AT TIME ZONE $7))))`, userID, seriesID, original, date, explicit, startAt, zone).Scan(resultExists)
}
