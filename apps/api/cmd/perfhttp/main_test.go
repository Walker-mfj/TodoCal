package main

import (
	"bytes"
	"context"
	"encoding/json"
	"focuscalendar/internal/controllers"
	"focuscalendar/internal/models"
	"focuscalendar/internal/perftest"
	"focuscalendar/internal/services"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestManifestRejectsForeignTargetAndOwnership(t *testing.T) {
	m := manifest{Version: 1, Origin: origin, Accounts: []account{{ID: "a", Email: "a@performance.invalid"}, {ID: "b", Email: "b@performance.invalid"}}, Fixture: perftest.Manifest{Accounts: []perftest.Account{{ID: "a"}, {ID: "b"}}}}
	path := filepath.Join(t.TempDir(), "manifest.json")
	write := func() {
		b, _ := json.Marshal(m)
		if err := os.WriteFile(path, b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write()
	if _, err := readManifest(path); err != nil {
		t.Fatal(err)
	}
	m.Origin = "https://example.com"
	write()
	if _, err := readManifest(path); err == nil {
		t.Fatal("accepted arbitrary target")
	}
	m.Origin = origin
	m.Accounts[0].Email = "real@example.com"
	write()
	if _, err := readManifest(path); err == nil {
		t.Fatal("accepted foreign ownership")
	}
}

// Explicit opt-in only; runner owns the dedicated DB and must serialize this test.
func TestDisposableHTTPAuthentication(t *testing.T) {
	if os.Getenv("PERF_HTTP_TEST") != "1" {
		t.Skip("set PERF_HTTP_TEST=1 with an empty isolated performance DB")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	pool, err := perftest.Open(ctx, os.Getenv("PERF_ENV"), os.Getenv("PERF_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	m, err := seed(ctx, pool, 2, 100)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := clean(ctx, pool, m); err != nil {
			t.Error(err)
		}
	}()
	app := controllers.New(pool, origin, false).Handler()
	body, _ := json.Marshal(map[string]string{"email": m.Accounts[0].Email, "password": password})
	request := httptest.NewRequestWithContext(t.Context(), "POST", origin+"/api/v1/auth/login", bytes.NewReader(body))
	request.Header.Set("Origin", origin)
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	app.ServeHTTP(response, request)
	if response.Code != 200 {
		t.Fatalf("real credential provisioning rejected: status %d", response.Code)
	}
	var session struct {
		CSRF string `json:"csrfToken"`
	}
	if err = json.Unmarshal(response.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}
	if session.CSRF == "" {
		t.Fatal("missing real CSRF token")
	}
	request = httptest.NewRequestWithContext(t.Context(), "GET", origin+"/api/v1/tasks/"+m.Accounts[1].TaskID, nil)
	for _, c := range response.Result().Cookies() {
		request.AddCookie(c)
	}
	response = httptest.NewRecorder()
	app.ServeHTTP(response, request)
	if response.Code != 404 {
		t.Fatalf("foreign task visible: %d", response.Code)
	}
	expected := map[string]int64{}
	for _, a := range m.Accounts {
		expected[a.ID] = 0
	}
	if err = validate(ctx, pool, m, expected); err != nil {
		t.Fatal(err)
	}

	// Each deletion is rolled back so all cases start from the exact same fixture.
	for _, table := range []string{"tasks", "task_events", "daily_snapshots", "daily_plan_entries"} {
		t.Run("lost_original_"+table, func(t *testing.T) {
			tx, e := pool.Begin(ctx)
			if e != nil {
				t.Fatal(e)
			}
			defer func() { _ = tx.Rollback(ctx) }()
			// Remove dependents first to exercise whole-row loss rather than FK errors.
			if table == "tasks" {
				for _, dep := range []string{"daily_plan_entries", "task_events"} {
					if _, e = tx.Exec(ctx, "DELETE FROM "+dep); e != nil {
						t.Fatal(e)
					}
				}
			}
			if table == "daily_snapshots" {
				if _, e = tx.Exec(ctx, "DELETE FROM daily_plan_entries"); e != nil {
					t.Fatal(e)
				}
			}
			command, e := tx.Exec(ctx, "DELETE FROM "+table)
			if e != nil {
				t.Fatal(e)
			}
			if command.RowsAffected() == 0 {
				t.Fatal("regression fixture has no rows to delete")
			}
			if e = validate(ctx, tx, m, expected); e == nil {
				t.Fatal("accepted loss of all original rows")
			}
		})
	}
	t.Run("lost_entire_successful_workload", func(t *testing.T) {
		tx, e := pool.Begin(ctx)
		if e != nil {
			t.Fatal(e)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		a := m.Accounts[0]
		task, e := services.CreateTask(ctx, tx, a.ID, "UTC", time.Now(), models.TaskInput{Title: "k6:" + a.ID + ":1:0"})
		if e != nil {
			t.Fatal(e)
		}
		_, e = services.CompleteTask(ctx, tx, a.ID, "UTC", time.Now(), task, true, false)
		if e != nil {
			t.Fatal(e)
		}
		counts := map[string]int64{}
		for id, n := range expected {
			counts[id] = n
		}
		counts[a.ID] = 1
		if e = validate(ctx, tx, m, counts); e != nil {
			t.Fatal(e)
		}
		if _, e = tx.Exec(ctx, "DELETE FROM task_events WHERE user_id=$1 AND task_id=$2", a.ID, task.ID); e != nil {
			t.Fatal(e)
		}
		if _, e = tx.Exec(ctx, "DELETE FROM tasks WHERE user_id=$1 AND id=$2", a.ID, task.ID); e != nil {
			t.Fatal(e)
		}
		if e = validate(ctx, tx, m, counts); e == nil {
			t.Fatal("accepted zero persisted tasks after a successful mutation")
		}
	})
	// Corrupt a synthetic task into an incomplete workload task: SQL verification
	// must fail independently of HTTP status/check metrics.
	if _, err = pool.Exec(ctx, "UPDATE tasks SET title=$1 WHERE user_id=$2 AND id=$3", "k6:"+m.Accounts[0].ID+":bad", m.Accounts[0].ID, m.Accounts[0].TaskID); err != nil {
		t.Fatal(err)
	}
	if err = validate(ctx, pool, m, expected); err == nil {
		t.Fatal("verification accepted an unfinished workload task")
	}
}
