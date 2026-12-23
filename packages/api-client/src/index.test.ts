import { afterEach, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "./index";

afterEach(() => {
  vi.restoreAllMocks();
});

it("keeps each app's prefix and forwards the user's cancellation signal", async () => {
  const projects = createApiClient({ basePath: "/projects/api/" });
  const events = createApiClient({ basePath: "/events/api" });
  const { signal } = new AbortController();
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ count: 1 }))
    .mockResolvedValueOnce(Response.json({ count: 2 }));

  await expect(projects("/items?limit=1", { signal })).resolves.toEqual({
    count: 1,
  });
  await expect(events("/items")).resolves.toEqual({ count: 2 });
  expect(fetcher).toHaveBeenNthCalledWith(
    1,
    "/projects/api/items?limit=1",
    expect.objectContaining({
      method: "GET",
      signal,
      credentials: "same-origin",
      cache: "no-store",
    }),
  );
  expect(fetcher).toHaveBeenNthCalledWith(
    2,
    "/events/api/items",
    expect.anything(),
  );
});

it("rejects external request targets before attaching command headers", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch");
  for (const basePath of [
    "https://other.example/api",
    "//other.example",
    "/\\other.example",
  ]) {
    expect(() => createApiClient({ basePath })).toThrow(TypeError);
  }
  const request = createApiClient({ basePath: "/" });
  await expect(
    request("//other.example/item", { csrf: "token" }),
  ).rejects.toThrow(TypeError);
  expect(fetcher).not.toHaveBeenCalled();
});

it("checks ownership before a successful empty response is observed", async () => {
  const request = createApiClient({
    basePath: "/api",
    accountChangedMessage: "Change accounts.",
  });
  const onResponse = vi.fn();
  const options = { owner: "one", onResponse };
  const empty = new Response(null, {
    status: 204,
    headers: { "X-Account-ID": "one" },
  });
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(empty);
  await expect(request("/items", options)).rejects.toMatchObject({
    status: 401,
    code: "account_changed",
    message: "Change accounts.",
  });
  expect(onResponse).not.toHaveBeenCalled();
  await expect(request("/items", options)).resolves.toBeUndefined();
  expect(onResponse).toHaveBeenCalledExactlyOnceWith(empty);
});

it("reports a typed failure for upstream errors without a JSON error body", async () => {
  const request = createApiClient({ basePath: "/api" });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("Unavailable", { status: 503 }),
  );
  const response = request("/items");
  await expect(response).rejects.toBeInstanceOf(ApiError);
  await expect(response).rejects.toMatchObject({
    status: 503,
    message: "Request failed (503)",
  });
});
