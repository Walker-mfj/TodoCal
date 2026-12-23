import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { localDate, type Ledger } from "./finance";
import { BudgetNotices } from "./BudgetNotices";
afterEach(() => vi.unstubAllGlobals());
function sample(amount: number): Ledger {
  const date = localDate();
  return {
    revision: 1,
    wallets: [],
    categories: [],
    transactions: [
      {
        id: "t",
        kind: "expense",
        categoryId: "c",
        amount,
        walletId: "w",
        date,
        note: "Private item",
      },
    ],
    budgets: [{ month: date.slice(0, 7), categoryId: "c", amount: 50000 }],
  };
}
it("only notifies when a limit is crossed after opt-in and keeps amounts private", async () => {
  const record = vi.fn();
  class Notice {
    static requestPermission = vi.fn(async () => "granted");
    constructor(title: string, options: NotificationOptions) {
      record(title, options);
    }
  }
  vi.stubGlobal("Notification", Notice);
  const mount = (amount: number) => (
    <BudgetNotices ledger={sample(amount)} integrated={false} />
  );
  const app = render(mount(40000));
  expect(Notice.requestPermission).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText("Tắt thông báo ngân sách");
  app.rerender(mount(50000));
  await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
  app.rerender(mount(61000));
  expect(record).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(record.mock.calls)).not.toMatch(
    /50000|61000|Private item/,
  );
});
it("keeps the visible warning when device notifications are denied", async () => {
  vi.stubGlobal("Notification", { requestPermission: async () => "denied" });
  render(<BudgetNotices ledger={sample(80000)} integrated={false} />);
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText(/Không thể gửi thông báo/);
  expect(screen.getByText(/Đã chạm hạn mức/)).toBeVisible();
});
