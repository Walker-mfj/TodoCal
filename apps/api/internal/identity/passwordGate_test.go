package identity

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"focuscalendar/internal/database"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestPasswordWorkBounded(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		g := newPasswordGate(1, 1, time.Second)
		hold := make(chan struct{})
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go func() { _ = g.run(ctx, func() error { <-hold; return nil }) }()
		synctest.Wait()
		cancel()
		queued, stop := context.WithCancel(t.Context())
		defer stop()
		result := make(chan error, 1)
		forbidden := func() error { t.Error("unexpected hash"); return nil }
		go func() { result <- g.run(queued, forbidden) }()
		synctest.Wait()
		if len(g.waiting) != 1 || len(g.running) != 1 {
			t.Fatal("canceled active work released its slot")
		}
		var f *Fault
		if !errors.As(g.run(t.Context(), forbidden), &f) || f.Code != "auth_busy" {
			t.Fatal("queue overflow")
		}
		stop()
		if !errors.Is(<-result, context.Canceled) {
			t.Fatal("waiting cancellation")
		}
		if !errors.As(g.run(t.Context(), forbidden), &f) || f.Code != "auth_busy" {
			t.Fatal("wait deadline")
		}
		close(hold)
		synctest.Wait()
		if len(g.waiting)+len(g.running) != 0 {
			t.Fatal("leaked slot")
		}
	})
}

func identityTestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("IDENTITY_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("integration database required")
	}
	ctx := t.Context()
	p, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(p.Close)
	if !strings.HasSuffix(p.Config().ConnConfig.Database, "_test") {
		t.Fatal("test database required")
	}
	if err = database.Migrate(ctx, p); err != nil {
		t.Fatal(err)
	}
	if _, err = p.Exec(ctx, "TRUNCATE users, auth_attempts CASCADE"); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestAuthGateAllPaths(t *testing.T) {
	ctx := t.Context()
	auth := Auth{Pool: identityTestPool(t), Now: time.Now}
	in := Credentials{Email: "gate@example.org", Password: "strong password"}
	session, err := auth.Register(ctx, in, "local")
	if err != nil {
		t.Fatal(err)
	}
	principal, err := auth.Authenticate(ctx, session.Token)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []chan struct{}{passwordWork.running, passwordWork.waiting} {
		for len(c) < cap(c) {
			c <- struct{}{}
		}
		defer func() {
			for len(c) > 0 {
				<-c
			}
		}()
	}
	busy := func(err error) {
		t.Helper()
		var f *Fault
		if !errors.As(err, &f) || f.Code != "auth_busy" {
			t.Fatal(err)
		}
	}
	_, err = auth.Login(ctx, in, "local")
	busy(err)
	busy(auth.Password(ctx, principal, PasswordInput{OldPassword: in.Password, NewPassword: "new strong password"}, "local"))
	in.Email = "missing@example.org"
	_, err = auth.Login(ctx, in, "local")
	busy(err)
	_, err = auth.Register(ctx, in, "local")
	busy(err)
}
