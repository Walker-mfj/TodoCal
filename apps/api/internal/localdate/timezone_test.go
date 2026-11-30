package localdate

import "testing"

func TestCanonicalTimezone(t *testing.T) {
	for input, want := range map[string]string{
		"Asia/Saigon": "Asia/Ho_Chi_Minh", "Asia/Calcutta": "Asia/Kolkata",
		"Europe/Kiev": "Europe/Kyiv", "US/Eastern": "America/New_York",
		"UTC": "UTC", "Asia/Tokyo": "Asia/Tokyo", "Missing/Zone": "Missing/Zone",
	} {
		if got := CanonicalTimezone(input); got != want {
			t.Errorf("%s: got %s, want %s", input, got, want)
		}
	}
	for alias := range timezoneAliases {
		zone := CanonicalTimezone(alias)
		if CanonicalTimezone(zone) != zone {
			t.Errorf("unresolved alias chain: %s", alias)
		}
	}
}
