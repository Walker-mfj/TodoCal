import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TimezonePicker } from "./timezonePicker";

it("normalizes device aliases and still finds their canonical option by the old name", () => {
  const resolved = Intl.DateTimeFormat().resolvedOptions();
  const spy = vi
    .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
    .mockReturnValue({ ...resolved, timeZone: "Asia/Saigon" });
  const change = vi.fn();
  try {
    render(<TimezonePicker value="UTC" onChange={change} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Use device timezone" }),
    );
    expect(change).toHaveBeenCalledWith("Asia/Ho_Chi_Minh");
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "saigon" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.click(screen.getByRole("option", { name: "Asia/Ho_Chi_Minh" }));
    expect(change).toHaveBeenLastCalledWith("Asia/Ho_Chi_Minh");
  } finally {
    spy.mockRestore();
  }
});
