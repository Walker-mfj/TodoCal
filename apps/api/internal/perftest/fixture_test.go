package perftest

import (
	"context"
	"focuscalendar/internal/services"
	"os"
	"testing"
	"time"
)

func TestFixtureReproducesStoredFingerprint(t *testing.T) {
	if os.Getenv("PERF_TEST_DATABASE_URL") == "" {
		t.Skip("isolated performance DB required")
	}
	ctx := context.Background()
	pool, err := Open(ctx, "performance", os.Getenv("PERF_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var previous string
	for range 2 {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(context.Background()) }()
		opts := Options{Profile: Profile{"test", 2, 12}, Seed: 1, AsOf: time.Date(2030, 3, 20, 12, 0, 0, 0, time.UTC), State: "settled"}
		manifest, err := Seed(ctx, tx, opts)
		if err != nil {
			t.Fatal(err)
		}
		if manifest.Counts["tasks"] != 24 || manifest.Counts["task_events"] < 24 || manifest.Counts["daily_snapshots"] == 0 {
			t.Fatalf("missing fixture: %+v", manifest.Counts)
		}
		if previous != "" && previous != manifest.Fingerprint {
			t.Fatal("logical state is not reproducible")
		}
		previous = manifest.Fingerprint
		for _, a := range manifest.Accounts {
			days, err := services.LoadDayReports(ctx, tx, a.ID, a.Timezone, []string{"2030-01-18", "2030-01-19", "2030-01-20"}, opts.AsOf)
			if err != nil {
				t.Fatal(err)
			}
			if len(days) != 3 {
				t.Fatal("missing day reports")
			}
			for date, day := range days {
				if day.Planned != 1 || len(day.Entries) != 1 || !day.Finalized {
					t.Fatalf("populated snapshot missing for %s: %+v", date, day)
				}
			}
		}
		if _, err = Seed(ctx, tx, opts); err == nil {
			t.Fatal("nonempty database reseeded")
		}
		if err = tx.Rollback(ctx); err != nil {
			t.Fatal(err)
		}
	}
}
