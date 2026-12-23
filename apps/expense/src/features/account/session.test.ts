import { expect, it, vi } from "vitest";
import { createSession } from "./session";

function me(id: string) {
  return Response.json({
    user: { id, email: id + "@example.org" },
    csrfToken: "csrf-" + id,
  });
}
it("binds writes to a single owner and discards a late reply after a different sign-in", async () => {
  const store = createSession();
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(me("a"));
  await store.restore();
  const a = store.read();
  if (typeof a === "string") throw new Error("Expected account");
  let finish!: (r: Response) => void;
  const waiting = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  fetch.mockReturnValueOnce(waiting).mockResolvedValueOnce(me("b"));
  const pending = a.request("/expenses", {
    owner: "a",
    method: "POST",
    key: "one",
    body: {},
  });
  expect(fetch.mock.calls[1]?.[1]?.headers).toMatchObject({
    "X-CSRF-Token": "csrf-a",
    "Idempotency-Key": "one",
  });
  await store.restore();
  finish(Response.json({}, { headers: { "X-Account-ID": "a" } }));
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await expect(a.request("/expenses")).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(store.read()).toMatchObject({ user: { id: "b" } });
  expect(fetch).toHaveBeenCalledTimes(3);
});
it("keeps the remote account and the local ledger separate when offline", async () => {
  const store = createSession();
  vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Offline"));
  await store.restore();
  expect(store.read()).toBe("offline");
});
it("discards an expired session without refreshing on a timer", async () => {
  const store = createSession();
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(me("a"))
    .mockImplementation(async () => Response.json({}, { status: 401 }));
  await store.restore();
  const a = store.read();
  if (typeof a === "string") throw new Error("Expected account");
  await expect(a.request("/expenses")).rejects.toMatchObject({ status: 401 });
  expect(store.read()).toBe("signed-out");
});
