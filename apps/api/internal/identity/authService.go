// Package identity owns credentials, browser sessions and refresh families.
package identity

import (
	"context"
	"errors"
	"net/mail"
	"strings"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type User = models.User
type Principal = models.Principal
type Fault = models.Fault
type Credentials struct{ Email, Password, Timezone, BrowserID string }
type PasswordInput struct{ OldPassword, NewPassword string }

// AccountSetup executes inside the registration transaction. Preparing it
// before password hashing allows a product to validate its input cheaply.
type AccountSetup func(tx pgx.Tx, userID string) error

// Hooks integrate optional product behavior without exposing credentials or
// session secrets. A failed setup or browser association rolls back sign-in.
type Hooks struct {
	PrepareAccount func(ctx context.Context, timezone string) (AccountSetup, error)
	BrowserLogin   func(ctx context.Context, tx pgx.Tx, sessionID, userID, browserID string, now time.Time) error
	AfterLogout    func(context.Context)
}

type Auth struct {
	Hooks Hooks
	Pool  *pgxpool.Pool
	Now   func() time.Time
}
type SessionResult struct {
	User                            User
	Token, CSRF, Refresh, BrowserID string
}

func normalizedEmail(v string) (string, bool) {
	v = strings.ToLower(strings.TrimSpace(v))
	a, e := mail.ParseAddress(v)
	return v, e == nil && a.Address == v && len(v) <= 254
}
func (s *Auth) Limited(ctx context.Context, email, ip string) (bool, error) {
	// Do not trust X-Forwarded-For from arbitrary clients.
	for _, key := range []string{"email:" + tokenHash(email), "ip:" + tokenHash(ip)} {
		limit := 10
		if strings.HasPrefix(key, "ip:") {
			limit = 60
		}
		var count int
		e := repository.IncrementAuthAttempts(ctx, s.Pool, key, s.Now(), &count)
		if e != nil {
			return true, e
		}
		if count > limit {
			return true, nil
		}
	}
	return false, nil
}
func (s *Auth) createSession(ctx context.Context, tx pgx.Tx, userID, browserID string) (string, string, string, error) {
	// Serialize successful logins for a browser, including different accounts.
	// This identity is not authentication; only a verified login reaches here.
	if browserID != "" {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", browserID); err != nil {
			return "", "", "", err
		}
	}
	token := randomToken(32)
	csrf := tokenHash("csrf:" + token)
	id := uuid.NewString()
	refresh := randomToken(32)
	_, e := repository.InsertSession(ctx, tx, id, userID, tokenHash(token), tokenHash(csrf), s.Now().Add(time.Hour))
	if e == nil {
		e = repository.SetSessionRefresh(ctx, tx, id, s.Now().Add(30*24*time.Hour), browserID)
	}
	if e == nil {
		e = repository.InsertRefreshToken(ctx, tx, tokenHash(refresh), id)
	}
	if e == nil && browserID != "" && s.Hooks.BrowserLogin != nil {
		e = s.Hooks.BrowserLogin(ctx, tx, id, userID, browserID, s.Now())
	}
	return token, csrf, refresh, e
}
func (s *Auth) Register(ctx context.Context, in Credentials, ip string) (SessionResult, error) {
	email, ok := normalizedEmail(in.Email)
	if !ok || !validPassword(in.Password) {
		return SessionResult{}, &Fault{Code: "validation", Message: "Enter a valid email and a password of 12–128 characters"}
	}
	if limited, e := s.Limited(ctx, email, ip); e != nil {
		return SessionResult{}, e
	} else if limited {
		return SessionResult{}, &Fault{Code: "rate_limit", Message: "Too many attempts. Please try again later."}
	}
	var setup AccountSetup
	if s.Hooks.PrepareAccount != nil {
		var err error
		setup, err = s.Hooks.PrepareAccount(ctx, in.Timezone)
		if err != nil {
			return SessionResult{}, err
		}
	}
	var hash string
	if err := passwordWork.run(ctx, func() error {
		hash = hashPassword(in.Password)
		return nil
	}); err != nil {
		return SessionResult{}, err
	}
	tx, cleanup, e := database.Begin(ctx, s.Pool)
	if e != nil {
		return SessionResult{}, e
	}
	defer cleanup()
	u := User{ID: uuid.NewString(), Email: email}
	_, e = repository.InsertAccount(ctx, tx, u.ID, u.Email, hash)
	if e != nil {
		var pe *pgconn.PgError
		if errors.As(e, &pe) && pe.Code == "23505" {
			diagnostics.RecordHandledConstraint(ctx)
			return SessionResult{}, &Fault{Code: "registration", Message: "Unable to create this account. Try signing in."}
		}
		return SessionResult{}, e
	}
	if setup != nil {
		if e = setup(tx, u.ID); e != nil {
			return SessionResult{}, e
		}
	}
	token, csrf, refresh, e := s.createSession(ctx, tx, u.ID, in.BrowserID)
	if e == nil {
		e = database.Commit(ctx, tx)
	}
	if e != nil {
		return SessionResult{}, e
	}
	return SessionResult{User: u, Token: token, CSRF: csrf, Refresh: refresh, BrowserID: in.BrowserID}, nil
}
func (s *Auth) Login(ctx context.Context, in Credentials, ip string) (SessionResult, error) {
	email, _ := normalizedEmail(in.Email)
	if limited, e := s.Limited(ctx, email, ip); e != nil {
		return SessionResult{}, e
	} else if limited {
		return SessionResult{}, &Fault{Code: "rate_limit", Message: "Too many attempts. Please try again later."}
	}
	var u User
	var hash string
	e := repository.ReadAccountCredentials(ctx, s.Pool, email, &u.ID, &u.Email, &hash)
	if e != nil && !errors.Is(e, pgx.ErrNoRows) {
		return SessionResult{}, e
	}
	missing := errors.Is(e, pgx.ErrNoRows)
	if err := passwordWork.run(ctx, func() error {
		if missing {
			hashPassword("timing-only-dummy-password")
		} else if validPassword(in.Password) && verifyPassword(hash, in.Password) {
			return nil
		}
		return &Fault{Code: "credentials", Message: "Email or password is incorrect"}
	}); err != nil {
		return SessionResult{}, err
	}
	tx, cleanup, e := database.Begin(ctx, s.Pool)
	if e != nil {
		return SessionResult{}, e
	}
	defer cleanup()
	// Recheck under the same row lock used by password changes.
	var currentHash string
	e = repository.LockPasswordHash(ctx, tx, u.ID, &currentHash)
	if e != nil {
		return SessionResult{}, e
	}
	if currentHash != hash {
		return SessionResult{}, &Fault{Code: "credentials", Message: "Email or password is incorrect"}
	}
	token, csrf, refresh, e := s.createSession(ctx, tx, u.ID, in.BrowserID)
	if e == nil {
		e = database.Commit(ctx, tx)
	}
	if e != nil {
		return SessionResult{}, e
	}
	return SessionResult{User: u, Token: token, CSRF: csrf, Refresh: refresh, BrowserID: in.BrowserID}, nil
}
func (s *Auth) Password(ctx context.Context, p Principal, in PasswordInput, ip string) error {
	if !validPassword(in.NewPassword) {
		return &Fault{Code: "validation", Message: "Use a password of 12–128 characters"}
	}
	if limited, e := s.Limited(ctx, p.Email, ip); e != nil {
		return e
	} else if limited {
		return &Fault{Code: "rate_limit", Message: "Too many attempts. Please try again later."}
	}
	var hash, replacement string
	if err := repository.ReadPasswordHash(ctx, s.Pool, p.ID, &hash); err != nil {
		return err
	}
	denied := &Fault{Code: "credentials", Message: "Current password is incorrect"}
	if err := passwordWork.run(ctx, func() error {
		if !verifyPassword(hash, in.OldPassword) {
			return denied
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		replacement = hashPassword(in.NewPassword)
		return nil
	}); err != nil {
		return err
	}
	tx, cleanup, e := database.Begin(ctx, s.Pool)
	if e != nil {
		return e
	}
	defer cleanup()
	var current string
	e = repository.LockPasswordHash(ctx, tx, p.ID, &current)
	if e != nil {
		return e
	}
	if current != hash {
		return denied
	}
	// A password change must still own a valid session after acquiring the lock.
	var valid bool
	e = repository.ValidateSession(ctx, tx, p.SessionID, s.Now(), &valid)
	if e != nil {
		return e
	}
	if !valid {
		return &Fault{Code: "unauthenticated", Message: "Please sign in"}
	}
	_, e = repository.UpdatePasswordHash(ctx, tx, replacement, p.ID)
	if e == nil {
		_, e = repository.RevokeOtherSessions(ctx, tx, s.Now(), p.ID, p.SessionID)
	}
	if e == nil {
		e = database.Commit(ctx, tx)
	}
	if e != nil {
		return e
	}
	return nil
}
func (s *Auth) Authenticate(ctx context.Context, token string) (Principal, error) {
	p := Principal{Token: token}
	e := repository.ReadSessionPrincipal(ctx, s.Pool, tokenHash(token), s.Now(), &p)
	if errors.Is(e, pgx.ErrNoRows) {
		e = &Fault{Code: "unauthenticated", Message: "Please sign in"}
	}
	return p, e
}

// Session exposes exactly the account and CSRF data a signed-in app needs.
type Session struct {
	User User   `json:"user"`
	CSRF string `json:"csrfToken"`
}

func CurrentSession(p Principal) Session {
	return Session{User: p.User, CSRF: tokenHash("csrf:" + p.Token)}
}

func (s *Auth) Logout(ctx context.Context, p Principal) error {
	_, e := repository.RevokeSession(ctx, s.Pool, s.Now(), p.SessionID, p.ID)
	if e == nil && s.Hooks.AfterLogout != nil {
		s.Hooks.AfterLogout(ctx)
	}
	return e
}
