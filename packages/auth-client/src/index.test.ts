import { expect, it, vi } from "vitest";
import { createApiClient } from "@digitalhome/api-client";
import { createAuthClient, withSessionLock } from "./index";
const { renewSession } = createAuthClient(
  createApiClient({ basePath: "/api/v1" }),
);
it("coalesces expired-session recovery and returns the renewed account", async () => {
  let valid = false,
    refreshes = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/auth/refresh")) {
      refreshes++;
      valid = true;
      return new Response("{}");
    }
    return valid
      ? new Response(
          JSON.stringify({ user: { id: "a" }, csrfToken: "new", settings: {} }),
        )
      : new Response("{}", { status: 401 });
  });
  const results = await Promise.all([renewSession(), renewSession()]);
  expect(refreshes).toBe(1);
  expect(results[0].user.id).toBe("a");
  expect(results[1].csrfToken).toBe("new");
});
it("does not refresh when another tab has already renewed the session", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(
        JSON.stringify({ user: { id: "a" }, csrfToken: "fresh", settings: {} }),
      ),
    );
  expect((await renewSession()).csrfToken).toBe("fresh");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("propagates idle expiry instead of looping", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 401 }));
  await expect(renewSession()).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("serializes account-changing requests behind an in-flight credential refresh", async () => {
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let renewed = false;
  const calls: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/auth/refresh")) {
      calls.push("refresh-start");
      await delayed;
      renewed = true;
      calls.push("refresh-cookie-written");
      return new Response("{}");
    }
    return renewed
      ? new Response(
          JSON.stringify({
            user: { id: "a" },
            csrfToken: "fresh",
            settings: {},
          }),
        )
      : new Response("{}", { status: 401 });
  });
  const renewing = renewSession();
  await vi.waitFor(() => expect(calls).toContain("refresh-start"));
  const login = withSessionLock(async () => {
    calls.push("login-cookie-written");
  });
  await Promise.resolve();
  expect(calls).not.toContain("login-cookie-written");
  release();
  await Promise.all([renewing, login]);
  expect(calls).toEqual([
    "refresh-start",
    "refresh-cookie-written",
    "login-cookie-written",
  ]);
});

const signedIn = {
  user: { id: "a", email: "a@example.test" },
  csrfToken: "old",
};
function credentials(owner: string) {
  return new Response(
    JSON.stringify({
      user: { id: owner, email: "me@example.test" },
      csrfToken: "new",
    }),
  );
}

it("renews a rejected CSRF token once and keeps command identity", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      new Response('{"error":{"code":"csrf"}}', { status: 403 }),
    )
    .mockResolvedValueOnce(credentials("a"))
    .mockResolvedValueOnce(
      new Response("{}", { headers: { "X-Account-ID": "a" } }),
    );
  const api = createAuthClient(createApiClient({ basePath: "/api/v1" }));
  await api.request(
    signedIn,
    "/expenses",
    { method: "POST", key: "same", body: {} },
    () => true,
    vi.fn(),
  );
  expect(fetch.mock.calls[2]?.[1]?.headers).toMatchObject({
    "X-CSRF-Token": "new",
    "Idempotency-Key": "same",
  });
});
it("never retries a command after changing accounts or an ambiguous server failure", async () => {
  const api = createAuthClient(createApiClient({ basePath: "/api/v1" }));
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response("{}", { status: 401 }))
    .mockResolvedValueOnce(credentials("b"))
    .mockResolvedValueOnce(new Response("{}", { status: 503 }));
  const run = () =>
    api.request(
      signedIn,
      "/expenses",
      { method: "POST", body: {} },
      () => true,
      vi.fn(),
    );
  await expect(run()).rejects.toMatchObject({ code: "account_changed" });
  await expect(run()).rejects.toMatchObject({ status: 503 });
  expect(fetch).toHaveBeenCalledTimes(3);
});
it("does not log out a replacement account", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(credentials("b"));
  await expect(
    createAuthClient(createApiClient({ basePath: "/api/v1" })).logout("a"),
  ).rejects.toMatchObject({ code: "account_changed" });
  expect(fetch).toHaveBeenCalledTimes(1);
});
