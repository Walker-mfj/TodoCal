package expense

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"focuscalendar/internal/models"

	"github.com/google/uuid"
)

// The JSON contract uses whole VND amounts exactly representable by both Go
// and browser clients. The client sums these individual amounts as BigInt.
const maxAmount = 1<<53 - 1

var color = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

type command struct {
	OwnerID     string       `json:"ownerId"`
	Revision    *int64       `json:"revision"`
	Type        string       `json:"type"`
	ID          string       `json:"id"`
	Wallet      *Wallet      `json:"wallet"`
	Category    *Category    `json:"category"`
	Transaction *Transaction `json:"transaction"`
	Budget      *Budget      `json:"budget"`
}

func invalid(message string) error {
	return &models.Fault{Code: "validation", Message: message}
}

func validID(s string) bool {
	id, err := uuid.Parse(s)
	return err == nil && id != uuid.Nil && id.String() == s
}

func validName(s string) bool {
	return s != "" && utf8.RuneCountInString(s) <= 60 && !strings.ContainsRune(s, 0)
}

func validDate(s string) bool {
	d, err := time.Parse(time.DateOnly, s)
	return err == nil && d.Year() > 0
}

func validAmount(n int64) bool {
	return n > 0 && n <= maxAmount
}

func (t Transaction) valid() bool {
	if !validID(t.WalletID) || !validAmount(t.Amount) || !validDate(t.Date) ||
		t.Note == nil || utf8.RuneCountInString(*t.Note) > 280 || strings.ContainsRune(*t.Note, 0) {
		return false
	}
	switch t.Kind {
	case "transfer":
		return t.CategoryID == "" && validID(t.ToWalletID) && t.ToWalletID != t.WalletID
	case "income", "expense":
		return t.ToWalletID == "" && validID(t.CategoryID)
	default:
		return false
	}
}

func parse(raw []byte, user string) (command, error) {
	var c command
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if !utf8.Valid(raw) || d.Decode(&c) != nil || !errors.Is(d.Decode(new(any)), io.EOF) ||
		c.Revision == nil || *c.Revision < 0 || *c.Revision > maxAmount {
		return command{}, invalid("Check the expense command and revision")
	}
	if c.OwnerID != user {
		return command{}, &models.Fault{Code: "unauthenticated", Message: "The signed-in account changed"}
	}
	if !c.valid() {
		return command{}, invalid("Check the expense command fields")
	}
	return c, nil
}

func (c command) valid() bool {
	// Exactly one payload is permitted for each command.
	if (c.Wallet != nil) != (c.Type == "addWallet") ||
		(c.Category != nil) != (c.Type == "addCategory") ||
		(c.Transaction != nil) != (c.Type == "addTransaction" || c.Type == "updateTransaction") ||
		(c.ID != "") != (c.Type == "deleteTransaction") ||
		(c.Budget != nil) != (c.Type == "setBudget") {
		return false
	}
	switch c.Type {
	case "addWallet":
		w := c.Wallet
		w.Name = strings.TrimSpace(w.Name)
		return w.ID == "" && validName(w.Name) && w.OpeningBalance != nil && *w.OpeningBalance >= 0 && *w.OpeningBalance <= maxAmount &&
			(w.Kind == "cash" || w.Kind == "bank" || w.Kind == "ewallet")
	case "addCategory":
		k := c.Category
		k.Name = strings.TrimSpace(k.Name)
		return k.ID == "" && validName(k.Name) && color.MatchString(k.Color) &&
			(k.Kind == "income" || k.Kind == "expense")
	case "addTransaction":
		return c.Transaction.ID == "" && c.Transaction.valid()
	case "updateTransaction":
		return validID(c.Transaction.ID) && c.Transaction.valid()
	case "deleteTransaction":
		return validID(c.ID)
	case "setBudget":
		b := c.Budget
		return validID(b.CategoryID) && validAmount(b.Amount) && validDate(b.Month+"-01")
	}
	return false
}
