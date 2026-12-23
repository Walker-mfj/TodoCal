import type { RequestOptions } from "@digitalhome/api-client";
import type { components } from "../../shared/api/expenseTypes.generated";

type Schemas = components["schemas"];
export type Ledger = Schemas["Ledger"];
export type LedgerRequest = (
  path: "/expenses",
  options: RequestOptions,
) => Promise<Ledger>;
export type Transaction = Schemas["Transaction"];
export type Budget = Schemas["Budget"];
export type Command = Schemas["Command"];
export type Editor =
  | { type: "transaction"; entry?: Transaction }
  | { type: "delete"; entry: Transaction }
  | { type: "wallet" }
  | { type: "category" }
  | { type: "budget"; budget?: Budget };

export const walletKinds = {
  cash: "Tiền mặt",
  bank: "Ngân hàng",
  ewallet: "Ví điện tử",
};
export const directions = {
  expense: "Chi tiêu",
  income: "Thu nhập",
  transfer: "Chuyển ví",
};

const currency = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
});
export const money = (value: bigint | number) => currency.format(value);

export function localDate(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}

export function showMonth(month: string) {
  return month.slice(5) + "/" + month.slice(0, 4);
}

export function shiftMonth(month: string, offset: number) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999
    ? ""
    : date.toISOString().slice(0, 7);
}

export function selectableMonths(
  ledger: Ledger,
  selected: string,
  current: string,
) {
  const months = new Set([current, selected]);
  for (const entry of ledger.transactions) months.add(entry.date.slice(0, 7));
  for (const budget of ledger.budgets) months.add(budget.month);
  for (let delta = -11; delta <= 3; delta++) {
    const month = shiftMonth(current, delta);
    if (month) months.add(month);
  }
  return [...months]
    .sort()
    .reverse()
    .map((value) => ({
      value,
      label: "Tháng " + showMonth(value),
    }));
}

export function percentage(part: bigint, total: bigint) {
  if (!total) return 0;
  return Number((part * 1000n + total / 2n) / total) / 10;
}

// Only convert individual whole-VND amounts to BigInt. Monthly totals or
// combined balances may exceed the safe range for a JavaScript number.
export function reportFor(ledger: Ledger, month: string) {
  const balances = new Map(
    ledger.wallets.map((wallet) => [wallet.id, BigInt(wallet.openingBalance)]),
  );
  const amounts = new Map<string, bigint>();
  const trend = Array.from({ length: 6 }, (_, i) => ({
    month: shiftMonth(month, i - 5),
    income: 0n,
    expense: 0n,
  })).filter((row) => row.month);
  const periods = new Map(trend.map((row) => [row.month, row]));
  const transactions: Transaction[] = [];

  for (const entry of ledger.transactions) {
    const period = entry.date.slice(0, 7);
    if (period > month) continue;
    const amount = BigInt(entry.amount);
    const balance = balances.get(entry.walletId) ?? 0n;
    balances.set(
      entry.walletId,
      entry.kind === "income" ? balance + amount : balance - amount,
    );
    if (period === month) transactions.push(entry);
    if (entry.kind === "transfer") {
      if (entry.toWalletId)
        balances.set(
          entry.toWalletId,
          (balances.get(entry.toWalletId) ?? 0n) + amount,
        );
      continue;
    }
    const row = periods.get(period);
    if (row) row[entry.kind] += amount;
    if (period === month && entry.categoryId) {
      amounts.set(
        entry.categoryId,
        (amounts.get(entry.categoryId) ?? 0n) + amount,
      );
    }
  }

  const categories = ledger.categories
    .map((category) => ({
      ...category,
      amount: amounts.get(category.id) ?? 0n,
    }))
    .sort((a, b) => (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0));
  const budgets = ledger.budgets
    .filter((budget) => budget.month === month)
    .map((budget) => ({
      ...budget,
      spent: amounts.get(budget.categoryId) ?? 0n,
    }));
  const current = periods.get(month);
  return {
    month,
    trend,
    income: current?.income ?? 0n,
    expense: current?.expense ?? 0n,
    balance: [...balances.values()].reduce((sum, value) => sum + value, 0n),
    balances,
    categories,
    budgets,
    transactions: transactions.sort((a, b) => b.date.localeCompare(a.date)),
  };
}

export type Report = ReturnType<typeof reportFor>;
