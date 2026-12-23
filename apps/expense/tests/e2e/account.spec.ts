import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("account ledger persists across logins and transfers do not inflate spending", async ({
  page,
}) => {
  test.skip(!process.env["E2E_BASE_URL"], "Requires the isolated Go test API");
  const email = randomUUID() + "@example.test";
  const password = "test-only-" + randomUUID();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const credentials = async () => {
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Mật khẩu", { exact: true }).fill(password);
  };
  await page.goto("/");
  await button("Tạo tài khoản").click();
  await credentials();
  await button("Tạo tài khoản").click();
  await expect(page.getByRole("heading", { name: "Tổng quan" })).toBeVisible();
  const add = async (kind: string, value: string, note: string) => {
    await button("Thêm giao dịch").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Loại giao dịch").selectOption(kind);
    await dialog.getByLabel("Số tiền (₫)").fill(value);
    await dialog.getByLabel("Ghi chú").fill(note);
    await button("Lưu giao dịch").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(note, { exact: true })).toBeVisible();
  };
  await add("income", "200000", "Tiền thưởng");
  await add("expense", "45000", "Vé tàu");
  await add("transfer", "30000", "Nạp ví");
  await expect(page.getByLabel("Tổng chi", { exact: true })).toHaveText(
    /45\.000/,
  );
  await expect(page.getByLabel("Số dư cuối tháng")).toHaveText(/155\.000/);
  await button("Đăng xuất").click();
  await credentials();
  await button("Đăng nhập").click();
  await expect(page.getByText("Vé tàu", { exact: true })).toBeVisible();
  await button("Xóa Vé tàu").click();
  await button("Xác nhận xóa").click();
  await expect(page.getByLabel("Tổng chi", { exact: true })).toHaveText(
    /^0\s*₫/,
  );
});
