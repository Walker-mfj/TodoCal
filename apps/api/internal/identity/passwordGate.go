package identity

import (
	"context"
	"time"

	"focuscalendar/internal/diagnostics"
)

// All Auth instances in one API process share the same memory budget.
var passwordWork = newPasswordGate(2, 4, 2*time.Second)

type passwordGate struct {
	running, waiting chan struct{}
	wait             time.Duration
}

func newPasswordGate(active, queued int, wait time.Duration) passwordGate {
	return passwordGate{make(chan struct{}, active), make(chan struct{}, queued), wait}
}

func (g passwordGate) run(ctx context.Context, work func() error) error {
	_, finish := diagnostics.StartStage(ctx, diagnostics.PasswordWait)
	err := g.acquire(ctx)
	finish()
	if err != nil {
		return err
	}
	// A running Argon2 call cannot be interrupted. Never release early.
	defer func() { <-g.running }()
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := work(); err != nil {
		return err
	}
	return ctx.Err()
}

func (g passwordGate) acquire(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case g.running <- struct{}{}:
		return nil
	default:
	}
	busy := &Fault{Code: "auth_busy", Message: "Sign-in is busy. Please try again shortly."}
	select {
	case g.waiting <- struct{}{}:
		defer func() { <-g.waiting }()
	default:
		return busy
	}
	wait, cancel := context.WithTimeout(ctx, g.wait)
	defer cancel()
	select {
	case g.running <- struct{}{}:
		if wait.Err() == nil {
			return nil
		}
		<-g.running
	case <-wait.Done():
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return busy
}
