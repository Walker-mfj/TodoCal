import { expect, it, vi } from "vitest";
import { subscribeToFocusAndVisibility } from "./focusAndVisibility";

it("leaves initial refresh and hidden-tab policy to the caller and removes both listeners", () => {
  const refresh = vi.fn();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("hidden");
  const unsubscribe = subscribeToFocusAndVisibility(refresh);
  try {
    expect(refresh).not.toHaveBeenCalled();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledOnce();
    visibility.mockReturnValue("visible");
    window.dispatchEvent(new Event("focus"));
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    visibility.mockRestore();
  }
  window.dispatchEvent(new Event("focus"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(refresh).toHaveBeenCalledTimes(2);
});
