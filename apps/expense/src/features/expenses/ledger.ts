export const storageKey = "digitalhome:expense:v1";
export const categories = [
  "Ăn uống",
  "Đi lại",
  "Mua sắm",
  "Nhà ở",
  "Sức khỏe",
  "Giải trí",
  "Khác",
];

export type Expense = {
  id: string;
  category: string;
  date: string;
  amount: number;
  note: string;
};

export function parseAmount(input: string) {
  const amount = Number(input);
  return /^\d+$/.test(input.trim()) &&
    Number.isSafeInteger(amount) &&
    amount > 0
    ? amount
    : null;
}

export function validDate(date: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date >= "0001-01-01" &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
  );
}

export function parseLedger(raw: string | null): Expense[] | null {
  if (raw === null) return [];
  try {
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) return null;
    const ids = new Set<string>();
    for (const entry of entries) {
      if (
        !entry ||
        typeof entry.id !== "string" ||
        !entry.id ||
        ids.has(entry.id) ||
        !categories.includes(entry.category) ||
        typeof entry.note !== "string" ||
        !Number.isSafeInteger(entry.amount) ||
        entry.amount <= 0 ||
        typeof entry.date !== "string" ||
        !validDate(entry.date)
      )
        return null;
      ids.add(entry.id);
    }
    return entries;
  } catch {
    return null;
  }
}

export function expensesForMonth(entries: Expense[], month: string) {
  return entries
    .filter((entry) => entry.date.slice(0, 7) === month)
    .sort((a, b) => b.date.localeCompare(a.date));
}
