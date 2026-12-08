package controllers

import (
	"bytes"
	"context"
	"encoding/json"
	"focuscalendar/internal/diagnostics"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

type brokenResponse struct{ *httptest.ResponseRecorder }

func (w brokenResponse) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestCanceledResponseWriteKeepsWrittenStatus(t *testing.T) {
	var log bytes.Buffer
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := New(nil, "", false)
	handler := diagnostics.HTTP(s.observe(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(202)
		cancel()
		_, _ = w.Write([]byte("response lost after commit"))
	})), slog.New(slog.NewJSONHandler(&log, nil)))
	handler.ServeHTTP(brokenResponse{httptest.NewRecorder()}, httptest.NewRequestWithContext(ctx, "GET", "/", nil))
	var got map[string]any
	if err := json.Unmarshal(log.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got["outcome"] != "canceled" || got["status_code"] != float64(202) || got["response_complete"] != false || got["write_failed"] != true || got["level"] == "ERROR" {
		t.Fatal(got)
	}
}

func TestInternalFailureAfterFlushDoesNotAppendJSON(t *testing.T) {
	s := New(nil, "", false)
	recorder := httptest.NewRecorder()
	handler := s.observe(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := http.NewResponseController(w).Flush(); err != nil {
			t.Fatal(err)
		}
		internal(w, io.ErrUnexpectedEOF)
	}))
	var aborted any
	func() {
		defer func() { aborted = recover() }()
		handler.ServeHTTP(recorder, httptest.NewRequestWithContext(t.Context(), "GET", "/", nil))
	}()
	if aborted != http.ErrAbortHandler || recorder.Body.Len() != 0 {
		t.Fatalf("appended error after flush: %v %s", aborted, recorder.Body.String())
	}
}
