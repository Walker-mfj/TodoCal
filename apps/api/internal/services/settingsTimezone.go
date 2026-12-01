package services

import (
	"context"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/repository"
	"time"
)

func validatedTimezone(ctx context.Context, db repository.DBTX, original string) (string, error) {
	if original == "" || original == "Local" {
		return "", Invalid("Choose an explicit IANA time zone")
	}
	canonical := localdate.CanonicalTimezone(original)
	candidates := []string{canonical}
	if original != canonical {
		candidates = append(candidates, original)
	}
	for _, zone := range candidates {
		// A renamed canonical name may be newer than either runtime's tzdata.
		if _, err := time.LoadLocation(zone); err != nil {
			continue
		}
		var supported bool
		if err := repository.TimezoneSupported(ctx, db, zone, &supported); err != nil {
			// Operational failures must not be disguised as compatibility failures.
			return "", err
		}
		if supported {
			return zone, nil
		}
	}
	return "", Invalid("Choose a time zone supported by the server")
}
