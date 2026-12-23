package services

import (
	"context"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"

	"focuscalendar/internal/repository"
	"github.com/google/uuid"
)

func TestCompactCalendarRetainsSnapshotsAndCounts(t *testing.T) {
	tx, user, now := rangeFixture(t, 84)
	ctx := context.Background()
	q := url.Values{"from": {"2030-03-19"}, "to": {"2030-03-24"}}
	read := func() map[string]any {
		t.Helper()
		out, err := CalendarCommand(ctx, tx, Principal{User: User{ID: user}}, "UTC", now, nil, Parameters{Query: q})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)
	}
	full := read()
	q.Set("compact", "true")
	compact := read()
	days := full["days"].([]Day)
	if !days[0].Finalized || !days[2].Finalized || days[1].Planned == 0 || days[1].Finalized {
		t.Fatal("expected history, live and reopened dates")
	}
	for i := range days {
		if !days[i].Finalized {
			days[i].Entries = []Entry{}
		}
	}
	if !reflect.DeepEqual(full, compact) {
		t.Fatal("compact calendar changed more than live entries")
	}
}

func TestBacklogIDFilter(t *testing.T) {
	tx, user, now := rangeFixture(t, 1)
	ctx := context.Background()
	id := uuid.NewString()
	_, err := tx.Exec(ctx, "INSERT INTO tasks(user_id,id,title,created_at,updated_at) VALUES ($1,$2,'wanted',now(),now()),($1,gen_random_uuid(),'other',now(),now())", user, id)
	if err != nil {
		t.Fatal(err)
	}
	q := url.Values{"view": {"unscheduled"}, "status": {"incomplete"}, "ids": {strings.Join([]string{id, rangeTaskID(0), uuid.NewString(), id}, ",")}}
	read := func() (any, error) {
		return ListTasksCommand(ctx, tx, Principal{User: User{ID: user}}, "UTC", now, nil, Parameters{Query: q})
	}
	out, err := read()
	if err != nil {
		t.Fatal(err)
	}
	items := out.(map[string]any)["items"].([]Task)
	if len(items) != 1 || items[0].ID != id {
		t.Fatal(items)
	}
	for _, bad := range []string{"", "invalid", strings.Repeat(id+",", 100) + id} {
		q.Set("ids", bad)
		if _, err := read(); err == nil {
			t.Fatal("invalid ID filter accepted")
		}
	}
}

func TestNextDueSkipsUndeliverablePrefix(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO notification_preferences(user_id,task_start,deadline,lead_minutes) VALUES($1,false,true,0)", user)
	exec("INSERT INTO auth_sessions(id,user_id,token_hash,csrf_hash,expires_at) VALUES($1,$1,$1::uuid::text,'test',$2)", user, now.Add(time.Hour))
	exec("INSERT INTO push_subscriptions(id,user_id,session_id,endpoint,p256dh,auth,created_at) VALUES($1,$1,$1,'https://example.test/'||$1::uuid::text,'key','auth',$2)", user, now.Add(65*time.Minute))
	exec("INSERT INTO tasks(user_id,id,title,deadline,created_at,updated_at) SELECT $1,gen_random_uuid(),'test',$2::timestamptz+n*interval '1 minute',now(),now() FROM generate_series(1,70) n", user, now)
	for _, enforce := range []bool{true, false} {
		due, err := repository.NextNotificationDue(ctx, tx, now, enforce)
		if err != nil || due == nil || !due.Equal(now.Add(65*time.Minute)) {
			t.Fatalf("due=%v err=%v", due, err)
		}
	}
}
