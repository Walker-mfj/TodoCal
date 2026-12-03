package services

import (
	"strings"
	"testing"
	"time"
)

func TestSnapshotLookupNormalizesIDsWithoutChangingStoredIdentity(t *testing.T) {
	id := "aabbccdd-1234-4567-890a-aabbccddeeff"
	stored := strings.ToUpper(id)
	snapshot := Day{Date: "2030-01-01", Timezone: "UTC", Planned: 2}
	entries := []Entry{{Task: Task{ID: stored, Revision: 1}}, {Task: Task{ID: "", Revision: 3}}}
	got := assembleDay(snapshot.Date, "UTC", "2030-01-02", &snapshot, entries, nil, map[string]Task{id: {ID: id, Revision: 7}})
	if got.Entries[0].Task.ID != stored || got.Entries[0].Task.Revision != 7 || got.Entries[1].Task.Revision != 3 {
		t.Fatal(got)
	}
}

func TestRangeAssemblyPreservesSnapshotAndSupplementsReopenedDate(t *testing.T) {
	completed := time.Date(2030, 1, 2, 12, 0, 0, 0, time.UTC)
	original := Entry{Timezone: "Asia/Tokyo", Task: Task{ID: "aabbccdd-1234-4567-890a-aabbccddeeff", Status: "complete", Revision: 1}}
	original.Task.Title = "accepted title"
	snapshot := Day{Date: "2030-01-02", Timezone: "Asia/Tokyo", Planned: 1, Completed: 1}
	current := Task{ID: "aabbccdd-1234-4567-890a-aabbccddeeff", Status: "incomplete", Revision: 7, ActualFocusSeconds: 30, FocusProgress: 0.5, CompletedAt: &completed}
	current.Title = "edited title"
	live := []Entry{{Task: current}, {Task: Task{ID: "extra", Status: "incomplete"}}}
	got := assembleDay("2030-01-02", "America/Los_Angeles", "2030-01-02", &snapshot, []Entry{original}, live, map[string]Task{"aabbccdd-1234-4567-890a-aabbccddeeff": current})
	if got.Timezone != "Asia/Tokyo" || !got.Finalized || got.Planned != 2 || got.Completed != 1 || *got.Percentage != 50 || len(got.Entries) != 2 {
		t.Fatal(got)
	}
	saved := got.Entries[0]
	if saved.Task.Title != "accepted title" || saved.Task.Status != "complete" || saved.Task.Revision != 7 || saved.Task.ActualFocusSeconds != 30 || saved.Task.CompletedAt == nil || saved.Live {
		t.Fatal(saved)
	}
	if !got.Entries[1].Live || got.Entries[1].Timezone != "America/Los_Angeles" {
		t.Fatal(got.Entries[1])
	}
	if original.Task.Revision != 1 || snapshot.Planned != 1 {
		t.Fatal("input mutated")
	}
}

func TestRangeAssemblyEmptyDatesAndMissingHistoricalTask(t *testing.T) {
	for _, date := range []string{"2030-01-01", "2030-01-02", "2030-01-03"} {
		got := assembleDay(date, "UTC", "2030-01-02", nil, nil, nil, nil)
		if got.Entries == nil || got.Percentage != nil || got.Finalized != (date < "2030-01-02") {
			t.Fatal(got)
		}
	}
	snapshot := Day{Date: "2030-01-01", Timezone: "UTC", Planned: 1}
	entry := Entry{Task: Task{ID: "deleted", Revision: 3, ActualFocusSeconds: 60}}
	got := assembleDay(snapshot.Date, "Asia/Tokyo", "2030-01-02", &snapshot, []Entry{entry}, nil, nil)
	if len(got.Entries) != 1 || got.Entries[0].Task.Revision != 3 || got.Entries[0].Task.ActualFocusSeconds != 60 {
		t.Fatal(got)
	}
	future := assembleDay("2030-01-03", "UTC", "2030-01-02", nil, nil, []Entry{{Task: Task{Status: "complete"}}}, nil)
	if future.Completed != 1 || future.Percentage != nil || future.Finalized {
		t.Fatal(future)
	}
}
