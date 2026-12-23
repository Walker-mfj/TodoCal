import { expect, it } from "vitest";
import {
  parseLedger,
  parseAmount,
  expensesForMonth,
  type Expense,
} from "./ledger";

const entry: Expense = {
  id: "first",
  amount: 42000,
  category: "Ăn uống",
  date: "2024-02-29",
  note: "Bữa trưa",
};

it("accepts positive whole đồng without rounding user input", () => {
  expect(parseAmount(" 42000 ")).toBe(42000);
  for (const input of ["", "0", "-1", "1.5", "1e3", "9007199254740993"]) {
    expect(parseAmount(input)).toBeNull();
  }
});

it("distinguishes an empty ledger from corrupt or unsupported data", () => {
  expect(parseLedger(null)).toEqual([]);
  expect(parseLedger(JSON.stringify([entry]))).toEqual([entry]);
  for (const value of [
    "bad",
    "{}",
    "[null]",
    JSON.stringify([entry, entry]),
    JSON.stringify([{ ...entry, date: "2023-02-29" }]),
  ]) {
    expect(parseLedger(value)).toBeNull();
  }
});

it("filters by local calendar month and sorts without mutating saved entries", () => {
  const earlier = { ...entry, id: "earlier", date: "2024-02-01" };
  const march = { ...entry, id: "march", date: "2024-03-01" };
  const entries = [earlier, march, entry];
  expect(expensesForMonth(entries, "2024-02")).toEqual([entry, earlier]);
  expect(entries[0]).toBe(earlier);
});
