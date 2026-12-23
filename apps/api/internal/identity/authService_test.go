package identity

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/models"
	"focuscalendar/internal/platform"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestSessionProjection(t *testing.T) {
	p := Principal{
		User:      User{ID: "owner", Email: "a@example.org"},
		SessionID: "secret-session", Token: "access-cookie", CSRFHash: "secret-hash",
	}
	body, err := json.Marshal(CurrentSession(p))
	if err != nil {
		t.Fatal(err)
	}
	want := `{"user":{"id":"owner","email":"a@example.org"},"csrfToken":"` + tokenHash("csrf:"+p.Token) + `"}`
	if string(body) != want {
		t.Fatalf("unexpected public session: %s", body)
	}
}

func TestBrowserHookRollsBackAccountAndSession(t *testing.T) {
	pool := identityTestPool(t)
	ctx := t.Context()
	failure := errors.New("browser association failure")
	browser := uuid.NewString()
	auth := Auth{Pool: pool, Now: time.Now, Hooks: Hooks{
		BrowserLogin: func(ctx context.Context, tx pgx.Tx, session, user, device string, _ time.Time) error {
			var found bool
			if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND browser_id=$3)", session, user, device).Scan(&found); err != nil {
				return err
			}
			if !found || device != browser {
				t.Fatal("hook ran outside the session transaction")
			}
			return failure
		},
	}}
	_, err := auth.Register(ctx, Credentials{
		Email: "rollback@example.org", Password: "long test password", BrowserID: browser,
	}, "local")
	if !errors.Is(err, failure) {
		t.Fatalf("hook failure lost: %v", err)
	}
	var users, sessions int
	if err := pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM auth_sessions)").Scan(&users, &sessions); err != nil {
		t.Fatal(err)
	}
	if users != 0 || sessions != 0 {
		t.Fatal("failed browser association left a partial account")
	}
}

// Prove a new product can read and write with no TodoCal settings or history.
func TestSharedIdentityAndAccountTransactions(t *testing.T) {
	pool := identityTestPool(t)
	ctx := t.Context()
	auth := Auth{Pool: pool, Now: time.Now}
	login, err := auth.Register(ctx, Credentials{Email: "app@example.org", Password: "long test password"}, "local")
	if err != nil {
		t.Fatal(err)
	}
	p, err := auth.Authenticate(ctx, login.Token)
	if err != nil {
		t.Fatal(err)
	}
	read := func(tx pgx.Tx, _ time.Time) (any, error) {
		var count int
		err := tx.QueryRow(ctx, "SELECT count(*) FROM settings WHERE user_id=$1", p.ID).Scan(&count)
		return count, err
	}
	if count, err := platform.View(ctx, pool, time.Now, p, read); err != nil || count != 0 {
		t.Fatalf("unexpected settings or failed account read: %v, %v", count, err)
	}

	calls := 0
	command := func(p Principal, hash string) error {
		return database.WithAccount(ctx, pool, p.ID, func(tx pgx.Tx) error {
			body, outcome, err := platform.Apply(ctx, tx, p, "shared-command-key", hash, time.Now(), func(pgx.Tx, time.Time) (any, models.Outcome, error) {
				calls++
				return true, models.Created, nil
			})
			if err == nil && (string(body) != "true" || outcome != models.Created) {
				t.Fatal("command receipt changed")
			}
			return err
		})
	}
	for range 2 {
		if err := command(p, "original"); err != nil {
			t.Fatal(err)
		}
	}
	expectFault := func(err error, code string) {
		t.Helper()
		var fault *Fault
		if !errors.As(err, &fault) || fault.Code != code {
			t.Fatalf("expected %s, got %v", code, err)
		}
	}
	expectFault(command(p, "different"), "idempotency_conflict")
	missing := p
	missing.SessionID = uuid.NewString()
	expectFault(command(missing, "original"), "unauthenticated")
	if err := auth.Logout(ctx, p); err != nil {
		t.Fatal(err)
	}
	expectFault(command(p, "original"), "unauthenticated")
	_, err = platform.View(ctx, pool, time.Now, p, read)
	expectFault(err, "unauthenticated")
	if calls != 1 {
		t.Fatalf("operation ran %d times", calls)
	}
}
