import { test, expect } from "@playwright/test";
import { renderToStaticMarkup } from "react-dom/server";
import { layoutComponent, layoutStyles } from "./layoutStyles";

test("form controls preserve invalid focus and native listbox styling", async ({
  page,
}) => {
  const { Input } = await layoutComponent<
    typeof import("../../src/shared/components/input/input")
  >("/src/shared/components/input/input.tsx");
  const { Select } = await layoutComponent<
    typeof import("../../src/shared/components/select/select")
  >("/src/shared/components/select/select.tsx");
  const { TextArea } = await layoutComponent<
    typeof import("../../src/shared/components/textArea/textArea")
  >("/src/shared/components/textArea/textArea.tsx");
  const { Checkbox } = await layoutComponent<
    typeof import("../../src/shared/components/checkbox/checkbox")
  >("/src/shared/components/checkbox/checkbox.tsx");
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
    "src/shared/components/input/input.module.css",
    "src/shared/components/select/select.module.css",
    "src/shared/components/textArea/textArea.module.css",
    "src/shared/components/checkbox/checkbox.module.css",
  );
  for (const mode of ["light", "dark"]) {
    await page.setContent(
      `<html data-mode="${mode}"><head><style>${styles}</style></head><body>${markup}</body></html>`,
    );
    const invalidColor = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--color-invalid)";
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    const controls = [
      page.getByRole("textbox", { name: "Title" }),
      page.getByRole("combobox", { name: "Priority" }),
      page.getByRole("textbox", { name: "Description" }),
      page.getByRole("checkbox", { name: "Sound" }),
    ];
    for (const control of controls) {
      await page.keyboard.press("Tab");
      await expect(control).toBeFocused();
      await expect(control).toHaveCSS("outline-color", invalidColor);
    }
    const dropdown = controls[1];
    await expect(dropdown).toHaveCSS("appearance", "none");
    await expect(dropdown).toHaveCSS("padding-right", "36px");
    expect(
      await dropdown.evaluate(
        (el) => getComputedStyle(el.parentElement!, "::after").content,
      ),
    ).not.toBe("none");
    const single = page.getByRole("combobox", { name: "Single row" });
    await expect(single).toHaveAttribute("size", "1");
    await expect(single).toHaveCSS("appearance", "none");
    await expect(single).toHaveCSS("padding-right", "36px");
    expect(
      await single.evaluate(
        (el) => getComputedStyle(el.parentElement!, "::after").content,
      ),
    ).not.toBe("none");
    for (const name of ["Multiple", "Sized"]) {
      const listbox = page.getByRole("listbox", { name });
      await expect(listbox).not.toHaveCSS("appearance", "none");
      await expect(listbox).toHaveCSS("padding-right", "10px");
      expect(
        await listbox.evaluate(
          (el) => getComputedStyle(el.parentElement!, "::after").content,
        ),
      ).toBe("none");
    }
  }
});
