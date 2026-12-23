package workers

import (
	"testing"
	"time"

	"focuscalendar/internal/identity"
	"focuscalendar/internal/services"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func sessionPage(t *testing.T, pool *pgxpool.Pool, now time.Time, mode, cursor string, size int) BatchResult {
	t.Helper()
	handler := LifecycleHandlers()["sessions"]
	if handler == nil {
		t.Fatal("expired session families have no cleanup handler")
	}
	var opts pgx.TxOptions
	if mode == "dry_run" {
		opts.AccessMode = pgx.ReadOnly
	}
	var result BatchResult
	err := pgx.BeginTxFunc(t.Context(), pool, opts, func(tx pgx.Tx) error {
		var err error
		result, err = handler(t.Context(), tx, now, BatchPolicy{Mode: mode, Cutoff: now.Add(-720 * time.Hour), BatchSize: size}, cursor)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return result
}

const addSessionPush = `INSERT INTO push_subscriptions(id,user_id,session_id,endpoint,p256dh,auth,created_at,revoked_at)
 VALUES($1,$2,$3,$4,'p','a',now(),$5)`

func TestLifecycleSessionCleanup(t *testing.T) {
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	now := time.Now().UTC().Truncate(time.Second)
	cutoff := now.Add(-720 * time.Hour)
	old := cutoff.Add(-time.Hour)
	insert := func(access time.Time, refresh, revoked any) string {
		id := uuid.NewString()
		exec(`INSERT INTO auth_sessions(id,user_id,token_hash,csrf_hash,expires_at,refresh_expires_at,revoked_at)
 VALUES($1,$2,$3,'csrf',$4,$5,$6)`, id, user, uuid.NewString(), access, refresh, revoked)
		if refresh != nil {
			exec("INSERT INTO auth_refresh_tokens(token_hash,session_id) VALUES($1,$2)", uuid.NewString(), id)
		}
		return id
	}
	active := insert(old, now.Add(time.Hour), nil)
	insert(now, old, nil)
	insert(old, nil, cutoff.Add(time.Microsecond))
	insert(cutoff, nil, nil)
	insert(now, now, cutoff)
	for _, revoked := range []any{nil, old} {
		id := insert(old, nil, nil)
		sub := uuid.NewString()
		exec(addSessionPush, sub, user, id, uuid.NewString(), revoked)
		exec(`INSERT INTO notification_outbox(id,subscription_id,event_key,due_at,kind,next_attempt_at)
 VALUES($1,$2,'event',now(),'task_start',now())`, uuid.NewString(), sub)
	}
	if r := sessionPage(t, pool, now, "dry_run", "", 10); r.Scanned != 4 || r.Eligible != 2 || r.Deleted != 0 || r.Blocked != 2 || r.Reasons["push_dependency"] != 2 {
		t.Fatal(r)
	}
	first := sessionPage(t, pool, now, "apply", "", 2)
	if !first.More || first.Blocked != 2 || first.Reasons["push_dependency"] != 2 || first.Deleted != 0 {
		t.Fatal(first)
	}
	if r := sessionPage(t, pool, now, "apply", first.NextCursor, 10); r.Deleted != 2 || r.ByTable["auth_refresh_tokens"] != 1 || r.Scanned != 2 || r.More {
		t.Fatal(r)
	}
	var intact bool
	err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM auth_sessions)=5
 AND (SELECT count(*) FROM push_subscriptions)=2 AND (SELECT count(*) FROM notification_outbox)=2
 AND count(*)=2 AND count(*) FILTER(WHERE session_id=$1)=1 FROM auth_refresh_tokens`, active).Scan(&intact)
	if err != nil || !intact {
		t.Fatal(intact, err)
	}

	// A pending FK check holds KEY SHARE. Cleanup must skip it and see the dependency after commit.
	pending := insert(old, nil, nil)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err = tx.Exec(ctx, addSessionPush, uuid.NewString(), user, pending, uuid.NewString(), nil); err != nil {
		t.Fatal(err)
	}
	if r := sessionPage(t, pool, now, "apply", "", 10); r.Blocked != 3 || r.Deleted != 0 || r.Reasons["push_dependency"] != 2 {
		t.Fatal(r)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if r := sessionPage(t, pool, now, "apply", "", 10); r.Blocked != 3 || r.Reasons["push_dependency"] != 3 {
		t.Fatal(r)
	}
}

func TestLifecycleSessionRefreshAndLogin(t *testing.T) {
	pool, exec, _ := progressDB(t)
	ctx := t.Context()
	now := time.Now().UTC().Truncate(time.Second)
	auth := services.NewAuth(pool, func() time.Time { return now })
	in := identity.Credentials{Email: "login@example.org", Password: "fixture-password", BrowserID: uuid.NewString()}
	login, err := auth.Register(ctx, in, "local")
	if err != nil {
		t.Fatal(err)
	}
	p, err := auth.Authenticate(ctx, login.Token)
	if err != nil {
		t.Fatal(err)
	}
	exec(addSessionPush, uuid.NewString(), p.ID, p.SessionID, uuid.NewString(), nil)
	if err = auth.Logout(ctx, p); err != nil {
		t.Fatal(err)
	}
	now = now.Add(720 * time.Hour)
	if r := sessionPage(t, pool, now, "apply", "", 10); r.Blocked != 1 {
		t.Fatal(r)
	}
	login, err = auth.Login(ctx, in, "local")
	if err != nil {
		t.Fatal(err)
	}
	var original bool
	if err = pool.QueryRow(ctx, "SELECT session_id=$1 FROM push_subscriptions", p.SessionID).Scan(&original); err != nil || !original {
		t.Fatal(original, err)
	}
	now = now.Add(2 * time.Hour)
	type rotation struct {
		result identity.SessionResult
		err    error
	}
	results := make(chan rotation, 2)
	for range 2 {
		go func() { r, e := auth.Refresh(ctx, login.Refresh); results <- rotation{r, e} }()
	}
	page := sessionPage(t, pool, now, "apply", "", 10)
	a, b := <-results, <-results
	if page.Scanned != 1 || a.err != nil || b.err != nil || a.result.Refresh != b.result.Refresh || a.result.Refresh == login.Refresh {
		t.Fatal(page, a.err, b.err)
	}
	now = now.Add(29 * time.Second)
	retry, err := auth.Refresh(ctx, login.Refresh)
	if err != nil || retry.Token != a.result.Token {
		t.Fatal("retry failed", err)
	}
	now = now.Add(2 * time.Second)
	if _, err = auth.Refresh(ctx, login.Refresh); err == nil {
		t.Fatal("reuse allowed")
	}
	if _, err = auth.Refresh(ctx, retry.Refresh); err == nil {
		t.Fatal("family still active after reuse")
	}
	now = now.Add(720 * time.Hour)
	if r := sessionPage(t, pool, now, "apply", "", 10); r.Blocked != 1 || r.Deleted != 1 {
		t.Fatal(r)
	}
}
