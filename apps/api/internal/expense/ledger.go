// Package expense manages a personal VND ledger. Every operation runs in the
// shared account transaction, after the platform has locked the user row.
package expense

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

type Ledger struct {
	Revision     int64         `json:"revision"`
	Wallets      []Wallet      `json:"wallets"`
	Categories   []Category    `json:"categories"`
	Transactions []Transaction `json:"transactions"`
	Budgets      []Budget      `json:"budgets"`
}

type Wallet struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Kind           string `json:"kind"`
	OpeningBalance *int64 `json:"openingBalance"`
}

type Category struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Color string `json:"color"`
}

type Transaction struct {
	ID         string  `json:"id"`
	Kind       string  `json:"kind"`
	WalletID   string  `json:"walletId"`
	ToWalletID string  `json:"toWalletId,omitempty"`
	CategoryID string  `json:"categoryId,omitempty"`
	Date       string  `json:"date"`
	Amount     int64   `json:"amount"`
	Note       *string `json:"note"`
}

type Budget struct {
	Month      string `json:"month"`
	CategoryID string `json:"categoryId"`
	Amount     int64  `json:"amount"`
}

// Create defaults only when the user first opens Expense. Creating a TodoCal
// account does not provision any financial data.
func revision(ctx context.Context, tx pgx.Tx, user string) (int64, error) {
	var rev int64
	err := tx.QueryRow(ctx, "SELECT revision FROM expense.ledgers WHERE user_id=$1", user).Scan(&rev)
	if !errors.Is(err, pgx.ErrNoRows) {
		return rev, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO expense.ledgers(user_id) VALUES ($1)", user); err != nil {
		return 0, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO expense.wallets(user_id, name, kind) VALUES
		($1,'Tiền mặt','cash'),($1,'Ngân hàng','bank'),($1,'Ví điện tử','ewallet')`, user); err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO expense.categories(user_id, name, kind, color) VALUES
		($1,'Ăn uống','expense','#db682f'),($1,'Đi lại','expense','#376dc6'),
		($1,'Mua sắm','expense','#895cc7'),($1,'Nhà ở','expense','#1f9396'),
		($1,'Sức khỏe','expense','#cb4056'),($1,'Giải trí','expense','#b78218'),
		($1,'Khác','expense','#637486'),($1,'Lương','income','#238456'),
		($1,'Thu khác','income','#358c85')`, user)
	return 0, err
}

func rows[T any](ctx context.Context, tx pgx.Tx, user, sql string) ([]T, error) {
	result, err := tx.Query(ctx, sql, user)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(result, pgx.RowToStructByPos[T])
}

// Snapshot returns complete, ordered collections. Size limits apply when
// inserting rows, so reports never silently omit older transactions.
func Snapshot(ctx context.Context, tx pgx.Tx, user string) (Ledger, error) {
	var l Ledger
	var err error
	if l.Revision, err = revision(ctx, tx, user); err != nil {
		return Ledger{}, err
	}
	if l.Wallets, err = rows[Wallet](ctx, tx, user, `SELECT id::text, name, kind, opening_balance
		FROM expense.wallets WHERE user_id=$1 ORDER BY position`); err != nil {
		return Ledger{}, err
	}
	if l.Categories, err = rows[Category](ctx, tx, user, `SELECT id::text, name, kind, color
		FROM expense.categories WHERE user_id=$1 ORDER BY position`); err != nil {
		return Ledger{}, err
	}
	if l.Transactions, err = rows[Transaction](ctx, tx, user, `SELECT id::text, kind, wallet_id::text,
		coalesce(to_wallet_id::text,''), coalesce(category_id::text,''), to_char(booked_on,'YYYY-MM-DD'), amount, note
		FROM expense.transactions WHERE user_id=$1 ORDER BY booked_on DESC, position DESC`); err != nil {
		return Ledger{}, err
	}
	l.Budgets, err = rows[Budget](ctx, tx, user, `SELECT to_char(month,'YYYY-MM'), category_id::text, amount
		FROM expense.budgets WHERE user_id=$1 ORDER BY month DESC, category_id`)
	return l, err
}
