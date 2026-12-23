package controllers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"focuscalendar/internal/expense"

	"github.com/google/uuid"
)

const expensesPath = "/api/v1/expenses"

func readLedger(t *testing.T, w *httptest.ResponseRecorder) expense.Ledger {
	t.Helper()
	if w.Code != 200 || w.Header().Get("X-Account-ID") == "" || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("bad response %d %s", w.Code, w.Body)
	}
	var ledger expense.Ledger
	if err := json.Unmarshal(w.Body.Bytes(), &ledger); err != nil {
		t.Fatal(err)
	}
	return ledger
}

func TestExpenseCommandsAndReplay(t *testing.T) {
	s, pool := testServer(t)
	cookie, csrf := register(t, s, "ledger@example.com")
	first := req(s, "GET", expensesPath, nil, cookie, "")
	owner := first.Header().Get("X-Account-ID")
	state := readLedger(t, first)
	if state.Revision != 0 || len(state.Wallets) != 3 || len(state.Categories) != 9 || state.Transactions == nil || state.Budgets == nil {
		t.Fatal("expected default wallets and categories with empty activity", state)
	}
	post := func(kind, payload string, input any) expense.Ledger {
		t.Helper()
		body := map[string]any{"ownerId": owner, "revision": state.Revision, "type": kind, payload: input}
		next := readLedger(t, command(s, "POST", expensesPath, body, cookie, csrf, uuid.NewString()))
		if next.Revision != state.Revision+1 {
			t.Fatal("revision not advanced once")
		}
		state = next
		return next
	}
	post("addWallet", "wallet", map[string]any{"kind": "bank", "name": " Bank 2 ", "openingBalance": 500000})
	bank := state.Wallets[3]
	if bank.Name != "Bank 2" || bank.OpeningBalance == nil || *bank.OpeningBalance != 500000 {
		t.Fatal("wallet did not round trip", bank)
	}
	post("addCategory", "category", map[string]any{"kind": "expense", "name": "Travel", "color": "#2f7099"})
	travel := state.Categories[9]
	if travel.Color != "#2f7099" {
		t.Fatal("category color did not round trip")
	}
	post("setBudget", "budget", expense.Budget{Month: "2026-12", CategoryID: travel.ID, Amount: 500000})
	post("setBudget", "budget", expense.Budget{Month: "2026-12", CategoryID: travel.ID, Amount: 400000})
	if len(state.Budgets) != 1 || state.Budgets[0].Amount != 400000 || state.Budgets[0].Month != "2026-12" {
		t.Fatal("expected a single updated budget")
	}

	key := uuid.NewString()
	body := map[string]any{"ownerId": owner, "revision": state.Revision, "type": "addTransaction", "transaction": map[string]any{
		"walletId": bank.ID, "categoryId": travel.ID, "date": "2026-12-01", "kind": "expense", "amount": 10000, "note": "Private note",
	}}
	add := func() *httptest.ResponseRecorder { return command(s, "POST", expensesPath, body, cookie, csrf, key) }
	state = readLedger(t, add())
	if len(state.Transactions) != 1 || state.Transactions[0].Date != "2026-12-01" || state.Transactions[0].Note == nil || *state.Transactions[0].Note != "Private note" {
		t.Fatal("transaction did not round trip")
	}
	if !reflect.DeepEqual(state, readLedger(t, add())) {
		t.Fatal("duplicate command changed ledger")
	}
	object(t, command(s, "POST", expensesPath, body, cookie, csrf, uuid.NewString()), 409)
	var receipt []byte
	if err := pool.QueryRow(t.Context(), "SELECT response_body FROM mutation_receipts WHERE user_id=$1 AND idempotency_key=$2", owner, key).Scan(&receipt); err != nil || string(receipt) != "5" {
		t.Fatal("receipt must contain only the new revision", err)
	}

	id := state.Transactions[0].ID
	post("updateTransaction", "transaction", map[string]any{"id": id, "walletId": bank.ID, "toWalletId": state.Wallets[0].ID, "kind": "transfer", "amount": 9007199254740991, "date": "2024-02-29", "note": ""})
	if len(state.Transactions) != 1 || state.Transactions[0].ToWalletID != state.Wallets[0].ID || state.Transactions[0].CategoryID != "" || state.Transactions[0].Amount != 9007199254740991 {
		t.Fatal("expected one atomic transfer")
	}
	post("deleteTransaction", "id", id)
	if len(state.Transactions) != 0 || !reflect.DeepEqual(state, readLedger(t, add())) {
		t.Fatal("late replay restored deleted transaction or stale snapshot")
	}
	body["revision"] = state.Revision
	object(t, add(), 409)
}

