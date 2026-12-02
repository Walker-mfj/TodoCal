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

test("checkbox validation error occupies a separate row", async ({ page }) => {
  const { FormField } = await layoutComponent<
    typeof import("../../src/shared/components/formField/formField")
  >("/src/shared/components/formField/formField.tsx");
  const { Checkbox } = await layoutComponent<
    typeof import("../../src/shared/components/checkbox/checkbox")
  >("/src/shared/components/checkbox/checkbox.tsx");
  const caption = "Accept the terms and conditions before continuing";
  const message = `${caption} is required.`;
  const styles = layoutStyles(
    "src/shared/components/checkbox/checkbox.module.css",
    "src/shared/components/validatedForm/validatedForm.module.css",
  );
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const markup = renderToStaticMarkup(
      <form>
        <FormField label={caption} layout="checkbox">
          <Checkbox required />
        </FormField>
      </form>,
    );
    await page.setContent(
      `<html><head><style>${styles}</style></head><body>${markup}</body></html>`,
    );
    const checkbox = page.getByRole("checkbox", { name: caption });
    const label = page.locator("label");
    const text = label.locator("[data-form-field-label]");
    const before = (await checkbox.boundingBox())!;

    // The unit test exercises the real portal. Reproduce its DOM here to
    // verify computed layout with the production CSS and shared components.
    await checkbox.evaluate((field, message) => {
      const error = document.createElement("span");
      error.id = "validation-error";
      error.className = "error field-error";
      error.setAttribute("role", "alert");
      error.textContent = message;
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", error.id);
      field.parentElement!.append(error);
    }, message);
    const error = page.getByRole("alert");
    await expect(checkbox).toHaveAccessibleName(caption);
    await expect(checkbox).toHaveAccessibleDescription(message);
    await expect(error).toHaveCSS("flex-basis", "100%");

    const control = (await checkbox.boundingBox())!;
    const captionBox = (await text.boundingBox())!;
    const errorBox = (await error.boundingBox())!;
    const labelBox = (await label.boundingBox())!;
    expect(control.width).toBe(before.width);
    expect(captionBox.x).toBeGreaterThanOrEqual(control.x + control.width);
    expect(errorBox.y).toBeGreaterThanOrEqual(
      Math.max(control.y + control.height, captionBox.y + captionBox.height),
    );
    expect(Math.abs(errorBox.x - labelBox.x)).toBeLessThan(1);
    expect(Math.abs(errorBox.width - labelBox.width)).toBeLessThan(1);
  }
});
