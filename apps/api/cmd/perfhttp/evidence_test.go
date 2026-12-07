package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestEvidenceRequiresExplicitZeroForEveryAccount(t *testing.T) {
	m := manifest{Accounts: []account{{ID: "a"}, {ID: "b"}}}
	p := filepath.Join(t.TempDir(), "summary.json")
	for _, test := range []struct {
		name, body string
		valid      bool
	}{
		{"zero", `{"metrics":{"successful_mutations{account:a}":{"count":0},"successful_mutations{account:b}":{"count":2}}}`, true},
		{"missing", `{"metrics":{"successful_mutations{account:a}":{"count":0}}}`, false},
		{"negative", `{"metrics":{"successful_mutations{account:a}":{"count":-1},"successful_mutations{account:b}":{"count":0}}}`, false},
		{"fractional", `{"metrics":{"successful_mutations{account:a}":{"count":0.5},"successful_mutations{account:b}":{"count":0}}}`, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			if err := os.WriteFile(p, []byte(test.body), 0600); err != nil {
				t.Fatal(err)
			}
			_, err := readEvidence(p, m)
			if (err == nil) != test.valid {
				t.Fatalf("valid=%v error=%v", test.valid, err)
			}
		})
	}
}
func TestOriginalInventoryCannotDisappear(t *testing.T) {
	initial := inventory{"tasks": {"a": "hash"}, "task_events": {"e": "hash"}, "daily_snapshots": {"d": "hash"}, "daily_plan_entries": {"p": "hash"}}
	if err := retained(initial, initial); err != nil {
		t.Fatal(err)
	}
	for table := range initial {
		current := inventory{}
		for k, v := range initial {
			current[k] = v
		}
		current[table] = map[string]string{}
		if err := retained(initial, current); err == nil {
			t.Fatalf("accepted all %s rows lost", table)
		}
	}
}
