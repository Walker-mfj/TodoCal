package diagnostics

import (
	"context"
	"errors"
	"io"
	"net"
	"syscall"
)

type cleanupKey struct{}

// CleanupContext retains correlation but identifies cleanup of an interrupted
// request. A closed pgx connection can reject ROLLBACK before sending any SQL;
// that secondary failure must not replace the original request outcome.
func CleanupContext(ctx context.Context) context.Context {
	return context.WithValue(context.WithoutCancel(ctx), cleanupKey{}, ctx.Err() == context.Canceled)
}

// cancellationOnly rejects joined independent failures. A canceled request
// must not hide a timeout, a PostgreSQL error, or another concurrent failure.
func cancellationOnly(err error) bool {
	return onlyErrors(err, func(err error) bool { return err == context.Canceled })
}

func onlyErrors(err error, allowed func(error) bool) bool {
	if allowed(err) {
		return true
	}
	if joined, ok := err.(interface{ Unwrap() []error }); ok {
		children := joined.Unwrap()
		if len(children) == 0 {
			return false
		}
		for _, child := range children {
			if !onlyErrors(child, allowed) {
				return false
			}
		}
		return true
	}
	if wrapped, ok := err.(interface{ Unwrap() error }); ok {
		return onlyErrors(wrapped.Unwrap(), allowed)
	}
	return false
}

// CancelRequest classifies only cancellation of the incoming context. The
// caller must abort an unfinished HTTP response to avoid net/http's implicit 200.
func CancelRequest(ctx context.Context, err error) bool {
	if !errors.Is(ctx.Err(), context.Canceled) || !cancellationOnly(err) {
		return false
	}
	if s := from(ctx); s != nil {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.serverFailed || (s.category != "" && s.category != "request_cancelled" && !s.categoryHandled) {
			return false
		}
		s.category = "request_cancelled"
		s.canceled = true
	}
	return true
}

func RecordWriteFailure(ctx context.Context, err error) bool {
	if err == nil {
		return false
	}
	// Closed-pipe/reset errors are expected only at the response transport
	// boundary and only with a canceled incoming request, never for DB failures.
	expected := onlyErrors(err, func(err error) bool {
		return err == context.Canceled || err == io.ErrClosedPipe || err == net.ErrClosed || err == syscall.EPIPE || err == syscall.ECONNRESET
	}) && CancelRequest(ctx, context.Canceled)
	if !expected {
		RecordError(ctx, err)
	}
	if s := from(ctx); s != nil {
		s.mu.Lock()
		s.writeFailed = true
		s.mu.Unlock()
	}
	return expected
}
