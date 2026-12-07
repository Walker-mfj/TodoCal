package main

import (
	"bytes"
	"context"
	"encoding/json"
	"focuscalendar/internal/controllers"
	"focuscalendar/internal/perftest"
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
	m, err := seed(ctx, pool, 2, 3)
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
	request := httptest.NewRequest("POST", origin+"/api/v1/auth/login", bytes.NewReader(body))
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
	request = httptest.NewRequest("GET", origin+"/api/v1/tasks/"+m.Accounts[1].TaskID, nil)
	for _, c := range response.Result().Cookies() {
		request.AddCookie(c)
	}
	response = httptest.NewRecorder()
	app.ServeHTTP(response, request)
	if response.Code != 404 {
		t.Fatalf("foreign task visible: %d", response.Code)
	}
	if err = validate(ctx, pool, m); err != nil {
		t.Fatal(err)
	}
	// Corrupt a synthetic task into an incomplete workload task: SQL verification
	// must fail independently of HTTP status/check metrics.
	if _, err = pool.Exec(ctx, "UPDATE tasks SET title=$1 WHERE user_id=$2 AND id=$3", "k6:"+m.Accounts[0].ID+":bad", m.Accounts[0].ID, m.Accounts[0].TaskID); err != nil {
		t.Fatal(err)
	}
	if err = validate(ctx, pool, m); err == nil {
		t.Fatal("verification accepted an unfinished workload task")
	}
}
