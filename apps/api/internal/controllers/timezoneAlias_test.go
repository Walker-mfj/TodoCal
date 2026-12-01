package controllers

import (
	"context"
	"github.com/google/uuid"
	"testing"
)

func TestSettingsCanonicalTimezone(t *testing.T) {
	s, _ := testServer(t)
	c, csrf := register(t, s, "timezone-alias@example.com")
	result := object(t, command(s, "PATCH", "/api/v1/settings", map[string]any{"timezone": "Asia/Saigon", "expectedRevision": 1}, c, csrf, uuid.NewString()), 200)
	if result["timezone"] != "Asia/Ho_Chi_Minh" {
		t.Fatal(result)
	}
	for _, path := range []string{"/api/v1/settings", "/api/v1/tasks", "/api/v1/groups", "/api/v1/focus"} {
		response := req(s, "GET", path, nil, c, "")
		if response.Code != 200 {
			t.Fatalf("%s: %d %s", path, response.Code, response.Body.String())
		}
	}
}

func TestRegistrationCanonicalTimezone(t *testing.T) {
	s, pool := testServer(t)
	for _, tc := range []struct {
		email, zone, want string
		status            int
	}{
		{"alias-register@example.com", "Asia/Saigon", "Asia/Ho_Chi_Minh", 201},
		{"default-register@example.com", "", "UTC", 201},
		{"local-register@example.com", "Local", "", 422},
	} {
		w := req(s, "POST", "/api/v1/auth/register", map[string]string{"email": tc.email, "password": "correct horse battery", "timezone": tc.zone}, nil, "")
		if w.Code != tc.status {
			t.Fatalf("%s: %d %s", tc.zone, w.Code, w.Body.String())
		}
		if tc.want != "" {
			var zone string
			if err := pool.QueryRow(context.Background(), `SELECT s.timezone FROM settings s JOIN users u ON u.id=s.user_id WHERE u.email=$1`, tc.email).Scan(&zone); err != nil || zone != tc.want {
				t.Fatalf("got %s: %v", zone, err)
			}
		} else {
			var exists bool
			if err := pool.QueryRow(context.Background(), `SELECT EXISTS(SELECT 1 FROM users WHERE email=$1)`, tc.email).Scan(&exists); err != nil || exists {
				t.Fatalf("invalid registration persisted: %v %v", exists, err)
			}
		}
	}
}

func TestAppearanceUpdatePreservesCountryTimezone(t *testing.T) {
	s, pool := testServer(t)
	c, csrf := register(t, s, "country-zone@example.com")
	if _, err := pool.Exec(context.Background(), `UPDATE settings SET timezone='Asia/Kuala_Lumpur'`); err != nil {
		t.Fatal(err)
	}
	result := object(t, command(s, "PATCH", "/api/v1/settings", map[string]any{"appearance": "dark", "expectedRevision": 1}, c, csrf, uuid.NewString()), 200)
	if result["timezone"] != "Asia/Kuala_Lumpur" {
		t.Fatal(result)
	}
}
