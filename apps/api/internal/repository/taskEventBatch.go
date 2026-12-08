package repository

import (
	"context"
	"encoding/json"
	"time"

	"focuscalendar/internal/models"

	"github.com/jackc/pgx/v5"
)

type TaskAttribution struct{ TaskID, Date, Zone string }

func ReadTaskAttributions(ctx context.Context, db DBTX, user string, ids []string) ([]TaskAttribution, error) {
	rows, err := db.Query(ctx, `SELECT p.task_id::text,p.date::text,COALESCE(p.task_state->>'timezone',s.timezone)
 FROM daily_plan_entries p JOIN daily_snapshots s USING(user_id,date)
 WHERE p.user_id=$1 AND p.task_id=ANY($2::uuid[])`, user, ids)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[TaskAttribution])
}

type DeletionRecord struct {
	TaskID, Zone string
	State        json.RawMessage
}

func ReadLatestDeletions(ctx context.Context, db DBTX, user string, ids []string) ([]DeletionRecord, error) {
	rows, err := db.Query(ctx, `SELECT DISTINCT ON(task_id) task_id::text,timezone,after_state FROM task_events
 WHERE user_id=$1 AND task_id=ANY($2::uuid[]) AND kind='deleted'
 ORDER BY task_id,occurred_at DESC,(after_state->>'revision')::bigint DESC`, user, ids)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[DeletionRecord])
}

type TaskEventRow struct {
	TaskID     string          `json:"task_id"`
	Kind       string          `json:"kind"`
	At         time.Time       `json:"at"`
	Date       string          `json:"date"`
	Zone       string          `json:"zone"`
	Before     json.RawMessage `json:"before_state"`
	After      json.RawMessage `json:"after_state"`
	Historical bool            `json:"historical"`
}

func InsertTaskEvents(ctx context.Context, db DBTX, user string, events []TaskEventRow) error {
	_, err := db.Exec(ctx, `INSERT INTO task_events(user_id,id,task_id,kind,occurred_at,local_date,timezone,before_state,after_state,historical_adjustment)
 SELECT $1,gen_random_uuid(),task_id,kind,at,date,zone,before_state,after_state,historical
 FROM jsonb_to_recordset($2::jsonb) e(task_id uuid,kind text,at timestamptz,date date,zone text,before_state jsonb,after_state jsonb,historical boolean)`, user, events)
	return err
}

type HistoryAdjustment struct {
	TaskID       string       `json:"task_id"`
	Date         string       `json:"date"`
	Zone         string       `json:"zone"`
	At           time.Time    `json:"at"`
	ExistingOnly bool         `json:"-"`
	State        *models.Task `json:"state,omitempty"`
	EntryZone    string       `json:"entry_zone"`
}

// Retain the first header's timezone and timestamp and one revision increment
// per change, including historical deletions that leave the date empty.
func ApplyHistoryAdjustments(ctx context.Context, db DBTX, user string, adjustments []HistoryAdjustment) error {
	if len(adjustments) == 0 {
		return nil
	}
	var dates []string
	for _, a := range adjustments {
		if a.ExistingOnly {
			dates = append(dates, a.Date)
		}
	}
	existing := map[string]bool{}
	if len(dates) > 0 {
		rows, err := db.Query(ctx, `SELECT date::text FROM daily_snapshots WHERE user_id=$1 AND date=ANY($2::text[]::date[])`, user, dates)
		if err != nil {
			return err
		}
		found, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		for _, date := range found {
			existing[date] = true
		}
	}
	accepted := adjustments[:0]
	var headers []HistoryAdjustment
	for _, a := range adjustments {
		if !existing[a.Date] {
			if a.ExistingOnly {
				continue
			}
			headers = append(headers, a)
			existing[a.Date] = true
		}
		accepted = append(accepted, a)
	}
	if len(accepted) == 0 {
		return nil
	}
	if len(headers) > 0 {
		if _, err := db.Exec(ctx, `INSERT INTO daily_snapshots(user_id,date,timezone,planned,completed,finalized_at)
  SELECT $1,date,zone,0,0,at FROM jsonb_to_recordset($2::jsonb) h(date date,zone text,at timestamptz)
  ON CONFLICT DO NOTHING`, user, headers); err != nil {
			return err
		}
	}
	data, err := json.Marshal(accepted)
	if err != nil {
		return err
	}
	if _, err = db.Exec(ctx, `DELETE FROM daily_plan_entries p USING jsonb_to_recordset($2::jsonb) a(date date,task_id uuid)
 WHERE p.user_id=$1 AND p.date=a.date AND p.task_id=a.task_id`, user, data); err != nil {
		return err
	}
	if _, err = db.Exec(ctx, `INSERT INTO daily_plan_entries(user_id,date,task_id,task_state)
 SELECT $1,a.date,a.task_id,jsonb_build_object('timezone',a.entry_zone,'task',a.state,'groupName',g.name,'groupColor',g.color)
 FROM jsonb_to_recordset($2::jsonb) a(date date,task_id uuid,entry_zone text,state jsonb)
 LEFT JOIN groups g ON g.user_id=$1 AND g.id=(a.state->>'groupId')::uuid WHERE a.state IS NOT NULL`, user, data); err != nil {
		return err
	}
	_, err = db.Exec(ctx, `WITH changes AS (
 SELECT date,count(*) AS revisions FROM jsonb_to_recordset($2::jsonb) a(date date) GROUP BY date
 ), totals AS (
 SELECT c.date,c.revisions,count(p.task_id) AS planned,count(p.task_id) FILTER(WHERE p.task_state->'task'->>'status'='complete') AS completed
 FROM changes c LEFT JOIN daily_plan_entries p ON p.user_id=$1 AND p.date=c.date GROUP BY c.date,c.revisions)
 UPDATE daily_snapshots s SET planned=t.planned,completed=t.completed,revision=s.revision+t.revisions
 FROM totals t WHERE s.user_id=$1 AND s.date=t.date`, user, data)
	return err
}
