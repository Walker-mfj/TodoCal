package expense

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestExpenseCommandValidation(t *testing.T) {
	owner, wallet, category := uuid.NewString(), uuid.NewString(), uuid.NewString()
	tx := func() map[string]any {
		return map[string]any{"kind": "expense", "walletId": wallet, "categoryId": category, "date": "2024-02-29", "amount": maxAmount, "note": ""}
	}
	parseTx := func(data map[string]any) error {
		t.Helper()
		raw, err := json.Marshal(map[string]any{"ownerId": owner, "revision": 0, "type": "addTransaction", "transaction": data})
		if err != nil {
			t.Fatal(err)
		}
		_, err = parse(raw, owner)
		return err
	}
	if err := parseTx(tx()); err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		field string
		bad   any
	}{
		{"amount", 0}, {"amount", -5}, {"amount", 45.5}, {"amount", "45"}, {"amount", maxAmount + 1},
		{"date", "2025-02-29"}, {"date", "0000-01-01"}, {"date", "2026-2-01"},
		{"kind", "unknown"}, {"walletId", "bad"}, {"categoryId", nil}, {"categoryId", uuid.Nil.String()},
		{"note", nil}, {"note", strings.Repeat("đ", 281)}, {"note", "\x00"}, {"id", wallet}, {"unknown", 1}, {"toWalletId", category},
	} {
		data := tx()
		data[tt.field] = tt.bad
		if parseTx(data) == nil {
			t.Errorf("accepted invalid %s=%v", tt.field, tt.bad)
		}
	}
	transfer := tx()
	transfer["kind"] = "transfer"
	transfer["toWalletId"] = uuid.NewString()
	if parseTx(transfer) == nil {
		t.Fatal("accepted transfer with category")
	}
	delete(transfer, "categoryId")
	if err := parseTx(transfer); err != nil {
		t.Fatal(err)
	}
	transfer["toWalletId"] = wallet
	if parseTx(transfer) == nil {
		t.Fatal("accepted self transfer")
	}
}

func TestExpenseCommandEnvelope(t *testing.T) {
	for _, input := range []string{
		`{"ownerId":"user","revision":0,"type":"unknown"}`,
		`{"ownerId":"user","revision":0,"type":"setBudget"}`,
		`{"ownerId":"user","revision":0,"type":"addWallet","wallet":{"name":"My wallet","kind":"cash"}}`,
		`{"ownerId":"user","revision":0,"type":"addWallet","wallet":{"name":"   ","kind":"cash","openingBalance":0}}`,
		`{"ownerId":"user","revision":0,"type":"addCategory","category":{"name":"X","kind":"income","color":"red"}}`,
		`{"ownerId":"user","revision":0,"type":"addCategory","category":{"name":"X","kind":"income","color":"#001234"},"budget":{}}`,
		`{"ownerId":"user","type":"addCategory","category":{"name":"X","kind":"income","color":"#001234"}}`,
		`{"ownerId":"user","revision":-1,"type":"addCategory","category":{"name":"X","kind":"income","color":"#001234"}}`,
		`{"ownerId":"user","revision":0,"type":"addCategory","category":{"name":"X","kind":"income","color":"#001234"}} {}`,
	} {
		if _, err := parse([]byte(input), "user"); err == nil {
			t.Errorf("accepted %s", input)
		}
	}
}
