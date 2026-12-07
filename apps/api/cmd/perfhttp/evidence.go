package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
	"os"
)

type inventory map[string]map[string]string
type queryer interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Initial rows are immutable for this workload. Additional rows from normal
// read-triggered settlement are permitted, but removal or alteration is not.
func captureInventory(ctx context.Context, q queryer, m manifest) (inventory, error) {
	ids := make([]string, len(m.Accounts))
	for i, a := range m.Accounts {
		ids[i] = a.ID
	}
	result := inventory{}
	for table, key := range map[string]string{"tasks": "id::text", "task_events": "id::text", "daily_snapshots": "date::text", "daily_plan_entries": "date::text||':'||task_id::text"} {
		rows, err := q.Query(ctx, "SELECT user_id::text||':'||"+key+",to_jsonb(t)::text FROM "+pgx.Identifier{table}.Sanitize()+" t WHERE user_id=ANY($1::uuid[])", ids)
		if err != nil {
			return nil, err
		}
		result[table] = map[string]string{}
		for rows.Next() {
			var key, value string
			if err = rows.Scan(&key, &value); err != nil {
				rows.Close()
				return nil, err
			}
			sum := sha256.Sum256([]byte(value))
			result[table][key] = hex.EncodeToString(sum[:])
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
	}
	return result, nil
}
func retained(initial, current inventory) error {
	if len(initial) != 4 || len(initial["tasks"]) == 0 || len(initial["task_events"]) == 0 {
		return errors.New("missing original fixture inventory")
	}
	for table, rows := range initial {
		for key, hash := range rows {
			if hash == "" || current[table][key] != hash {
				return fmt.Errorf("original fixture row missing or changed: %s", table)
			}
		}
	}
	return nil
}
func readEvidence(path string, m manifest) (map[string]int64, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, errors.New("k6 summary evidence required")
	}
	var summary struct {
		Metrics map[string]struct {
			Count *int64 `json:"count"`
		} `json:"metrics"`
	}
	if err = json.Unmarshal(data, &summary); err != nil {
		return nil, errors.New("invalid k6 mutation evidence")
	}
	result := map[string]int64{}
	for _, a := range m.Accounts {
		metric, ok := summary.Metrics["successful_mutations{account:"+a.ID+"}"]
		if !ok || metric.Count == nil || *metric.Count < 0 {
			return nil, errors.New("missing or invalid per-account mutation evidence")
		}
		result[a.ID] = *metric.Count
	}
	return result, nil
}