func TestExpenseAccessAndIsolation(t *testing.T) {
	s, _ := testServer(t)
	object(t, req(s, "GET", expensesPath, nil, nil, ""), 401)
	a, csrf := register(t, s, "alice@example.com")
	b, bCSRF := register(t, s, "bob@example.com")
	get := func(cookie *http.Cookie) *httptest.ResponseRecorder {
		return req(s, "GET", expensesPath, nil, cookie, "")
	}
	aliceResponse, bobResponse := get(a), get(b)
	alice, bob := readLedger(t, aliceResponse), readLedger(t, bobResponse)
	owner, other := aliceResponse.Header().Get("X-Account-ID"), bobResponse.Header().Get("X-Account-ID")
	income := map[string]any{"kind": "income", "walletId": alice.Wallets[0].ID, "categoryId": alice.Categories[7].ID, "amount": 1000, "date": "2025-04-15", "note": ""}
	input := map[string]any{"ownerId": owner, "revision": 0, "type": "addTransaction", "transaction": income}
	object(t, command(s, "POST", expensesPath, input, a, "", uuid.NewString()), 403)
	object(t, command(s, "POST", expensesPath, input, a, csrf, ""), 422)
	object(t, command(s, "POST", expensesPath, input, b, bCSRF, uuid.NewString()), 401)
	alice = readLedger(t, command(s, "POST", expensesPath, input, a, csrf, uuid.NewString()))
	if len(alice.Transactions) != 1 {
		t.Fatal("missing income transaction")
	}
	foreign := alice.Transactions[0].ID
	reject := func(kind, field string, data any, status int) {
		t.Helper()
		body := map[string]any{"ownerId": other, "revision": 0, "type": kind, field: data}
		object(t, command(s, "POST", expensesPath, body, b, bCSRF, uuid.NewString()), status)
	}
	reject("addTransaction", "transaction", income, 422)
	income["walletId"] = bob.Wallets[0].ID
	reject("addTransaction", "transaction", income, 422)
	income["categoryId"] = bob.Categories[0].ID
	reject("addTransaction", "transaction", income, 422)
	income["categoryId"] = bob.Categories[7].ID
	income["id"] = foreign
	reject("updateTransaction", "transaction", income, 404)
	reject("deleteTransaction", "id", foreign, 404)
	reject("setBudget", "budget", expense.Budget{Month: "2026-11", CategoryID: alice.Categories[0].ID, Amount: 500}, 422)
	reject("setBudget", "budget", expense.Budget{Month: "2026-11", CategoryID: bob.Categories[7].ID, Amount: 500}, 422)
	reject("addTransaction", "transaction", map[string]any{"kind": "transfer", "walletId": bob.Wallets[0].ID, "toWalletId": alice.Wallets[0].ID, "amount": 500, "date": "2026-11-01", "note": ""}, 422)
	if !reflect.DeepEqual(alice, readLedger(t, get(a))) || !reflect.DeepEqual(bob, readLedger(t, get(b))) {
		t.Fatal("invalid command changed a ledger")
	}
}

func TestExpenseConcurrentWritesAndCapacity(t *testing.T) {
	s, pool := testServer(t)
	cookie, csrf := register(t, s, "concurrent@example.com")
	first := req(s, "GET", expensesPath, nil, cookie, "")
	owner := first.Header().Get("X-Account-ID")
	state := readLedger(t, first)
	categoryID := state.Categories[0].ID
	budget := func(revision int64, month string, amount int64) map[string]any {
		return map[string]any{
			"ownerId": owner, "revision": revision, "type": "setBudget",
			"budget": expense.Budget{Month: month, CategoryID: categoryID, Amount: amount},
		}
	}
	results := make(chan int, 2)
	for _, amount := range []int64{100, 200} {
		go func() {
			results <- command(s, "POST", expensesPath, budget(0, "2026-02", amount), cookie, csrf, uuid.NewString()).Code
		}()
	}
	one, two := <-results, <-results
	if min(one, two) != 200 || max(one, two) != 409 {
		t.Fatalf("concurrent writes returned %d and %d", one, two)
	}
	state = readLedger(t, req(s, "GET", expensesPath, nil, cookie, ""))
	if state.Revision != 1 || len(state.Budgets) != 1 {
		t.Fatal("concurrent write changed the ledger more than once")
	}

	// Fill this synthetic account to capacity. Existing limits must still
	// be editable and no dropped rows may distort calculated reports.
	if _, err := pool.Exec(t.Context(), `INSERT INTO expense.budgets(user_id,category_id,month,amount)
		SELECT $1,$2,DATE '2100-01-01' + n * interval '1 month',1 FROM generate_series(0,2398) AS n`, owner, categoryID); err != nil {
		t.Fatal(err)
	}
	object(t, command(s, "POST", expensesPath, budget(1, "2026-03", 100), cookie, csrf, uuid.NewString()), 422)
	state = readLedger(t, command(s, "POST", expensesPath, budget(1, "2026-02", 300), cookie, csrf, uuid.NewString()))
	if state.Revision != 2 || len(state.Budgets) != 2400 || state.Budgets[2399].Amount != 300 {
		t.Fatal("could not update the oldest budget at capacity")
	}
}
