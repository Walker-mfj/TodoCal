import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useState } from "react";
import { TimezonePicker } from "./timezonePicker";

it("preserves the device identifier for server fallback and searches equivalent aliases", () => {
  const resolved = Intl.DateTimeFormat().resolvedOptions();
  const spy = vi
    .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
    .mockReturnValue({ ...resolved, timeZone: "Asia/Saigon" });
  const change = vi.fn();
  try {
    function Picker() {
      const [value, setValue] = useState("UTC");
      return (
        <TimezonePicker
          value={value}
          onChange={(zone) => {
            change(zone);
            setValue(zone);
          }}
        />
      );
    }
    render(<Picker />);
    fireEvent.click(
      screen.getByRole("button", { name: "Use device timezone" }),
    );
    expect(change).toHaveBeenCalledWith("Asia/Saigon");
    const input = screen.getByRole("combobox");
    expect(input).toHaveValue("Asia/Ho_Chi_Minh");
    expect(screen.queryByText(/Asia\/Saigon.*→/)).not.toBeInTheDocument();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "saigon" } });
    expect(
      screen.queryByRole("option", { name: "Asia/Saigon" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Asia/Ho_Chi_Minh" }));
    expect(change).toHaveBeenLastCalledWith("Asia/Saigon");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "other" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("Asia/Ho_Chi_Minh");
  } finally {
    spy.mockRestore();
  }
});

it.each(["Asia/Kuala_Lumpur", "Europe/Amsterdam", "Atlantic/Reykjavik"])(
  "keeps %s selectable without changing the saved identifier",
  (zone) => {
    const change = vi.fn();
    render(<TimezonePicker value={zone} onChange={change} />);
    const input = screen.getByRole("combobox");
    expect(input).toHaveValue(zone);
    expect(change).not.toHaveBeenCalled();
    fireEvent.focus(input);
    fireEvent.click(screen.getByRole("option", { name: zone }));
    expect(change).toHaveBeenCalledWith(zone);
  },
);
