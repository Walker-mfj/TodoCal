package localdate

import (
	_ "embed"
	"encoding/json"
)

// Generated from the pinned IANA links by scripts/generateTimezoneAliases.mjs.
//
//go:embed timezoneAliases.json
var timezoneAliasJSON []byte

var timezoneAliases = func() map[string]string {
	var aliases map[string]string
	if err := json.Unmarshal(timezoneAliasJSON, &aliases); err != nil {
		panic(err)
	}
	return aliases
}()

// CanonicalTimezone resolves legacy names, without guessing from UTC offsets.
// Unknown names are preserved so callers can validate them against their runtimes.
func CanonicalTimezone(zone string) string {
	if canonical, ok := timezoneAliases[zone]; ok {
		return canonical
	}
	return zone
}
