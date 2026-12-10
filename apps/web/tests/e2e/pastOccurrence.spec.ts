import { DateTime } from "luxon";
import { test, expect } from "./fixtures";

test("past repeating task saves only its occurrence and keeps history editable", async ({
  page,
  auth,
}) => {
  const past = DateTime.fromISO(auth.today).minus({ days: 2 }).toISODate()!;
  await auth.send("/series", {
    task: { title: "Past recurring practice", scheduledDate: past },
    cadence: "daily",
  });
  const tasks = (await (await page.request.get("/api/v1/tasks")).json()).items;
  const selected = tasks.find(
    (task: { scheduledDate: string }) => task.scheduledDate === past,
  );
  expect(selected).toBeTruthy();
  await auth.send(
    `/tasks/${selected.id}`,
    {
      title: "Past occurrence target",
      scope: "one",
      expectedRevision: selected.revision,
    },
    "PATCH",
  );
  await page.getByRole("button", { name: "Tasks", exact: true }).click();
  await page.getByRole("button", { name: /^Past occurrence target/ }).click();
  await page.getByRole("button", { name: "Edit task", exact: true }).click();
  await expect(
    page.getByText("Repeating task · Past occurrence"),
  ).toBeVisible();
  await expect(page.getByLabel("Repeat", { exact: true })).toHaveAttribute(
    "readonly",
    "",
  );
  await expect(page.getByLabel("Repeat", { exact: true })).toHaveValue(
    "Every day",
  );
  await page.getByLabel("Task title").fill("Revised past practice");
  const saved = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" &&
      request.url().endsWith(`/tasks/${selected.id}`),
  );
  await page
    .getByRole("button", { name: "Save this occurrence", exact: true })
    .click();
  expect((await saved).postDataJSON().scope).toBe("one");
  await expect(page.getByLabel("Task title")).toBeHidden();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const detail = await (
    await page.request.get(`/api/v1/tasks/${selected.id}`)
  ).json();
  expect(detail.title).toBe("Revised past practice");
  const day = await (
    await page.request.get(`/api/v1/reports/days/${past}`)
  ).json();
  expect(
    day.entries.some(
      (entry: { task: { id: string; title: string } }) =>
        entry.task.id === selected.id &&
        entry.task.title === "Revised past practice",
    ),
  ).toBeTruthy();
  const sibling = await (
    await page.request.get(
      `/api/v1/tasks/${tasks.find((task: { id: string }) => task.id !== selected.id).id}`,
    )
  ).json();
  expect(sibling.title).toBe("Past recurring practice");
});
