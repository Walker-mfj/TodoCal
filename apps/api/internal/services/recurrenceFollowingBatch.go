package services

import (
	"context"
	"slices"
	"time"

	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
)

func restoreRuleOccurrences(ctx context.Context, tx pgx.Tx, user, zone string, now time.Time, tasks []Task) (map[string]Task, error) {
	revisions := make(map[string]int64, len(tasks))
	for chunk := range slices.Chunk(tasks, 500) {
		ids := make([]string, 0, len(chunk))
		for _, t := range chunk {
			revisions[t.ID] = t.Revision
			ids = append(ids, t.ID)
		}
		if err := repository.DeleteRuleExclusions(ctx, tx, user, ids); err != nil {
			return nil, err
		}
	}
	return restoreOccurrences(ctx, tx, user, zone, now, revisions)
}
