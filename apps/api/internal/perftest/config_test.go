package perftest

import "testing"

func TestTargetFailsClosed(t *testing.T) {
	valid := "postgres://todocal_perf:perf_local_only@127.0.0.1:55439/todocal_perf_test?sslmode=disable"
	for _, tc := range []struct {
		environment, url string
		ok               bool
	}{
		{"performance", valid, true}, {"", valid, false}, {"production", valid, false},
		{"performance", "postgres://todocal_perf:perf_local_only@example.com:55439/todocal_perf_test?sslmode=disable", false},
		{"performance", valid + "&host=example.com", false},
		{"performance", "postgres://focus:perf_local_only@127.0.0.1:55439/todocal_perf_test?sslmode=disable", false},
		{"performance", "postgres://todocal_perf:wrong@127.0.0.1:55439/todocal_perf_test?sslmode=disable", false},
		{"performance", "postgres://todocal_perf:perf_local_only@127.0.0.1:55439/production?sslmode=disable", false},
		{"performance", valid + "&service=production", false},
	} {
		if err := ValidateTarget(tc.environment, tc.url); (err == nil) != tc.ok {
			t.Errorf("target accepted=%v want=%v", err == nil, tc.ok)
		}
	}
}

func TestProfilesBoundWork(t *testing.T) {
	for _, name := range []string{"small", "medium", "large", "heavy"} {
		p, err := ProfileByName(name)
		if err != nil || p.Accounts*p.TasksPerAccount > 100000 {
			t.Fatalf("invalid profile %s: %+v %v", name, p, err)
		}
	}
	if _, err := ProfileByName("production"); err == nil {
		t.Fatal("unknown profile accepted")
	}
}
