package services

import (
	"slices"
	"testing"
	"time"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
)

func TestAnalyticsRangeAttributesFocusAndCompletionsWithinBudget(t *testing.T) {
	tx, user, now := rangeFixture(t, 150)
	ctx := t.Context()
	monthEnd := time.Date(2030, 2, 28, 23, 50, 0, 0, time.UTC)
	dstStart := time.Date(2030, 3, 10, 6, 50, 0, 0, time.UTC)
	var sessions []string
	for _, at := range []time.Time{monthEnd, dstStart} {
		state, err := Start(ctx, tx, user, nil, "focus", at, 25)
		if err != nil {
			t.Fatal(err)
		}
		sessions = append(sessions, state.Active.ID)
		if _, err := Active(ctx, tx, user, at.Add(25*time.Minute)); err != nil {
			t.Fatal(err)
		}
	}
	// The fixture completes every fourth task on March 20, then deletes task 0.
	var completedIDs []string
	for i := 4; i < 150; i += 4 {
		completedIDs = append(completedIDs, rangeTaskID(i))
	}
	slices.Sort(completedIDs)
	for _, zone := range []struct {
		name                     string
		febSeconds, marchSeconds float64 // Feb 28 session split across local calendar dates.
		febPom, marchPom         int
	}{
		{"UTC", 600, 900, 1, 0},
		{"America/New_York", 1500, 0, 1, 0},
		{"Asia/Tokyo", 0, 1500, 0, 1},
	} {
		febCutoffSeconds := float64(0)
		if zone.febSeconds > 0 {
			febCutoffSeconds = 300
		}
		for _, tc := range []struct {
			name, from, to                 string
			cutoff                         time.Time
			comparison                     bool
			planned, complete, plannedDays int
			pct                            float64
			seconds                        float64
			pom                            int
		}{
			{"march", "2030-03-01", "2030-04-01", now, false, 80, 20, 20, 25, 1500 + zone.marchSeconds, 1 + zone.marchPom},
			{"prior-cutoff", "2030-02-01", "2030-03-01", monthEnd.Add(5 * time.Minute), true, 0, 0, 0, 0, febCutoffSeconds, 0},
			{"week", "2030-03-18", "2030-03-25", now, false, 12, 2, 3, 16.7, 0, 0},
			{"future", "2030-04-01", "2030-05-01", now, false, 0, 0, 0, 0, 0, 0},
			{"february", "2030-02-01", "2030-03-01", now, false, 0, 0, 0, 0, zone.febSeconds, zone.febPom},
		} {
			t.Run(zone.name+"/"+tc.name, func(t *testing.T) {
				measured := diagnostics.WithRequest(ctx, "")
				measured, finish := diagnostics.StartStage(measured, diagnostics.AnalyticsPeriod)
				metrics, days, err := aggregate(measured, tx, user, zone.name, tc.from, tc.to, now, tc.cutoff, tc.comparison)
				finish()
				if err != nil {
					t.Fatal(err)
				}
				if metrics.Planned != tc.planned || metrics.Completed != tc.complete || metrics.PlannedDays != tc.plannedDays || metrics.CompleteDays != 0 || metrics.FocusSeconds != tc.seconds || metrics.Pomodoros != tc.pom {
					t.Fatalf("unexpected period metrics: %+v", metrics)
				}
				if (tc.planned == 0) != (metrics.Percentage == nil) || (metrics.Percentage != nil && *metrics.Percentage != tc.pct) {
					t.Fatalf("wrong percentage: %+v", metrics)
				}
				wantCompleted := 0
				if tc.planned > 0 {
					wantCompleted = len(completedIDs)
				}
				if metrics.CompletedTasks != wantCompleted || len(days) != localdate.Days(tc.from, tc.to) {
					t.Fatalf("completed tasks=%d days=%d", metrics.CompletedTasks, len(days))
				}
				for i, d := range days {
					date := localdate.Add(tc.from, i)
					if d.Date != date || d.FocusTimezone != zone.name {
						t.Fatalf("invalid day at index %d: %+v", i, d)
					}
					var ids []string
					if date == "2030-03-20" {
						ids = completedIDs
					}
					if d.CompletedIDs == nil || !slices.Equal(d.CompletedIDs, ids) || d.CompletedTasks != len(ids) {
						t.Fatalf("wrong completed tasks on %s: %v", date, d.CompletedIDs)
					}
					wantSession, seconds, pom := "", float64(0), 0
					switch date {
					case "2030-02-28":
						wantSession, seconds, pom = sessions[0], tc.seconds, tc.pom
					case "2030-03-01":
						wantSession, seconds, pom = sessions[0], zone.marchSeconds, zone.marchPom
					case "2030-03-10":
						wantSession, seconds, pom = sessions[1], 1500, 1
					}
					if d.FocusSeconds != seconds || d.Pomodoros != pom || d.FocusSessions == nil {
						t.Fatalf("unexpected focus on %s: %+v", date, d)
					}
					if seconds == 0 {
						if len(d.FocusSessions) != 0 {
							t.Fatalf("unexpected sessions on %s: %+v", date, d.FocusSessions)
						}
					} else if len(d.FocusSessions) != 1 || d.FocusSessions[0] != (FocusEntry{ID: wantSession, Status: "completed", FocusSeconds: seconds, Pomodoros: pom}) {
						t.Fatalf("wrong focus session on %s: %+v", date, d.FocusSessions)
					}
				}
				if !tc.comparison {
					queries := 0
					for _, stage := range diagnostics.StageSummary(measured) {
						queries += int(stage.Queries)
					}
					if queries > 16 {
						t.Fatalf("period read budget <=16, got %d", queries)
					}
				}
			})
		}
	}
}
