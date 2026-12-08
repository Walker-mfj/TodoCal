package repository

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

type listDB struct {
	DBTX
	rows pgx.Rows
}

func (db listDB) Query(context.Context, string, ...any) (pgx.Rows, error) { return db.rows, nil }

type cursor struct {
	pgx.Rows
	remaining            int
	closed               bool
	scanErr, terminalErr error
}

func (c *cursor) Next() bool {
	if c.remaining == 0 {
		return false
	}
	c.remaining--
	return true
}
func (c *cursor) Scan(dest ...any) error {
	if c.scanErr != nil {
		return c.scanErr
	}
	*dest[0].(*string) = "row"
	return nil
}
func (c *cursor) Close()     { c.closed = true }
func (c *cursor) Err() error { return c.terminalErr }
func TestListOverlappingHistoricalDatesClosesCursorOnSuccessAndFailure(t *testing.T) {
	failure := errors.New("storage failure")
	for _, tc := range []struct {
		name   string
		rows   cursor
		want   error
		values []string
	}{
		{"success", cursor{remaining: 1}, nil, []string{"row"}},
		{"scan failure", cursor{remaining: 1, scanErr: failure}, failure, nil},
		// Services return on cursor errors, even after a successful row.
		{"terminal failure", cursor{remaining: 1, terminalErr: failure}, failure, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			values, err := ListOverlappingHistoricalDates(t.Context(), listDB{rows: &tc.rows}, "account", "2024-08-01")
			if !errors.Is(err, tc.want) {
				t.Fatalf("error: %v", err)
			}
			if !reflect.DeepEqual(values, tc.values) {
				t.Fatalf("values = %#v, want %#v", values, tc.values)
			}
			if !tc.rows.closed {
				t.Fatal("cursor left open on shared transaction")
			}
		})
	}
}
func TestEmptyCollectionSerializesAsArray(t *testing.T) {
	rows := &cursor{}
	values, err := ListOverlappingHistoricalDates(t.Context(), listDB{rows: rows}, "account", "2024-08-01")
	if err != nil || values == nil || len(values) != 0 {
		t.Fatalf("empty collection: %#v %v", values, err)
	}
}

// Replay PostgreSQL JSONB text and binary wire representations through pgx's type map.
type jsonbRow struct {
	*cursor
	format int16
	data   []byte
}

func (r jsonbRow) Scan(dest ...any) error {
	data := r.data
	if data != nil && r.format == pgtype.BinaryFormatCode {
		data = append([]byte{1}, data...)
	}
	fields := []pgconn.FieldDescription{{DataTypeOID: pgtype.TextOID}, {DataTypeOID: pgtype.JSONBOID, Format: r.format}}
	return pgx.ScanRow(pgtype.NewMap(), fields, [][]byte{[]byte("2024-08-01"), data}, dest...)
}

func TestHistoricalAndSnapshotRowsDecodeLegacyJSONB(t *testing.T) {
	const historical = `{"id":"LEGACY","title":"Night shift","revision":7,"scheduledDate":"2024-08-01","deadline":"2024-08-01T23:30:00Z","groupId":null,"historicalAttribution":{"2024-08-01":"UTC"}}`
	const snapshot = `{"timezone":"Asia/Tokyo","task":` + historical + `,"groupName":"Work","groupColor":null}`
	for _, format := range []int16{pgtype.TextFormatCode, pgtype.BinaryFormatCode} {
		db := func(data []byte) listDB {
			return listDB{rows: jsonbRow{&cursor{remaining: 1}, format, data}}
		}
		const date = "2024-08-01"
		byDate, err := ListSettlementStates(t.Context(), db([]byte(historical)), "account", "UTC", []string{date}, []time.Time{{}})
		tasks := byDate[date]
		if err != nil || len(tasks) != 1 {
			t.Fatalf("historical task (format %d): %#v, %v", format, tasks, err)
		}
		task := tasks[0]
		if task.ID != "LEGACY" || task.Title != "Night shift" || task.Revision != 7 ||
			task.ScheduledDate == nil || *task.ScheduledDate != "2024-08-01" || task.Deadline == nil ||
			task.Deadline.Hour() != 23 || task.GroupID != nil || task.ScheduledStartAt != nil {
			t.Fatalf("historical task (format %d): %+v", format, task)
		}
		snapshots, err := ListDateSnapshotEntries(t.Context(), db([]byte(snapshot)), "account", []string{date})
		entries := snapshots[date]
		if err != nil || len(entries) != 1 {
			t.Fatalf("snapshot (format %d): %#v, %v", format, entries, err)
		}
		entry := entries[0]
		if !reflect.DeepEqual(entry.Task, task) || entry.Timezone != "Asia/Tokyo" ||
			entry.GroupName == nil || *entry.GroupName != "Work" || entry.GroupColor != nil {
			t.Fatalf("snapshot entry (format %d): %+v", format, entry)
		}
		for _, invalid := range [][]byte{nil, []byte(`{"task":{"revision":"invalid"}}`)} {
			if _, err := ListDateSnapshotEntries(t.Context(), db(invalid), "account", []string{date}); err == nil {
				t.Fatalf("invalid snapshot %q accepted in format %d", invalid, format)
			}
		}
	}
}
