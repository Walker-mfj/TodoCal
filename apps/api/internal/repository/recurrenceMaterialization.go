package repository

import (
	"context"
	"slices"
	"time"

	"focuscalendar/internal/models"

	"github.com/jackc/pgx/v5"
)

const OccurrenceBatchSize = 500

// OccurrenceSlot carries the immutable series slot and its resolved report date.
type OccurrenceSlot struct {
	SeriesID string
	Original string
	Date     string
	StartAt  *time.Time
}

func OccurrencesMaterialized(ctx context.Context, db DBTX, user string, slots []OccurrenceSlot, explicit, zone string) ([]bool, error) {
	out := make([]bool, 0, len(slots))
	for chunk := range slices.Chunk(slots, OccurrenceBatchSize) {
		series, originals, dates := make([]string, len(chunk)), make([]string, len(chunk)), make([]string, len(chunk))
		starts := make([]*time.Time, len(chunk))
		for i, slot := range chunk {
			series[i], originals[i], dates[i], starts[i] = slot.SeriesID, slot.Original, slot.Date, slot.StartAt
		}
		rows, err := db.Query(ctx, `SELECT
			EXISTS (SELECT 1 FROM recurrence_series WHERE user_id=$1 AND id=c.series::uuid AND original_cutoff<=c.original::date)
			OR EXISTS (SELECT 1 FROM tasks WHERE user_id=$1 AND series_id=c.series::uuid AND original_occurrence_date=c.original::date)
			OR EXISTS (SELECT 1 FROM recurrence_exceptions WHERE user_id=$1 AND series_id=c.series::uuid AND original_occurrence_date=c.original::date)
			OR (c.series<>$6 AND EXISTS (
				SELECT 1 FROM daily_snapshots WHERE user_id=$1 AND date=c.date::date
				AND NOT (c.start_at IS NOT NULL AND c.start_at>=((c.date::date+1)::timestamp AT TIME ZONE timezone)
					AND c.start_at<((c.date::date+1)::timestamp AT TIME ZONE $7))))
			FROM unnest($2::text[], $3::text[], $4::text[], $5::timestamptz[])
			WITH ORDINALITY AS c(series,original,date,start_at,ordinal) ORDER BY c.ordinal`, user, series, originals, dates, starts, explicit, zone)
		if err != nil {
			return nil, err
		}
		found, err := pgx.CollectRows(rows, pgx.RowTo[bool])
		if err != nil {
			return nil, err
		}
		out = append(out, found...)
	}
	return out, nil
}

func InsertInvalidTimeExceptions(ctx context.Context, db DBTX, user string, invalid []OccurrenceSlot, now time.Time) error {
	if len(invalid) == 0 {
		return nil
	}
	series, dates := make([]string, len(invalid)), make([]string, len(invalid))
	for i, slot := range invalid {
		series[i], dates[i] = slot.SeriesID, slot.Original
	}
	_, err := db.Exec(ctx, `INSERT INTO recurrence_exceptions(user_id,series_id,original_occurrence_date,reason,created_at)
		SELECT $1,series::uuid,date::date,'invalid_local_time',$4 FROM unnest($2::text[],$3::text[]) AS c(series,date)
		ON CONFLICT DO NOTHING`, user, series, dates, now)
	return err
}

type NewOccurrence struct {
	models.TaskInput
	ID        string     `json:"id"`
	SeriesID  string     `json:"seriesId"`
	Original  string     `json:"original"`
	CreatedAt time.Time  `json:"createdAt"`
	StartAt   *time.Time `json:"startAt"`
	EndAt     *time.Time `json:"endAt"`
}

// The returned tasks use the same persisted defaults, precision and display
// projection as normal task reads. They are the source of the created events.
func InsertOccurrences(ctx context.Context, db DBTX, user string, occurrences []NewOccurrence) ([]models.Task, error) {
	rows, err := db.Query(ctx, `INSERT INTO tasks(user_id,id,title,description,group_id,priority,scheduled_date,start_time,end_time,
			deadline,estimated_pomodoros,created_at,updated_at,series_id,original_occurrence_date,focus_minutes,
			scheduled_end_date,scheduled_start_at,scheduled_end_at)
		SELECT $1,id,title,description,"groupId",priority,"scheduledDate","startTime","endTime",
			deadline,"estimatedPomodoros","createdAt","createdAt","seriesId",original,"focusMinutes",
			"scheduledEndDate","startAt","endAt"
		FROM jsonb_to_recordset($2::jsonb) AS c(id uuid,title text,description text,"groupId" uuid,priority text,
			"scheduledDate" date,"startTime" time,"endTime" time,deadline timestamptz,"estimatedPomodoros" integer,
			"createdAt" timestamptz,"seriesId" uuid,original date,"focusMinutes" integer,
			"scheduledEndDate" date,"startAt" timestamptz,"endAt" timestamptz)
		RETURNING `+insertedTaskColumns, user, occurrences)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}
