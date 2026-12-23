import { afterEach, expect, it, vi } from "vitest";
import { restoreSession, startSessionRestore } from "./renewSession";
import { withSessionLock } from "@digitalhome/auth-client";

function setup() {
  const request = vi.fn((_name: string, action: () => Promise<unknown>) =>
    action(),
  );
  vi.stubGlobal("navigator", { locks: { request } });
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json({ user: { id: "later" } }))
    .mockResolvedValueOnce(Response.json({ user: { id: "initial" } }));
  return { request, fetch };
}

afterEach(() => {
  document.dispatchEvent(new Event("visibilitychange"));
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("hands off a locked initial read only once and never reuses it on refresh", async () => {
  const { request, fetch } = setup();
  startSessionRestore();
  startSessionRestore();
  expect((await restoreSession()).user.id).toBe("initial");
  expect(request).toHaveBeenCalledWith(
    "todocal-auth-refresh",
    expect.any(Function),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((await restoreSession()).user.id).toBe("later");
});

it("keeps a fast response inside the lock until the provider takes it", async () => {
  vi.useFakeTimers();
  setup();
  startSessionRestore();
  const change = vi.fn(async () => {});
  const login = withSessionLock(change);
  await vi.advanceTimersByTimeAsync(10);
  expect(change).not.toHaveBeenCalled();
  expect((await restoreSession()).user.id).toBe("initial");
  await login;
  expect(change).toHaveBeenCalledOnce();
});

it.each(["hidden", "timeout"])(
  "discards an unclaimed session on %s and releases other tabs",
  async (reason) => {
    vi.useFakeTimers();
    setup();
    startSessionRestore();
    const login = withSessionLock(async () => {});
    await vi.advanceTimersByTimeAsync(10);
    if (reason === "hidden")
      document.dispatchEvent(new Event("visibilitychange"));
    else await vi.advanceTimersByTimeAsync(150);
    await login;
    expect((await restoreSession()).user.id).toBe("later");
  },
);

it("leaves restoration to the provider without Web Locks", async () => {
  const { fetch } = setup();
  vi.stubGlobal("navigator", {});
  startSessionRestore();
  await withSessionLock(async () => {});
  expect(fetch).not.toHaveBeenCalled();
});
