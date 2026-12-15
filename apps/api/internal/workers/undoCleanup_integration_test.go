package workers

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestLifecycleUndoCleanup(t *testing.T) {
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	now := time.Now().UTC().Truncate(time.Second)
	cutoff := now.Add(-24 * time.Hour)
	other, task, shared := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec("INSERT INTO users(id,email,password_hash) VALUES($1,'other@scheduler.test','test-only')", other)
	for _, owner := range []string{user, other} {
		exec("INSERT INTO tasks(user_id,id,title,created_at,updated_at) VALUES($1,$2,'move',$3,$3)", owner, task, now)
	}
	insert := func(owner, id string, expiry time.Time, consumed bool) {
		exec(`INSERT INTO schedule_undos(user_id,id,task_id,resulting_revision,created_at,expires_at,consumed_at)
 VALUES($1,$2,$3,1,$4::timestamptz-interval '10 seconds',$4,CASE WHEN $5 THEN $4::timestamptz-interval '1 second' END)`, owner, id, task, expiry, consumed)
	}
	insert(user, shared, cutoff.Add(-time.Microsecond), true)
	insert(other, shared, cutoff, false)
	insert(user, uuid.NewString(), cutoff, false)
	insert(user, uuid.NewString(), cutoff.Add(time.Microsecond), true)
	insert(user, uuid.NewString(), now.Add(5*time.Second), false)
	handler := LifecycleHandlers()["undo"]
	if handler == nil {
		t.Fatal("expired undos have no cleanup handler")
	}
	page := func(mode, cursor string, size int) BatchResult {
		t.Helper()
		var r BatchResult
		var opts pgx.TxOptions
		if mode == "dry_run" {
			opts.AccessMode = pgx.ReadOnly
		}
		err := pgx.BeginTxFunc(ctx, pool, opts, func(tx pgx.Tx) error {
			var err error
			r, err = handler(ctx, tx, now, BatchPolicy{Mode: mode, Cutoff: cutoff, BatchSize: size}, cursor)
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	lock, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = lock.Rollback(ctx) }()
	if _, err = lock.Exec(ctx, "SELECT 1 FROM schedule_undos WHERE user_id=$1 AND id=$2 FOR UPDATE", user, shared); err != nil {
		t.Fatal(err)
	}
	if r := page("dry_run", "", 10); r.Scanned != 3 || r.Eligible != 3 || r.Deleted != 0 {
		t.Fatal(r)
	}
	first := page("apply", "", 1)
	if first.Scanned != 1 || first.Blocked != 1 || first.Deleted != 0 || !first.More {
		t.Fatal(first)
	}
	second := page("apply", first.NextCursor, 1)
	if second.Deleted != 1 || !second.More {
		t.Fatal(second)
	}
	if r := page("apply", second.NextCursor, 10); r.Scanned != 1 || r.Deleted != 1 || r.More {
		t.Fatal(r)
	}
	if err = lock.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	var retained bool
	if err = pool.QueryRow(ctx, `SELECT count(*)=3 AND count(*) FILTER(WHERE user_id=$1 AND id=$2)=1
 AND count(*) FILTER(WHERE expires_at>$3)=2 FROM schedule_undos`, user, shared, cutoff).Scan(&retained); err != nil || !retained {
		t.Fatal(retained, err)
	}
	if r := page("apply", "", 10); r.Deleted != 1 || r.More {
		t.Fatal(r)
	}
}
