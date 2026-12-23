import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ApiError } from "@digitalhome/api-client";
import { FinanceWorkspace } from "./FinanceWorkspace";
import { localDate, type Ledger, type LedgerRequest } from "./finance";
import { storageKey } from "./ledger";

const date = localDate();
const ledger: Ledger = {
  revision: 4,
  wallets: [
    { id: "cash", name: "Tiền mặt", kind: "cash", openingBalance: 100000 },
    { id: "bank", name: "Ngân hàng", kind: "bank", openingBalance: 0 },
  ],
  categories: [
    { id: "food", name: "Ăn uống", kind: "expense", color: "#cc9988" },
    { id: "salary", name: "Lương", kind: "income", color: "#228866" },
  ],
  transactions: [],
  budgets: [],
};

const entry: Ledger["transactions"][number] = {
  kind: "expense",
  walletId: "cash",
  categoryId: "food",
  id: "meal",
  date,
  amount: 62000,
  note: "Bữa trưa",
};

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
afterEach(() => localStorage.clear());

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
async function ready() {
  await screen.findByRole("heading", { name: "Tổng quan" });
}

it("reuses the original owner, payload and key when retrying an uncertain transfer", async () => {
  const transaction = {
    kind: "transfer" as const,
    walletId: "cash",
    toWalletId: "bank",
    date,
    amount: 42000,
    note: "Gửi tiết kiệm",
  };
  const request = vi
    .fn<LedgerRequest>()
    .mockResolvedValueOnce(ledger)
    .mockRejectedValueOnce(new TypeError("Offline"))
    .mockResolvedValueOnce({
      ...ledger,
      revision: 5,
      transactions: [{ ...transaction, id: "t" }],
    });
  localStorage.setItem(storageKey, "[]");
  render(<FinanceWorkspace owner="alice" request={request} />);
  await ready();
  click("Thêm giao dịch");
  change("Loại giao dịch", "transfer");
  expect(screen.queryByLabelText("Danh mục")).toBeNull();
  change("Số tiền (₫)", "1.2");
  click("Lưu giao dịch");
  expect(screen.getByRole("alert")).toHaveTextContent("nguyên dương");
  change("Số tiền (₫)", "42000");
  change("Ghi chú", transaction.note);
  click("Lưu giao dịch");
  await screen.findByRole("button", { name: "Thử lại" });
  expect(screen.getByLabelText("Số tiền (₫)")).toBeDisabled();
  click("Thử lại");
  await screen.findByText(transaction.note);
  expect(request.mock.calls[1]).toEqual([
    "/expenses",
    {
      method: "POST",
      owner: "alice",
      key: expect.any(String),
      body: {
        ownerId: "alice",
        revision: 4,
        type: "addTransaction",
        transaction,
      },
    },
  ]);
  expect(request.mock.calls[2]).toEqual(request.mock.calls[1]);
  expect(screen.getByLabelText("Số dư cuối tháng")).toHaveTextContent(
    "100.000 ₫",
  );
  expect(screen.getByLabelText("Tổng chi")).toHaveTextContent("0 ₫");
  expect(localStorage.getItem(storageKey)).toBe("[]");
});

it("keeps conflicts visible and reloads without overwriting a newer revision", async () => {
  const request = vi
    .fn<LedgerRequest>()
    .mockResolvedValueOnce({ ...ledger, transactions: [entry] })
    .mockRejectedValueOnce(new ApiError(409, "Conflict", "revision_conflict"))
    .mockResolvedValueOnce({ ...ledger, revision: 5 });
  render(<FinanceWorkspace owner="alice" request={request} />);
  await ready();
  click("Sửa Bữa trưa");
  change("Số tiền (₫)", "70000");
  click("Lưu giao dịch");
  expect(await screen.findByRole("alert")).toHaveTextContent("Sổ đã thay đổi");
  expect(request.mock.calls[1]?.[1]?.body).toEqual({
    type: "updateTransaction",
    ownerId: "alice",
    revision: 4,
    transaction: { ...entry, amount: 70000 },
  });
  click("Đóng");
  await waitFor(() => expect(screen.queryByText("Bữa trưa")).toBeNull());
  expect(request).toHaveBeenCalledTimes(3);
});

