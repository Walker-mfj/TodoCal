package controllers

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCommandQueryParameters(t *testing.T) {
	for _, tc := range []struct{ query, want string }{
		{"", ""},
		{"?search=", ""},
		{"?search=&search=second", ""},
		{"?search=first+value&search=second", "first value"},
	} {
		t.Run(tc.query, func(t *testing.T) {
			request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/tasks"+tc.query, nil)
			if got := parameters(request).Query.Get("search"); got != tc.want {
				t.Errorf("search = %q, want %q", got, tc.want)
			}
		})
	}
}
