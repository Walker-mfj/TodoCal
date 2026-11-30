package services

import (
	"context"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/repository"
	"time"
)

func validatedTimezone(ctx context.Context, db repository.DBTX, zone string) (string, error) {
	zone = localdate.CanonicalTimezone(zone)
	if zone == "" || zone == "Local" {
		return "", Invalid("Choose an explicit IANA time zone")
	}
	if _, err := time.LoadLocation(zone); err != nil {
		return "", Invalid("Choose a valid time zone")
	}
	var supported bool
	if err := repository.TimezoneSupported(ctx, db, zone, &supported); err != nil {
		return "", err
	}
	if !supported {
		return "", Invalid("Choose a time zone supported by the server")
	}
	return zone, nil
}