it("sets an expense-only monthly budget, shows overspending and drops the previous account immediately", async () => {
  const budget = { month: date.slice(0, 7), amount: 50000, categoryId: "food" };
  const request = vi
    .fn<LedgerRequest>()
    .mockResolvedValueOnce({ ...ledger, transactions: [entry] })
    .mockResolvedValueOnce({
      ...ledger,
      revision: 5,
      transactions: [entry],
      budgets: [budget],
    })
    .mockRejectedValueOnce(new TypeError("Offline"));
  const view = render(<FinanceWorkspace owner="alice" request={request} />);
  await ready();
  click("Ngân sách");
  click("Đặt ngân sách");
  expect(
    within(screen.getByRole("dialog")).queryByRole("option", { name: "Lương" }),
  ).toBeNull();
  change("Hạn mức (₫)", "50000");
  click("Lưu ngân sách");
  await screen.findByText(/Vượt 12\.000/);
  expect(request.mock.calls[1]?.[1]?.body).toEqual({
    type: "setBudget",
    ownerId: "alice",
    revision: 4,
    budget,
  });
  click("Sửa hạn mức Ăn uống");
  view.rerender(<FinanceWorkspace owner="bob" request={request} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText(/Vượt 12\.000/)).toBeNull();
  await screen.findByRole("alert");
  expect(request.mock.calls[2]?.[1]?.owner).toBe("bob");
});

it("creates a wallet and a colored category, then uses both to record income", async () => {
  const wallet = {
    kind: "ewallet" as const,
    name: "Ví gia đình",
    openingBalance: 1000,
  };
  const category = {
    kind: "income" as const,
    name: "Lãi tiết kiệm",
    color: "#115599",
  };
  const withWallet = {
    ...ledger,
    revision: 5,
    wallets: [...ledger.wallets, { ...wallet, id: "new-wallet" }],
  };
  const withCategory = {
    ...withWallet,
    revision: 6,
    categories: [...ledger.categories, { ...category, id: "interest" }],
  };
  const transaction = {
    kind: "income" as const,
    walletId: "new-wallet",
    categoryId: "interest",
    date,
    amount: 16000,
    note: "Tiền lãi",
  };
  const request = vi
    .fn<LedgerRequest>()
    .mockResolvedValueOnce(ledger)
    .mockResolvedValueOnce(withWallet)
    .mockResolvedValueOnce(withCategory)
    .mockResolvedValueOnce({
      ...withCategory,
      revision: 7,
      transactions: [{ ...transaction, id: "t" }],
    });
  render(<FinanceWorkspace owner="alice" request={request} />);
  await ready();
  click("Ví và danh mục");
  click("Thêm ví");
  change("Tên ví", " Tiền mặt ");
  click("Lưu ví");
  expect(screen.getByRole("alert")).toHaveTextContent("Tên ví đã được dùng");
  change("Tên ví", wallet.name);
  change("Loại ví", wallet.kind);
  change("Số dư ban đầu (₫)", String(wallet.openingBalance));
  click("Lưu ví");
  await screen.findByText(wallet.name);
  click("Thêm danh mục");
  change("Tên danh mục", category.name);
  change("Loại danh mục", category.kind);
  change("Màu danh mục", category.color);
  click("Lưu danh mục");
  await screen.findByText(category.name);
  click("Thêm giao dịch");
  change("Loại giao dịch", "income");
  change("Ví", "new-wallet");
  change("Danh mục", "interest");
  change("Số tiền (₫)", String(transaction.amount));
  change("Ghi chú", transaction.note);
  click("Lưu giao dịch");
  await screen.findByText(transaction.note);
  expect(
    request.mock.calls.slice(1).map(([, options]) => options.body),
  ).toEqual([
    { ownerId: "alice", revision: 4, type: "addWallet", wallet },
    { ownerId: "alice", revision: 5, type: "addCategory", category },
    { ownerId: "alice", revision: 6, type: "addTransaction", transaction },
  ]);
  expect(screen.getByLabelText("Tổng thu")).toHaveTextContent("16.000 ₫");
  expect(screen.getByLabelText("Số dư cuối tháng")).toHaveTextContent(
    "117.000 ₫",
  );
  click("Báo cáo");
  expect(screen.getByRole("table", { name: "Biến động số dư" })).toBeVisible();
  expect(screen.getByText(category.name)).toBeVisible();
});
