package services

import "time"

func notificationSendCutoff(kind string, due time.Time, leadMinutes int) time.Time {
	window := 5 * time.Minute
	switch kind {
	case "task_start":
		window = 10 * time.Minute
	case "deadline":
		window = 15 * time.Minute
	case "task_lead":
		if leadMinutes < 5 {
			window = time.Duration(leadMinutes) * time.Minute
		}
	}
	return due.Add(window)
}

func notificationCanSend(kind string, due time.Time, leadMinutes int, now time.Time) bool {
	if kind == "task_lead" && !now.Before(due.Add(time.Duration(leadMinutes)*time.Minute)) {
		return false
	}
	return !now.After(notificationSendCutoff(kind, due, leadMinutes))
}
