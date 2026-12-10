package services

import (
	"context"
	"net/url"
	"testing"

	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"
)

func TestGroupedTaskListAdvancesOneOccurrence(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	start, end := "2030-03-18", "2030-03-20"
	for _, title := range []string{"Read", "Exercise"} {
		_, err := CreateSeries(ctx, tx, user, "UTC", now, SeriesInput{Task: TaskInput{Title: title, Priority: "medium", ScheduledDate: &start}, Cadence: "daily", EndDate: &end})
		if err != nil {
			t.Fatal(err)
		}
	}
	query := url.Values{"status": {"incomplete"}, "groupSeries": {"true"}, "limit": {"1"}}
	page := func() (Task, *string) {
		t.Helper()
		result, err := ListTasksCommand(ctx, tx, Principal{User: models.User{ID: user}}, "UTC", now, nil, Parameters{Query: query})
		if err != nil {
			t.Fatal(err)
		}
		data := result.(map[string]any)
		tasks := data["items"].([]Task)
		if len(tasks) != 1 {
			t.Fatalf("wanted one representative, got %d", len(tasks))
		}
		return tasks[0], data["nextCursor"].(*string)
	}
	first, next := page()
	if next == nil || *first.ScheduledDate != start || first.OverdueOccurrences != 2 {
		t.Fatal(first, next)
	}
	query.Set("view", "overdue")
	filtered, _ := page()
	if filtered.ID != first.ID || filtered.OverdueOccurrences != first.OverdueOccurrences {
		t.Fatal("overdue filter disagrees with the series count", filtered, first)
	}
	query.Set("cursor", *next)
	second, next := page()
	if next != nil || *second.SeriesID == *first.SeriesID {
		t.Fatal(second, next)
	}
	query.Del("cursor")
	if _, err := repository.SaveTaskCompletion(ctx, tx, user, first.ID, "complete", &now, now); err != nil {
		t.Fatal(err)
	}
	active, _ := page()
	if *active.SeriesID != *first.SeriesID || *active.ScheduledDate != "2030-03-19" || active.OverdueOccurrences != 1 {
		t.Fatal(active)
	}
	query.Del("view")
	query.Set("status", "complete")
	completed, next := page()
	if completed.ID != first.ID || next != nil {
		t.Fatal(completed, next)
	}
}
