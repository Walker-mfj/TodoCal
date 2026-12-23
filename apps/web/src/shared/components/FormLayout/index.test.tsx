import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Button } from "../Button";
import { FormField } from "../FormField";
import { Input } from "../Input";
import { ValidatedForm } from "../ValidatedForm";
import { FormSection, FormRow, FieldGroup } from "./index";

it("keeps native sections, groups and field descriptions through validation", () => {
  const row = createRef<HTMLDivElement>();
  render(
    <ValidatedForm>
      <FormSection aria-labelledby="limits">
        <h3 id="limits">Limits</h3>
        <FieldGroup aria-label="Amounts" role="group">
          <FormRow className="limits" ref={row}>
            <FormField label="Amount" hint="Whole numbers only.">
              <Input name="amount" required />
            </FormField>
          </FormRow>
        </FieldGroup>
      </FormSection>
      <Button>Save</Button>
    </ValidatedForm>,
  );
  const section = screen.getByRole("region", { name: "Limits" });
  const group = screen.getByRole("group", { name: "Amounts" });
  expect(section).toContainElement(group);
  expect(group).toContainElement(row.current);
  expect(row.current).toHaveClass("form-row", "limits");
  const input = screen.getByRole("textbox", { name: "Amount" });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(input).toHaveFocus();
  expect(input).toHaveAccessibleDescription(
    "Whole numbers only. Amount is required.",
  );
  fireEvent.input(input, { target: { value: "10" } });
  expect(input).toHaveAccessibleDescription("Whole numbers only.");
});
