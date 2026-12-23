import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExpenseBook } from "./ExpenseBook";
import { storageKey } from "./ledger";

afterEach(() => localStorage.clear());

function submit(amount: string, date: string, note: string) {
  fireEvent.change(screen.getByLabelText("Số tiền (₫)"), {
    target: { value: amount },
  });
  fireEvent.change(screen.getByLabelText("Ngày chi"), {
    target: { value: date },
  });
  fireEvent.change(screen.getByLabelText("Ghi chú"), {
    target: { value: note },
  });
  fireEvent.click(screen.getByRole("button", { name: "Lưu khoản chi" }));
}

it("records local entries, filters by month and requires confirmation before deleting", () => {
  const view = render(<ExpenseBook />);
  submit("45000", "2025-01-02", "Bánh mì");
  submit("15000", "2025-01-03", "Cà phê");
  expect(screen.getByLabelText("Tổng chi")).toHaveTextContent("60.000 ₫");
  submit("70000", "2025-02-09", "Trái cây");
  expect(screen.queryByText("Bánh mì")).not.toBeInTheDocument();
  view.unmount();
  render(<ExpenseBook />);
  fireEvent.change(screen.getByLabelText("Tháng hiển thị"), {
    target: { value: "2025-01" },
  });
  expect(screen.getByText("Cà phê")).toBeVisible();
  const remove = screen.getByRole("button", { name: "Xóa Cà phê" });
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
  expect(screen.getByText("Cà phê")).toBeVisible();
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận xóa" }));
  expect(screen.queryByText("Cà phê")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Tổng chi")).toHaveTextContent("45.000 ₫");
  expect(localStorage.getItem(storageKey)).not.toContain("Cà phê");
});

it("keeps the draft and displays an error when an amount or write is invalid", () => {
  render(<ExpenseBook />);
  submit("1.5", "2025-01-01", "Bánh mì");
  expect(screen.getByRole("alert")).toHaveTextContent("số nguyên");
  expect(localStorage.getItem(storageKey)).toBeNull();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Quota");
  });
  submit("45000", "2025-01-01", "Bánh mì");
  expect(screen.getByRole("alert")).toHaveTextContent("Không thể lưu");
  expect(screen.getByLabelText("Ghi chú")).toHaveValue("Bánh mì");
  expect(localStorage.getItem(storageKey)).toBeNull();
});

it("protects existing data if a saved ledger cannot be read", () => {
  localStorage.setItem(storageKey, "[bad");
  render(<ExpenseBook />);
  expect(screen.getByRole("alert")).toHaveTextContent("Không thể đọc");
  expect(screen.queryByRole("button", { name: "Lưu khoản chi" })).toBeNull();
  expect(localStorage.getItem(storageKey)).toBe("[bad");
});
