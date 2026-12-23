package services

import (
	"context"
	"time"

	"focuscalendar/internal/models"
	"focuscalendar/internal/platform"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Operation func(context.Context, pgx.Tx, Principal, string, time.Time, CommandInput, Parameters) (any, models.Outcome, error)
type Query func(context.Context, pgx.Tx, Principal, string, time.Time, CommandInput, Parameters) (any, error)

// Execute keeps settlement, session revalidation, the mutation and its receipt in one account transaction.
func Execute(ctx context.Context, pool *pgxpool.Pool, clock func() time.Time, p Principal, key, hash string, input CommandInput, params Parameters, op Operation) ([]byte, models.Outcome, error) {
	var body []byte
	var status models.Outcome
	err := WithTx(ctx, pool, p.ID, clock, func(tx pgx.Tx, zone string, now time.Time) error {
		var err error
		body, status, err = platform.Apply(ctx, tx, p, key, hash, now, func(tx pgx.Tx, stamp time.Time) (any, models.Outcome, error) {
			return op(ctx, tx, p, zone, stamp, input, params)
		})
		return err
	})
	return body, status, err
}
func View(ctx context.Context, pool *pgxpool.Pool, clock func() time.Time, p Principal, params Parameters, op Query) (any, error) {
	var out any
	err := WithTx(ctx, pool, p.ID, clock, func(tx pgx.Tx, zone string, now time.Time) error {
		var e error
		out, e = op(ctx, tx, p, zone, now, nil, params)
		return e
	})
	return out, err
}
