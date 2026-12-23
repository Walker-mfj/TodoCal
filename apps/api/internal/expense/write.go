package expense

import (
	"context"
	"errors"

	"focuscalendar/internal/models"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Apply runs after the platform has checked for a prior receipt. A late retry
// can therefore succeed even when the original revision is no longer current.
func Apply(ctx context.Context, tx pgx.Tx, user string, raw []byte) (int64, error) {
	cmd, err := parse(raw, user)
	if err != nil {
		return 0, err
	}
	rev, err := revision(ctx, tx, user)
	if err != nil {
		return 0, err
	}
	if rev != *cmd.Revision {
		return 0, &models.Fault{Code: "revision_conflict", Message: "The ledger changed. Refresh and try again."}
	}
	tag, err := cmd.write(ctx, tx, user)
	if err != nil {
		var pg *pgconn.PgError
		if errors.As(err, &pg) {
			switch pg.Code {
			case "23503":
				// Never distinguish another user's UUID from an unknown one.
				return 0, invalid("Choose a valid wallet and matching category")
			case "23505":
				return 0, invalid("Choose a different wallet or category name")
			}
		}
		return 0, err
	}
	if tag.RowsAffected() != 1 {
		if cmd.Type == "deleteTransaction" || cmd.Type == "updateTransaction" {
			return 0, &models.Fault{Code: "not_found", Message: "Transaction not found"}
		}
		return 0, invalid("This collection reached its ledger limit")
	}
	_, err = tx.Exec(ctx, "UPDATE expense.ledgers SET revision=revision+1 WHERE user_id=$1", user)
	return rev + 1, err
}

func (c command) write(ctx context.Context, tx pgx.Tx, user string) (pgconn.CommandTag, error) {
	switch c.Type {
	case "addWallet":
		w := c.Wallet
		return tx.Exec(ctx, `INSERT INTO expense.wallets(user_id, name, kind, opening_balance)
			SELECT $1, $2, $3, $4 WHERE (SELECT count(*) FROM expense.wallets WHERE user_id=$1) < 100`,
			user, w.Name, w.Kind, w.OpeningBalance)
	case "addCategory":
		k := c.Category
		return tx.Exec(ctx, `INSERT INTO expense.categories(user_id, name, kind, color)
			SELECT $1, $2, $3, $4 WHERE (SELECT count(*) FROM expense.categories WHERE user_id=$1) < 200`,
			user, k.Name, k.Kind, k.Color)
	case "addTransaction", "updateTransaction":
		t := c.Transaction
		args := []any{user, t.Kind, t.WalletID, t.ToWalletID, t.CategoryID, t.Date, t.Amount, t.Note}
		if c.Type == "addTransaction" {
			return tx.Exec(ctx, `INSERT INTO expense.transactions(user_id, kind, wallet_id, to_wallet_id, category_id, booked_on, amount, note)
				SELECT $1, $2, $3, nullif($4,'')::uuid, nullif($5,'')::uuid, $6::text::date, $7, $8
				WHERE (SELECT count(*) FROM expense.transactions WHERE user_id=$1) < 10000`, args...)
		}
		return tx.Exec(ctx, `UPDATE expense.transactions SET kind=$2, wallet_id=$3, to_wallet_id=nullif($4,'')::uuid,
			category_id=nullif($5,'')::uuid, booked_on=$6::text::date, amount=$7, note=$8
			WHERE user_id=$1 AND id=$9`, append(args, t.ID)...)
	case "deleteTransaction":
		return tx.Exec(ctx, "DELETE FROM expense.transactions WHERE user_id=$1 AND id=$2", user, c.ID)
	case "setBudget":
		b := c.Budget
		return tx.Exec(ctx, `INSERT INTO expense.budgets(user_id, month, category_id, amount)
			SELECT $1, $2::text::date, $3, $4
			WHERE (SELECT count(*) FROM expense.budgets WHERE user_id=$1) < 2400
			   OR EXISTS (SELECT 1 FROM expense.budgets WHERE user_id=$1 AND month=$2::text::date AND category_id=$3)
			ON CONFLICT (user_id, month, category_id) DO UPDATE SET amount=excluded.amount`,
			user, b.Month+"-01", b.CategoryID, b.Amount)
	}
	return pgconn.CommandTag{}, invalid("Unknown ledger command")
}
