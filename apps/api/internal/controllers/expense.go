package controllers

import (
	"net/http"
	"time"

	"focuscalendar/internal/expense"
	"focuscalendar/internal/models"
	"focuscalendar/internal/platform"

	"github.com/jackc/pgx/v5"
)

func (s *Server) Expenses(w http.ResponseWriter, r *http.Request) {
	p, ok := s.authenticate(w, r)
	if !ok {
		return
	}
	var key, hash string
	var raw []byte
	if r.Method == http.MethodPost {
		key, hash, raw, ok = mutationInput(w, r)
		if !ok {
			return
		}
	}
	ctx := r.Context()
	ledger, err := platform.View(ctx, s.pool, s.now, p, func(tx pgx.Tx, now time.Time) (any, error) {
		if key != "" {
			// Store only the resulting revision in the receipt. Replaying a
			// command reads the latest ledger under the same account lock.
			_, _, err := platform.Apply(ctx, tx, p, key, hash, now, func(tx pgx.Tx, _ time.Time) (any, models.Outcome, error) {
				rev, err := expense.Apply(ctx, tx, p.ID, raw)
				return rev, models.Updated, err
			})
			if err != nil {
				return nil, err
			}
		}
		return expense.Snapshot(ctx, tx, p.ID)
	})
	if err != nil {
		domainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ledger)
}
