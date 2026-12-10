package services

import (
	"context"
	"net/url"
	"testing"
	"time"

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

func TestHidePastOccurrencesKeepsTodayAndFuture(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	start, end := "2030-03-18", "2030-03-21"
	_, err := CreateSeries(ctx, tx, user, "UTC", now, SeriesInput{Task: TaskInput{Title: "Exercise", Priority: "medium", ScheduledDate: &start}, Cadence: "daily", EndDate: &end})
	if err != nil {
		t.Fatal(err)
	}
	p := Principal{User: models.User{ID: user}}
	list := func(view string) []Task {
		t.Helper()
		q := url.Values{"groupSeries": {"true"}, "view": {view}}
		out, err := ListTasksCommand(ctx, tx, p, "UTC", now, nil, Parameters{Query: q})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["items"].([]Task)
	}
	if err := Materialize(ctx, tx, user, "UTC", end, "2030-03-22", now); err != nil {
		t.Fatal(err)
	}
	first := list("all")[0]
	visibility := func(action string) {
		t.Helper()
		_, _, err := OverdueVisibilityCommand(ctx, tx, p, "UTC", now, nil, Parameters{ID: first.ID, Action: action})
		if err != nil {
			t.Fatal(err)
		}
	}
	visibility("hide")
	calendar, err := CalendarCommand(ctx, tx, p, "UTC", now, nil, Parameters{Query: url.Values{"from": {start}, "to": {"2030-03-22"}}})
	if err != nil {
		t.Fatal(err)
	}
	for _, day := range calendar.(map[string]any)["days"].([]Day) {
		if len(day.Entries) != 1 || day.Entries[0].Task.Status != "incomplete" || *day.Entries[0].Task.ScheduledDate != day.Date {
			t.Fatalf("calendar day %s lost its scheduled occurrence: %+v", day.Date, day.Entries)
		}
	}
	for view, date := range map[string]string{"all": "2030-03-20", "today": "2030-03-20", "upcoming": end, "hidden": start} {
		items := list(view)
		if len(items) != 1 || *items[0].ScheduledDate != date || items[0].Status != "incomplete" || items[0].CanHideOverdue != (view == "hidden") {
			t.Fatalf("%s: %+v", view, items)
		}
	}
	if len(list("overdue")) != 0 {
		t.Fatal("past occurrences still visible")
	}
	now = now.AddDate(0, 0, 1)
	if got := list("overdue"); len(got) != 1 || got[0].OverdueOccurrences != 1 {
		t.Fatalf("newly overdue occurrence should remain visible: %+v", got)
	}
	visibility("show")
	if len(list("hidden")) != 0 || list("all")[0].OverdueOccurrences != 3 {
		t.Fatal("restore did not reveal prior occurrences")
	}
}

func TestHideUpcomingOccurrenceAndUnscheduledTask(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	p := Principal{User: models.User{ID: user}}
	today, tomorrow := "2030-03-20", "2030-03-21"
	_, err := CreateSeries(ctx, tx, user, "UTC", now, SeriesInput{Task: TaskInput{Title: "Walk", Priority: "medium", ScheduledDate: &today}, Cadence: "daily", EndDate: &tomorrow})
	if err != nil {
		t.Fatal(err)
	}
	if err = Materialize(ctx, tx, user, "UTC", tomorrow, "2030-03-22", now); err != nil {
		t.Fatal(err)
	}
	_, err = CreateTask(ctx, tx, user, "UTC", now, TaskInput{Title: "Read", Priority: "medium"})
	if err != nil {
		t.Fatal(err)
	}
	list := func(view string) []Task {
		t.Helper()
		out, err := ListTasksCommand(ctx, tx, p, "UTC", now, nil, Parameters{Query: url.Values{"groupSeries": {"true"}, "view": {view}}})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["items"].([]Task)
	}
	set := func(task Task, action string) {
		t.Helper()
		_, _, err := TaskListVisibilityCommand(ctx, tx, p, "UTC", now, nil, Parameters{ID: task.ID, Action: action})
		if err != nil {
			t.Fatal(err)
		}
	}
	future := list("upcoming")[0]
	set(future, "hide")
	set(list("unscheduled")[0], "hide")
	if len(list("all")) != 1 || len(list("today")) != 1 || len(list("upcoming")) != 0 || len(list("unscheduled")) != 0 || len(list("hidden")) != 2 {
		t.Fatal("incorrect task list visibility")
	}
	calendar, err := CalendarCommand(ctx, tx, p, "UTC", now, nil, Parameters{Query: url.Values{"from": {tomorrow}, "to": {"2030-03-22"}}})
	if err != nil {
		t.Fatal(err)
	}
	report := calendar.(map[string]any)["days"].([]Day)[0]
	if len(report.Entries) != 1 || report.Entries[0].Task.ID != future.ID {
		t.Fatal("missing hidden occurrence on calendar")
	}
	for _, task := range list("hidden") {
		set(task, "show")
	}
	if len(list("hidden")) != 0 || len(list("upcoming")) != 1 || len(list("unscheduled")) != 1 {
		t.Fatal("show did not restore tasks")
	}
}

func TestAutoHideRecurringAfterOvernightEnd(t *testing.T) {
	tx, user, clock := rangeFixture(t, 0)
	ctx := context.Background()
	p := Principal{User: models.User{ID: user}}
	yesterday, today := "2030-03-19", "2030-03-20"
	start, end := "23:30", "01:30"
	_, err := CreateSeries(ctx, tx, user, "UTC", clock, SeriesInput{Task: TaskInput{Title: "Read", Priority: "medium", ScheduledDate: &yesterday, ScheduledEndDate: &today, StartTime: &start, EndTime: &end}, Cadence: "daily", EndDate: &today})
	if err != nil {
		t.Fatal(err)
	}
	_, err = CreateTask(ctx, tx, user, "UTC", clock, TaskInput{Title: "One-off", Priority: "medium", ScheduledDate: &yesterday})
	if err != nil {
		t.Fatal(err)
	}
	list := func(view string) []Task {
		t.Helper()
		out, err := ListTasksCommand(ctx, tx, p, "UTC", clock, nil, Parameters{Query: url.Values{"groupSeries": {"true"}, "view": {view}}})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["items"].([]Task)
	}
	if len(list("hidden")) != 0 {
		t.Fatal("must default to off")
	}
	_, err = tx.Exec(ctx, "UPDATE settings SET auto_hide_recurring=true WHERE user_id=$1", user)
	if err != nil {
		t.Fatal(err)
	}
	clock = time.Date(2030, 3, 20, 1, 29, 0, 0, time.UTC)
	if len(list("hidden")) != 0 {
		t.Fatal("overnight occurrence still running")
	}
	clock = clock.Add(time.Minute)
	hidden := list("hidden")
	if len(hidden) != 1 || hidden[0].Title != "Read" || *hidden[0].ScheduledDate != yesterday || len(list("today")) != 1 || len(list("overdue")) != 1 {
		t.Fatal("wrong occurrences hidden")
	}
	_, _, err = TaskListVisibilityCommand(ctx, tx, p, "UTC", clock, nil, Parameters{ID: hidden[0].ID, Action: "show"})
	if err != nil || len(list("hidden")) != 0 {
		t.Fatal("cannot restore automatically hidden task", err)
	}
	clock = clock.AddDate(0, 0, 1)
	if next := list("hidden"); len(next) != 1 || *next[0].ScheduledDate != today {
		t.Fatal("restore must only affect previous occurrences")
	}
}

func TestOverdueHideSurvivesTimezoneChange(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	p := Principal{User: models.User{ID: user}}
	date, start, end := "2030-03-19", "00:30", "01:30"
	task, err := CreateTask(ctx, tx, user, "UTC", now, TaskInput{Title: "Read", Priority: "medium", ScheduledDate: &date, StartTime: &start, EndTime: &end})
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = OverdueVisibilityCommand(ctx, tx, p, "UTC", now, nil, Parameters{ID: task.ID, Action: "hide"})
	if err != nil {
		t.Fatal(err)
	}
	zone := "America/New_York"
	_, err = tx.Exec(ctx, "UPDATE settings SET timezone=$2 WHERE user_id=$1", user, zone)
	if err != nil {
		t.Fatal(err)
	}
	list := func(view string) []Task {
		t.Helper()
		out, err := ListTasksCommand(ctx, tx, p, zone, now, nil, Parameters{Query: url.Values{"groupSeries": {"true"}, "view": {view}}})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["items"].([]Task)
	}
	hidden := list("hidden")
	if len(hidden) != 1 || hidden[0].ID != task.ID || *hidden[0].ScheduledDate != "2030-03-18" || len(list("all")) != 0 {
		t.Fatal("timezone change lost hidden occurrence")
	}
	_, _, err = TaskListVisibilityCommand(ctx, tx, p, zone, now, nil, Parameters{ID: task.ID, Action: "show"})
	if err != nil || len(list("all")) != 1 || len(list("hidden")) != 0 {
		t.Fatal("show failed", err)
	}
	_, _, err = OverdueVisibilityCommand(ctx, tx, p, zone, now, nil, Parameters{ID: task.ID, Action: "hide"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = tx.Exec(ctx, `UPDATE tasks SET scheduled_date=scheduled_date+1, scheduled_end_date=scheduled_end_date+1,
 scheduled_start_at=scheduled_start_at+interval '1 day', scheduled_end_at=scheduled_end_at+interval '1 day'
 WHERE user_id=$1 AND id=$2`, user, task.ID)
	if err != nil || len(list("hidden")) != 0 || len(list("all")) != 1 {
		t.Fatal("rescheduling to a different date should reveal the occurrence", err)
	}

}
