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

func TestCanonicalTimezonePreservesCountryIdentity(t *testing.T) {
	for _, zone := range []string{"Asia/Kuala_Lumpur", "Europe/Amsterdam", "Europe/Stockholm", "Europe/Copenhagen", "Atlantic/Reykjavik", "Arctic/Longyearbyen"} {
		if got := CanonicalTimezone(zone); got != zone {
			t.Errorf("%s changed to %s", zone, got)
		}
	}
	for alias, want := range map[string]string{"Pacific/Truk": "Pacific/Chuuk", "Iceland": "Atlantic/Reykjavik", "Atlantic/Jan_Mayen": "Arctic/Longyearbyen"} {
		if got := CanonicalTimezone(alias); got != want {
			t.Errorf("%s: got %s, want %s", alias, got, want)
		}
	}
}
