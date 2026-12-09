package monitoring

import (
	"context"
	"github.com/getsentry/sentry-go"
	"strings"
	"testing"
)

func TestChunkTagsAreIndependentlyValidated(t *testing.T) {
	for _, p := range []string{"/_next/static/chunks/abc-123.js", "/_next/static/chunks/a.js?secret=yes", "/_next/static/chunks/../secret.js", "/_next/static/chunks/%2e%2e.js", "https://private.example/_next/static/chunks/a.js", "/_next/static/chunks/" + strings.Repeat("a", 161) + ".js"} {
		for _, source := range []string{"browser", "api"} {
			for _, typ := range []string{"ChunkLoadError", "TypeError"} {
				got := sanitize(&sentry.Event{Tags: map[string]string{"chunk_path": p, "chunk_load_kind": "timeout", "private": "secret"}, Exception: []sentry.Exception{{Type: typ}}}, source, "release")
				valid := p == "/_next/static/chunks/abc-123.js" && source == "browser" && typ == "ChunkLoadError"
				if (got.Tags["chunk_path"] != "") != valid {
					t.Errorf("%s %s %s: unexpected tags %v", source, typ, p, got.Tags)
				}
				if got.Tags["private"] != "" {
					t.Fatal("private field survived")
				}
			}
		}
	}
	got := sanitize(&sentry.Event{Tags: map[string]string{"chunk_load_kind": "private cause"}, Exception: []sentry.Exception{{Type: "ChunkLoadError"}}}, "browser", "release")
	if got.Tags["chunk_load_kind"] != "unknown" {
		t.Fatalf("unrecognized kind: %v", got.Tags)
	}
}
func TestChunkDeduplicationIncludesAssetAndRelease(t *testing.T) {
	sent := make(chan *sentry.Event, 10)
	r := newReporter("server", func(context.Context) bool { return true }, func(e *sentry.Event) { sent <- e })
	for _, v := range []struct{ path, release string }{{"a.js", strings.Repeat("a", 40)}, {"b.js", strings.Repeat("a", 40)}, {"a.js", strings.Repeat("b", 40)}, {"a.js", strings.Repeat("a", 40)}} {
		r.Report(&sentry.Event{Release: v.release, Tags: map[string]string{"chunk_path": "/_next/static/chunks/" + v.path, "chunk_load_kind": "unknown"}, Exception: []sentry.Exception{{Type: "ChunkLoadError"}}}, "browser")
	}
	r.Close()
	if len(sent) != 3 {
		t.Fatalf("want three distinct chunk/release reports, got %d", len(sent))
	}
}
