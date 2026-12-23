import { expect, test } from "@playwright/test";

test("save a local expense, reload, filter by month and confirm deletion", async ({
  page,
}, info) => {
  // This journey exercises only the isolated browser ledger.
  await page.route("**/api/v1/**", (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Mở sổ trên thiết bị" }).click();
  const amount = page.getByLabel("Số tiền (₫)");
  const month = page.getByLabel("Tháng hiển thị");
  const total = page.getByLabel("Tổng chi", { exact: true });
  await expect(amount).toBeVisible();
  const current = await month.inputValue();
  const other = current === "2025-01" ? "2025-02" : "2025-01";
  await amount.fill("45000");
  await page.getByLabel("Danh mục").selectOption("Đi lại");
  await page.getByLabel("Ngày chi").fill(other + "-03");
  await page.getByLabel("Ghi chú").fill("Vé xe");
  await page.getByRole("button", { name: "Lưu khoản chi" }).click();
  await expect(month).toHaveValue(other);
  await expect(total).toHaveText(/45\.000\s*₫/);
  await page.screenshot({
    path: info.outputPath("ledger.png"),
    fullPage: true,
  });

  await page.reload();
  await page.getByRole("button", { name: "Mở sổ trên thiết bị" }).click();
  await expect(month).toHaveValue(current);
  await expect(page.getByText("Vé xe")).toHaveCount(0);
  await month.selectOption(other);
  await expect(page.getByText("Vé xe")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole("button", { name: "Xóa Vé xe" }).click();
  await expect(page.getByText("Xóa khoản chi này?")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("confirm-mobile.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Xác nhận xóa" }).click();
  await expect(total).toHaveText(/^0\s*₫/);
  await page.reload();
  await page.getByRole("button", { name: "Mở sổ trên thiết bị" }).click();
  await expect(month).toHaveValue(current);
  await expect(month.locator("option")).toHaveCount(1);
});
