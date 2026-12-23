import { test, expect } from "./fixtures";

test("sign in once, switch apps, receive budget warnings and sign out everywhere", async ({
  page,
  account,
  context,
}) => {
  test.skip(
    process.env["E2E_APP"] !== "ecosystem",
    "Requires both frontend servers",
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Account: " + account.email).click();
  const link = page.getByRole("link", { name: "Expense" });
  await expect(link).toHaveAttribute("href", "/expense");
  await link.click();
  await expect(page).toHaveURL(/\/expense$/);
  await expect(page.getByText(account.email, { exact: true })).toBeVisible();
  await button("Ngân sách").click();
  await button("Đặt ngân sách").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Hạn mức (₫)").fill("100000");
  await button("Lưu ngân sách").click();
  await expect(
    page.getByText(/Chi tiêu tháng này vẫn trong hạn mức/),
  ).toBeVisible();
  await button("Thêm giao dịch").click();
  await dialog.getByLabel("Số tiền (₫)").fill("125000");
  await dialog.getByLabel("Ghi chú").fill("Train ticket");
  await button("Lưu giao dịch").click();
  await expect(page.getByText(/Đã chạm hạn mức tháng này/)).toBeVisible();
  const other = await context.newPage();
  await other.goto("/expense");
  await expect(other.getByText("Train ticket", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "TodoCal" }).click();
  await expect(page.locator(".fc")).toBeVisible();
  await other.getByRole("button", { name: "Đăng xuất" }).click();
  await expect(
    other.getByRole("button", { name: "Đăng nhập", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create an account", exact: true }),
  ).toBeVisible();
  await expect(other.getByText("Train ticket", { exact: true })).toHaveCount(0);
});
