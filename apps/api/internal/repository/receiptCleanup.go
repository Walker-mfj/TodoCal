package repository

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type receiptCursor struct {
	Created *time.Time
	User    *string
	Digest  []byte
}

// MeasureReceipts treats the cutoff as a sizing estimate only. An opaque
// legacy key can still be retried at any age. Keep keys and bodies in SQL.
func MeasureReceipts(ctx context.Context, tx pgx.Tx, now time.Time, p BatchPolicy, cursor string) (BatchResult, error) {
	var result BatchResult
	if p.Mode != "dry_run" {
		return result, errors.New("receipts require dry_run")
	}
	var last receiptCursor
	if cursor != "" {
		if err := json.Unmarshal([]byte(cursor), &last); err != nil {
			return result, err
		}
	}
	rows, err := tx.Query(ctx, `SELECT created_at,user_id::text,sha256(convert_to(idempotency_key,'UTF8')) AS digest,octet_length(response_body)
 FROM mutation_receipts WHERE created_at<=$1
 AND ($2::timestamptz IS NULL OR (created_at,user_id,sha256(convert_to(idempotency_key,'UTF8')))>($2,$3::uuid,$4::bytea))
 ORDER BY created_at,user_id,digest LIMIT $5`, p.Cutoff, last.Created, last.User, last.Digest, p.BatchSize+1)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	result.Reasons = map[string]int64{}
	for rows.Next() {
		if result.Scanned == int64(p.BatchSize) {
			result.More = true
			data, err := json.Marshal(last)
			result.NextCursor = string(data)
			return result, err
		}
		var size int64
		if err = rows.Scan(&last.Created, &last.User, &last.Digest, &size); err != nil {
			return result, err
		}
		result.Scanned++
		result.Blocked++
		result.Reasons["retry_contract"]++
		result.ResponseBytes += size
		result.OldestAgeSeconds = max(result.OldestAgeSeconds, int64(now.Sub(*last.Created)/time.Second))
	}
	return result, rows.Err()
}
