package diagnostics

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

func TestLifecycleExporter(t *testing.T) {
	s := &logSender{queue: make(chan []byte, 1), budget: dailyBudget{limit: 2}}
	input := []byte(`{"event":"lifecycle_run","environment":"staging","job":"undo","mode":"dry_run","outcome":"completed","deleted":0,"blocked":"title","reason":"fake-token","trace_id":"00112233445566778899001122334455","payload":"title","task_id":"41111111-1111-1111-1111-111111111111"}`)
	s.enqueue(input)
	s.enqueue(input)
	s.enqueue(input)
	select {
	case b := <-s.queue:
		for _, forbidden := range []string{"title", "fake-token", "trace_id", "41111111", "payload", "blocked"} {
			if strings.Contains(string(b), forbidden) {
				t.Fatal(string(b))
			}
		}
		for _, required := range []string{`"deleted":0`, `"job":"undo"`, `"mode":"dry_run"`, `"environment":"staging"`} {
			if !strings.Contains(string(b), required) {
				t.Fatal(string(b))
			}
		}
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		if s.send(ctx, http.DefaultClient, "https://example.invalid", "fake-token", b) || s.exportFailures.Load() != 1 {
			t.Fatal("unrecorded network failure")
		}
	default:
		t.Fatal("missing lifecycle event")
	}
	if s.queueDropped.Load() != 1 || s.budgetDropped.Load() != 1 {
		t.Fatal("queue or budget not bounded")
	}
}

func TestSchedulerHealthSurvivesExportAndDropsIdentifiers(t *testing.T) {
	s := &logSender{queue: make(chan []byte, 1), budget: dailyBudget{limit: 3}}
	event := []byte(`{"event":"scheduler_health","environment":"staging","job":"dispatch","outcome":"stalled","stalled":1,"retry":2,"sent":5,"task_id":"private","endpoint":"private"}`)
	s.enqueue(event)
	s.enqueue(event)
	if s.lifecycleDropped.Load() != 1 || s.queueDropped.Load() != 1 {
		t.Fatal("missing drop signal")
	}
	got := string(<-s.queue)
	if strings.Contains(got, "private") || !strings.Contains(got, `"stalled":1`) || !strings.Contains(got, `"retry":2`) || !strings.Contains(got, `"sent":5`) {
		t.Fatal(got)
	}
}
