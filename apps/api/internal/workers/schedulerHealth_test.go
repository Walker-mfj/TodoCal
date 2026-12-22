package workers

import (
	"context"
	"testing"
	"testing/synctest"
	"time"

	"focuscalendar/internal/diagnostics"
)

func TestLaneHealthStallIdleAndHandoff(t *testing.T) {
	now := time.Now()
	var h laneHealth
	check := func(want string, at, last time.Time, busy bool) {
		t.Helper()
		got := h.summary(Focus, at, last, at.Add(time.Second), busy)
		if got.Outcome != want || (got.Metrics["stalled"] == 1) != (want == "stalled") {
			t.Fatal(got)
		}
	}
	check("unknown", now, time.Time{}, false)
	h.reconcile(now, time.Time{})
	check("idle", now, now, false)
	h.reconcile(now, now.Add(time.Hour))
	check("future", now, now, false)
	h.reconcile(now, now)
	check("retry", now, now, false)
	h.reconcile(now.Add(time.Minute), now)
	check("stalled", now.Add(2*time.Minute), now, true)
	check("unknown", now.Add(18*time.Minute), now, true)
	h.reconcile(now.Add(3*time.Minute), time.Time{})
	check("idle", now.Add(3*time.Minute), now, false)
	var counts dispatchCounts
	counts.record("sent")
	counts.record("retry")
	counts.record("unknown")
	m := map[string]float64{}
	counts.drain(m)
	if m["sent"] != 1 || m["retry"] != 1 || len(m) != 6 {
		t.Fatal(m)
	}
	counts.drain(m)
	if m["sent"] != 0 {
		t.Fatal(m)
	}
}

func TestSchedulerReportsStuckLaneAndRecovery(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &schedulerBackend{due: Deadlines{Focus: time.Now(), Dispatch: time.Now().Add(time.Hour)}}
		resume := make(chan struct{})
		b.run = func(_ context.Context, j Job) error {
			<-resume
			b.mu.Lock()
			b.due[j] = time.Time{}
			b.mu.Unlock()
			return nil
		}
		s := NewScheduler(b)
		latest := map[string]diagnostics.LifecycleSummary{}
		s.report = func(event diagnostics.LifecycleSummary) { latest[event.Job] = event }
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go s.Run(ctx)
		time.Sleep(3 * time.Minute)
		synctest.Wait()
		if latest["focus"].Outcome != "stalled" || latest["dispatch"].Outcome != "future" || latest["horizon"].Outcome != "idle" {
			t.Error(latest)
		}
		close(resume)
		synctest.Wait()
		time.Sleep(time.Minute)
		synctest.Wait()
		if latest["focus"].Outcome != "idle" || latest["focus"].Metrics["last_success_unix"] == 0 {
			t.Fatal(latest)
		}
	})
}
