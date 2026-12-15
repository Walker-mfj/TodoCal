package workers

import (
	"context"
	"errors"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

type schedulerBackend struct {
	mu    sync.Mutex
	due   Deadlines
	calls int
	fail  int
	run   func(context.Context, Job) error
}

func (b *schedulerBackend) Next(context.Context) (Deadlines, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.calls++
	if b.fail > 0 {
		b.fail--
		return Deadlines{}, errors.New("temporary")
	}
	return b.due, nil
}
func (b *schedulerBackend) Run(ctx context.Context, job Job) error { return b.run(ctx, job) }
func await(t *testing.T, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(time.Second):
		t.Fatal("scheduler did not progress")
	}
}

func (b *schedulerBackend) checkQueries(t *testing.T, want int) {
	t.Helper()
	synctest.Wait()
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.calls != want {
		t.Fatalf("queries = %d, want %d", b.calls, want)
	}
}

func TestSchedulerFocusRunsWhileDispatchBlocked(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &schedulerBackend{due: Deadlines{Dispatch: time.Now(), Focus: time.Now().Add(30 * time.Millisecond)}}
		started, focused := make(chan struct{}), make(chan struct{})
		b.run = func(ctx context.Context, j Job) error {
			if j == Dispatch {
				close(started)
				<-ctx.Done()
				return ctx.Err()
			}
			b.mu.Lock()
			b.due[j] = time.Time{}
			b.mu.Unlock()
			if j == Focus {
				close(focused)
			}
			return nil
		}
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go NewScheduler(b).Run(ctx)
		await(t, started)
		b.checkQueries(t, 1)
		await(t, focused)
		b.checkQueries(t, 2)
	})
}

func TestSchedulerWakeAndQueryRetryWithoutReconciliation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &schedulerBackend{}
		dispatched := make(chan struct{})
		b.run = func(_ context.Context, j Job) error {
			b.mu.Lock()
			b.due[j] = time.Time{}
			b.mu.Unlock()
			if j == Dispatch {
				close(dispatched)
			}
			return nil
		}
		s := NewScheduler(b)
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go s.Run(ctx)
		b.checkQueries(t, 1)
		b.mu.Lock()
		b.due[Dispatch] = time.Now()
		b.fail = 1
		b.mu.Unlock()
		s.Wake()
		b.checkQueries(t, 2)
		time.Sleep(s.retryBase - time.Nanosecond)
		b.checkQueries(t, 2)
		await(t, dispatched)
		b.checkQueries(t, 4)
	})
}

func TestSchedulerRetriesFailedWorkAndCoalescesWakes(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &schedulerBackend{}
		s := NewScheduler(b)
		var attempts int
		b.run = func(_ context.Context, j Job) error {
			b.mu.Lock()
			defer b.mu.Unlock()
			attempts++
			if attempts == 1 {
				return errors.New("temporary")
			}
			b.due[j] = time.Time{}
			return nil
		}
		for range 100 {
			s.Wake()
		}
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go s.Run(ctx)
		b.checkQueries(t, 2)
		b.mu.Lock()
		b.due[Focus] = time.Now()
		b.mu.Unlock()
		s.Wake()
		b.checkQueries(t, 4)
		time.Sleep(s.retryBase + s.retryBase/4)
		b.checkQueries(t, 5)
		b.mu.Lock()
		defer b.mu.Unlock()
		if attempts != 2 {
			t.Fatalf("attempts = %d", attempts)
		}
	})
}

func TestSchedulerIdleWaitsForReconciliation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &schedulerBackend{}
		s := NewScheduler(b)
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go s.Run(ctx)
		b.checkQueries(t, 1)
		for i := 1; i <= 3; i++ {
			time.Sleep(s.reconcile - time.Nanosecond)
			b.checkQueries(t, i)
			time.Sleep(time.Nanosecond)
			b.checkQueries(t, i+1)
		}
	})
}

func TestLifecycleDoesNotBlockFocus(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &schedulerBackend{due: Deadlines{Lifecycle: time.Now(), Focus: time.Now().Add(3 * time.Second)}}
		focused := make(chan struct{})
		b.run = func(ctx context.Context, j Job) error {
			if j == Lifecycle {
				<-ctx.Done()
				if ctx.Err() == context.DeadlineExceeded {
					t.Error("batch budget too short")
				}
				return nil
			}
			b.mu.Lock()
			b.due[j] = time.Time{}
			b.mu.Unlock()
			close(focused)
			return nil
		}
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go NewScheduler(b).Run(ctx)
		time.Sleep(3 * time.Second)
		await(t, focused)
	})
}
