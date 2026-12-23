// Package platform provides serialized account reads and replay-safe commands.
package platform

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Operation func(pgx.Tx, time.Time) (any, models.Outcome, error)

func validateSession(ctx context.Context, tx pgx.Tx, p models.Principal, now time.Time) error {
	var valid bool
	err := repository.ValidateOwnedSession(ctx, tx, p.SessionID, now, p.ID, &valid)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if !valid {
		return &models.Fault{Code: "unauthenticated", Message: "Please sign in"}
	}
	return nil
}

// View serializes a snapshot, including any first-use provisioning, with the
// account's commands. Validate access after waiting for the lock.
func View(ctx context.Context, pool *pgxpool.Pool, clock func() time.Time, p models.Principal, op func(pgx.Tx, time.Time) (any, error)) (any, error) {
	var out any
	err := database.WithAccount(ctx, pool, p.ID, func(tx pgx.Tx) error {
		now := clock().UTC()
		if err := validateSession(ctx, tx, p, now); err != nil {
			return err
		}
		var err error
		out, err = op(tx, now)
		return err
	})
	return out, err
}

// Apply must run under the caller's account lock. TodoCal needs this entry
// point to settle history in the same transaction as the command and receipt.
func Apply(ctx context.Context, tx pgx.Tx, p models.Principal, key, hash string, now time.Time, op Operation) ([]byte, models.Outcome, error) {
	if err := validateSession(ctx, tx, p, now); err != nil {
		return nil, 0, err
	}
	previous, status, body, err := repository.ReadReceipt(ctx, tx, p.ID, key)
	if err == nil {
		if previous != hash {
			return nil, 0, conflict()
		}
		return body, status, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, 0, err
	}
	out, status, err := op(tx, now)
	if err != nil {
		return nil, 0, err
	}
	body, err = json.Marshal(out)
	if err != nil {
		return nil, 0, err
	}
	_, err = repository.InsertReceipt(ctx, tx, p.ID, key, hash, status, body, now)
	// Applications with different account locks may race on a reused key.
	// The unique constraint aborts the losing transaction, including its write.
	var duplicate *pgconn.PgError
	if errors.As(err, &duplicate) && duplicate.Code == "23505" {
		return nil, 0, conflict()
	}
	return body, status, err
}

func conflict() error {
	return &models.Fault{Code: "idempotency_conflict", Message: "This request key was already used for different input"}
}
