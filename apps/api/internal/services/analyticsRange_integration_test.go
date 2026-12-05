package services

import (
	"context"
	"focuscalendar/internal/diagnostics"
	"reflect"
	"testing"
	"time"
)

func TestAnalyticsRangeMatchesLegacyAndBoundsQueries(t *testing.T) {
	tx, user, now := rangeFixture(t, 150)
	ctx := context.Background()
	// A completed session spans a month boundary; another spans the New York
	// spring DST transition. Completion belongs to the start day in each zone.
	for _, at := range []time.Time{time.Date(2030, 2, 28, 23, 50, 0, 0, time.UTC), time.Date(2030, 3, 10, 6, 50, 0, 0, time.UTC)} {
		if _, err := Start(ctx, tx, user, nil, "focus", at, 25); err != nil {
			t.Fatal(err)
		}
		if _, err := Active(ctx, tx, user, at.Add(25*time.Minute)); err != nil {
			t.Fatal(err)
		}
	}
	for _, zone := range []string{"UTC", "America/New_York", "Asia/Tokyo"} {
		for _, tc := range []struct {
			from, to   string
			cutoff     time.Time
			comparison bool
		}{
			{"2030-03-01", "2030-04-01", now, false},
			{"2030-02-01", "2030-03-01", time.Date(2030, 2, 20, 12, 0, 0, 0, time.UTC), true},
			{"2030-03-18", "2030-03-25", now, false},
			{"2030-04-01", "2030-05-01", now, false},
			{"2030-02-01", "2030-03-01", now, false},
		} {
			t.Run(zone+"/"+tc.from+"/"+tc.cutoff.Format("2006-01-02"), func(t *testing.T) {
				wantMetrics, wantDays, err := legacyAnalyticsAggregate(ctx, tx, user, zone, tc.from, tc.to, now, tc.cutoff, tc.comparison)
				if err != nil {
					t.Fatal(err)
				}
				measured := diagnostics.WithRequest(ctx, "")
				measured, finish := diagnostics.StartStage(measured, diagnostics.AnalyticsPeriod)
				gotMetrics, gotDays, err := aggregate(measured, tx, user, zone, tc.from, tc.to, now, tc.cutoff, tc.comparison)
				finish()
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(gotMetrics, wantMetrics) || !reflect.DeepEqual(gotDays, wantDays) {
					t.Fatalf("parity mismatch: metrics got=%+v want=%+v", gotMetrics, wantMetrics)
				}
				if !tc.comparison {
					var queries int64
					for _, s := range diagnostics.StageSummary(measured) {
						queries += int64(s.Queries)
					}
					if queries > 16 {
						t.Fatalf("period read budget <=16, got %d", queries)
					}
				}
			})
		}
	}
}
