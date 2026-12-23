package services_test

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/identity"
	"focuscalendar/internal/models"
	"focuscalendar/internal/services"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type delayedSender struct {
	started chan struct{}
	release chan struct{}
}

func (s *delayedSender) Send(ctx context.Context, _ models.PushInput, _ []byte) (int, error) {
	close(s.started)
	select {
	case <-s.release:
		return 201, nil
	case <-ctx.Done():
		return 0, ctx.Err()
	}
}

func TestSlowPushAllowsRefreshButSerializesLogout(t *testing.T) {
	url := os.Getenv("NOTIFICATIONS_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("NOTIFICATIONS_TEST_DATABASE_URL required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if !strings.HasSuffix(pool.Config().ConnConfig.Database, "_test") {
		t.Fatal("test database required")
	}
	if err = database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("TRUNCATE users,auth_attempts CASCADE")
	now := time.Date(2030, 5, 1, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	auth := services.NewAuth(pool, clock)
	login, err := auth.Register(ctx, identity.Credentials{Email: "slow@example.test", Password: "correct horse battery", Timezone: "UTC"}, "slow-push")
	if err != nil {
		t.Fatal(err)
	}
	p, err := auth.Authenticate(ctx, login.Token)
	if err != nil {
		t.Fatal(err)
	}
	exec("INSERT INTO notification_preferences(user_id,deadline,lead_minutes) VALUES ($1,true,0)", p.ID)
	exec("INSERT INTO push_subscriptions(id,user_id,session_id,endpoint,p256dh,auth,created_at) VALUES($1,$2,$3,'https://example.test/slow','key','auth',$4)", uuid.NewString(), p.ID, p.SessionID, now)
	exec("INSERT INTO tasks(user_id,id,title,deadline,created_at,updated_at) VALUES($1,gen_random_uuid(),'slow',$2,$2,$2)", p.ID, now)
	sender := &delayedSender{make(chan struct{}), make(chan struct{})}
	worker := services.NotificationWorker{Pool: pool, Now: clock, Sender: sender}
	sent := make(chan error, 1)
	go func() { _, err := worker.Run(ctx, 1); sent <- err }()
	defer cancel() // Release a blocked sender before closing the pool on failure.
	select {
	case <-sender.started:
	case err := <-sent:
		t.Fatalf("no send: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	start := time.Now()
	_, err = auth.Refresh(ctx, login.Refresh)
	t.Logf("refresh while provider is waiting: %s", time.Since(start))
	if err != nil {
		t.Fatal(err)
	}
	logout := make(chan error, 1)
	go func() { logout <- auth.Logout(ctx, p) }()
	select {
	case err := <-logout:
		t.Fatalf("logout crossed in-flight send: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	close(sender.release)
	if err := <-sent; err != nil {
		t.Fatal(err)
	}
	if err := <-logout; err != nil {
		t.Fatal(err)
	}
}
