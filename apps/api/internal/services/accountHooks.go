package services

import (
	"context"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/identity"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type User = models.User

// NewAuth wires TodoCal's settings and notification policies into the identity
// service shared by all apps on this origin.
func NewAuth(pool *pgxpool.Pool, clock func() time.Time) *identity.Auth {
	return &identity.Auth{
		Pool: pool,
		Now:  clock,
		Hooks: identity.Hooks{
			PrepareAccount: func(ctx context.Context, timezone string) (identity.AccountSetup, error) {
				if timezone == "" {
					timezone = "UTC"
				}
				zone, err := validatedTimezone(ctx, pool, timezone)
				if err != nil {
					return nil, err
				}
				return func(tx pgx.Tx, userID string) error {
					_, err := repository.InsertDefaultSettings(ctx, tx, userID, zone)
					return err
				}, nil
			},
			BrowserLogin: bindBrowserConsent,
			AfterLogout:  database.PublishScheduleWake,
		},
	}
}

func bindBrowserConsent(ctx context.Context, tx pgx.Tx, sessionID, userID, browserID string, now time.Time) error {
	// Switching accounts revokes consent only on this browser. Reauthentication
	// can rebind active consent, but must never undo explicit revocation.
	if err := repository.RevokeOtherBrowserAccounts(ctx, tx, browserID, userID, now); err != nil {
		return err
	}
	return repository.RebindBrowserSubscriptions(ctx, tx, sessionID, userID, browserID)
}

// SessionWithSettings keeps the existing /auth/me response shape.
func SessionWithSettings(ctx context.Context, pool *pgxpool.Pool, p Principal) (any, error) {
	var out struct {
		identity.Session
		Settings Settings `json:"settings"`
	}
	out.Session = identity.CurrentSession(p)
	err := repository.ReadSettings(ctx, pool, p.ID, &out.Settings)
	return out, err
}
