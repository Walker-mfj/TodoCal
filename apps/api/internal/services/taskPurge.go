package services

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
)

type taskCursor struct {
	Groups bool
	Last   repository.PurgeKey
}

// PurgeTaskPage evaluates one bounded page. The lifecycle runner commits
// mutations and the returned cursor together. In dry run, business rows stay
// read-only and the runner can still record progress.
func PurgeTaskPage(ctx context.Context, tx pgx.Tx, now time.Time, p repository.BatchPolicy, cursor string) (repository.BatchResult, error) {
	r := repository.BatchResult{ByTable: map[string]int64{}, Reasons: map[string]int64{}}
	limit := min(p.BatchSize, 25)
	if limit <= 0 {
		return r, nil
	}
	apply := p.Mode == "apply"
	if apply {
		start, err := repository.RestorePolicyStart(ctx, tx)
		if err != nil {
			return r, err
		}
		if start == nil {
			return r, errors.New("restore policy unpublished")
		}
	}
	// Retire expired undo metadata independently, including empty groups.
	pos := taskCursor{Groups: apply && p.TaskScope == "recurring"}
	if cursor != "" {
		if err := json.Unmarshal([]byte(cursor), &pos); err != nil {
			return r, err
		}
	}
	// A restart can lengthen the TTL or shrink the scope mid-scan.
	if pos.Groups && (!apply || p.TaskScope != "recurring") {
		pos = taskCursor{}
	}
	cutoff := p.Cutoff
	if latest := now.Add(-p.TTL); latest.Before(cutoff) {
		cutoff = latest
	}
	if pos.Groups {
		cutoff = cutoff.Add(p.TTL)
	}
	keys, err := repository.PurgeCandidates(ctx, tx, p.TaskScope, pos.Groups, cutoff, pos.Last, limit)
	if err != nil {
		return r, err
	}
	if len(keys) == 0 && !pos.Groups {
		return r, nil
	}
	var zone string
	busy := false
	if apply && len(keys) > 0 {
		zone, err = repository.LockPurgeAccount(ctx, tx, keys[0].User.String())
		busy = errors.Is(err, pgx.ErrNoRows)
		if err != nil && !busy {
			return r, err
		}
	}
	// Each retired group consumes a canary slot via repository.BatchResult.CanaryCost.
	// Keep these pages out of task counters and daily estimates.
	if pos.Groups {
		scanned := 0
		for _, k := range keys {
			if k.User != keys[0].User {
				break
			}
			if !busy {
				retired, e := RetireStopUndo(ctx, tx, k.User.String(), k.ID.String(), cutoff)
				if e != nil {
					return r, e
				}
				if retired {
					r.ByTable["recurrence_series"]++
				}
			}
			pos.Last = k
			scanned++
		}
		if scanned == len(keys) && scanned < limit {
			pos = taskCursor{}
		}
		return resumeTasks(r, pos)
	}
	remaining := int64(repository.PurgeChildLimit)
	for _, k := range keys {
		if k.User != keys[0].User {
			break
		}
		user, id := k.User.String(), k.ID.String()
		reason := ""
		if busy {
			reason = "busy"
		} else {
			c, d, e := assessCandidate(ctx, tx, k, now, apply)
			if e != nil {
				return r, e
			}
			reason = d.Reason
			if d.Eligible {
				if c.Total() > remaining {
					break
				}
				if apply {
					if e = repository.PurgeTask(ctx, tx, user, id, k.At); e != nil {
						return r, e
					}
					r.Deleted++
					r.ByTable["focus_sessions"] += c.Focus
					r.ByTable["recurrence_exceptions"] += c.Exceptions
					r.ByTable["task_events"] += c.Events
				}
				remaining -= c.Total()
				r.Eligible++
			}
		}
		if reason == "unsettled" && apply && r.Deleted > 0 {
			break
		}
		pos.Last = k
		r.Scanned++
		if reason != "" {
			r.Blocked++
			r.Reasons[reason]++
		}
		if reason == "unsettled" && apply {
			// A catch-up page performs one bounded settlement only. Reassess
			// this candidate on a later traversal, after that commit.
			if _, err = Settle(ctx, tx, user, zone, now); err != nil {
				return r, err
			}
			break
		}
	}
	if int(r.Scanned) < len(keys) || len(keys) == limit {
		return resumeTasks(r, pos)
	}
	return r, nil
}

func resumeTasks(r repository.BatchResult, pos taskCursor) (repository.BatchResult, error) {
	raw, err := json.Marshal(pos)
	if err != nil {
		return r, err
	}
	r.More = true
	r.NextCursor = string(raw)
	return r, nil
}

func assessCandidate(ctx context.Context, tx pgx.Tx, k repository.PurgeKey, now time.Time, apply bool) (repository.PurgeChildren, Decision, error) {
	var c repository.PurgeChildren
	if apply {
		err := repository.LockPurgeTask(ctx, tx, k)
		if errors.Is(err, pgx.ErrNoRows) {
			return c, Decision{Reason: "changed"}, nil
		}
		if err != nil {
			return c, Decision{}, err
		}
	}
	user, id := k.User.String(), k.ID.String()
	c, err := repository.CountPurgeChildren(ctx, tx, user, id)
	if err != nil {
		return c, Decision{}, err
	}
	if c.Total() > repository.PurgeChildLimit {
		return c, Decision{Reason: "oversized"}, nil
	}
	d, err := AssessTask(ctx, tx, user, id, now)
	return c, d, err
}
