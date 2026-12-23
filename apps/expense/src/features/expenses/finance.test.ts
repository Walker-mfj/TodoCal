import { describe, expect, it } from "vitest";
import { reportFor, shiftMonth, type Ledger } from "./finance";

describe("personal VND reports", () => {
  const ledger: Ledger = {
    revision: 9,
    wallets: [
      { id: "a", kind: "cash", name: "A", openingBalance: 1000 },
      { id: "b", kind: "bank", name: "B", openingBalance: 0 },
    ],
    categories: [
      { id: "food", kind: "expense", name: "Ăn uống", color: "#446688" },
      { id: "pay", kind: "income", name: "Lương", color: "#226644" },
    ],
    transactions: [
      {
        id: "t1",
        kind: "income",
        walletId: "a",
        categoryId: "pay",
        date: "2025-12-31",
        amount: 12000,
        note: "",
      },
      {
        id: "t2",
        kind: "expense",
        walletId: "a",
        categoryId: "food",
        date: "2026-01-03",
        amount: 2500,
        note: "",
      },
      {
        id: "t3",
        kind: "transfer",
        walletId: "a",
        toWalletId: "b",
        date: "2026-01-02",
        amount: 1000,
        note: "",
      },
      {
        id: "t4",
        kind: "income",
        walletId: "b",
        categoryId: "pay",
        date: "2026-01-01",
        amount: 15000,
        note: "",
      },
      {
        id: "t5",
        kind: "expense",
        walletId: "b",
        categoryId: "food",
        date: "2026-02-01",
        amount: 4000,
        note: "",
      },
    ],
    budgets: [
      { month: "2026-01", categoryId: "food", amount: 2000 },
      { month: "2026-02", categoryId: "food", amount: 5000 },
    ],
  };
  it("includes earlier balances but excludes later dates and transfers from cash flows", () => {
    const january = reportFor(ledger, "2026-01");
    expect(january.balances).toEqual(
      new Map([
        ["a", 9500n],
        ["b", 16000n],
      ]),
    );
    expect(january.balance).toBe(25500n);
    expect(january.income).toBe(15000n);
    expect(january.expense).toBe(2500n);
    expect(january.transactions.map((t) => t.id)).toEqual(["t2", "t3", "t4"]);
    expect(january.categories.map((c) => [c.id, c.amount])).toEqual([
      ["pay", 15000n],
      ["food", 2500n],
    ]);
    expect(january.budgets).toEqual([
      { month: "2026-01", categoryId: "food", amount: 2000, spent: 2500n },
    ]);
    expect(january.trend.slice(-2)).toEqual([
      { month: "2025-12", income: 12000n, expense: 0n },
      { month: "2026-01", income: 15000n, expense: 2500n },
    ]);
    expect(shiftMonth("0001-01", -1)).toBe("");
    expect(shiftMonth("9999-12", 1)).toBe("");
  });

  it("preserves integer precision across wallet and category totals", () => {
    const transactions = [Number.MAX_SAFE_INTEGER, 2].map((amount, index) => ({
      id: String(index),
      kind: "income" as const,
      walletId: "a",
      date: "2026-01-02",
      amount,
      categoryId: "pay",
      note: "",
    }));
    const report = reportFor({ ...ledger, transactions }, "2026-01");
    expect(report.balance).toBe(9007199254741993n);
    expect(report.income).toBe(9007199254740993n);
    expect(report.categories[0]?.amount).toBe(report.income);
  });
});
