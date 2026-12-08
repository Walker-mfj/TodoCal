package services

import (
	"net/url"

	"focuscalendar/internal/models"
)

type Principal = models.Principal
type Parameters struct {
	ID, Action, Date string
	Query            url.Values
}
