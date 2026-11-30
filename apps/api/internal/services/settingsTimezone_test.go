package services

import (
	"context"
	"errors"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
	"testing"
)

type timezoneDB struct {
	repository.DBTX
	supported bool
	err       error
	queried   string
}
type timezoneRow struct {
	supported bool
	err       error
}

func (r timezoneRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	*dest[0].(*bool) = r.supported
	return nil
}
func (db *timezoneDB) QueryRow(_ context.Context, _ string, args ...any) pgx.Row {
	db.queried = args[0].(string)
	return timezoneRow{db.supported, db.err}
}
func TestValidatedTimezone(t *testing.T) {
	for _, tc := range []struct {
		name, input, want string
		supported         bool
	}{
		{"legacy Vietnam", "Asia/Saigon", "Asia/Ho_Chi_Minh", true},
		{"legacy India", "Asia/Calcutta", "Asia/Kolkata", true},
		{"UTC", "UTC", "UTC", true},
		{"unknown", "Missing/Zone", "", true},
		{"implicit local", "Local", "", true},
		{"empty", "", "", true},
		{"Go supports but PostgreSQL does not", "Asia/Tokyo", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := &timezoneDB{supported: tc.supported}
			got, err := validatedTimezone(context.Background(), db, tc.input)
			if tc.want == "" {
				var fault *Fault
				if !errors.As(err, &fault) || fault.Code != "validation" {
					t.Fatalf("want validation, got %v", err)
				}
			} else if err != nil || got != tc.want || db.queried != tc.want {
				t.Fatalf("got %q, query %q, error %v", got, db.queried, err)
			}
		})
	}
}
func TestTimezoneLookupFailureIsNotValidation(t *testing.T) {
	failure := errors.New("database unavailable")
	_, err := validatedTimezone(context.Background(), &timezoneDB{err: failure}, "UTC")
	if !errors.Is(err, failure) {
		t.Fatalf("got %v", err)
	}
}
