import { test, expect } from "@playwright/test";
import { renderToStaticMarkup } from "react-dom/server";
import { layoutComponent, layoutStyles } from "./layoutStyles";

test("form controls preserve keyboard focus and native select roles", async ({
  page,
  browserName,
}) => {
  // macOS WebKit includes checkboxes in keyboard traversal with Option-Tab.
  const tab =
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab";
  const { Input } = await layoutComponent<
    typeof import("@digitalhome/ui/Input")
  >("/packages/ui/src/components/Input/index.tsx");
  const { Select } = await layoutComponent<
    typeof import("@digitalhome/ui/Select")
  >("/packages/ui/src/components/Select/index.tsx");
  const { TextArea } = await layoutComponent<
    typeof import("@digitalhome/ui/TextArea")
  >("/packages/ui/src/components/TextArea/index.tsx");
  const { Checkbox } = await layoutComponent<
    typeof import("@digitalhome/ui/Checkbox")
  >("/packages/ui/src/components/Checkbox/index.tsx");
  const markup = renderToStaticMarkup(
    <form>
      <Input aria-label="Title" aria-invalid="true" />
      <Select aria-label="Priority" aria-invalid="true">
        <option>High</option>
      </Select>
      <TextArea aria-label="Description" aria-invalid="true" />
      <Checkbox aria-label="Sound" aria-invalid="true" />
      <Select aria-label="Multiple" multiple size={5}>
        <option>High</option>
      </Select>
      <Select aria-label="Sized" size={3}>
        <option>High</option>
      </Select>
      <Select aria-label="Single row" size={1}>
        <option>High</option>
      </Select>
    </form>,
  );
  const styles = layoutStyles(
    "../../packages/ui/src/components/Input/index.module.css",
    "../../packages/ui/src/components/Select/index.module.css",
    "../../packages/ui/src/components/TextArea/index.module.css",
    "../../packages/ui/src/components/Checkbox/index.module.css",
  );
  for (const mode of ["light", "dark"]) {
    await page.setContent(
      `<html data-mode="${mode}"><head><style>${styles}</style></head><body>${markup}</body></html>`,
    );
    const controls = [
      page.getByRole("textbox", { name: "Title" }),
      page.getByRole("combobox", { name: "Priority" }),
      page.getByRole("textbox", { name: "Description" }),
      page.getByRole("checkbox", { name: "Sound" }),
    ];
    for (const control of controls) {
      await page.keyboard.press(tab);
      await expect(control).toBeFocused();
    }
    const single = page.getByRole("combobox", { name: "Single row" });
    await expect(single).toHaveAttribute("size", "1");
    for (const name of ["Multiple", "Sized"]) {
      const listbox = page.getByRole("listbox", { name });
      await expect(listbox).toBeVisible();
    }
  }
});
