import { isCancelledError, QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import {
  mappedOwnedQueryOptions,
  ownedQueryOptions,
} from "./ownedQueryOptions";

it("scopes both cache entries and requests to the supplied owner", async () => {
  const client = new QueryClient();
  const read = vi.fn().mockResolvedValueOnce("A").mockResolvedValueOnce("B");
  for (const owner of ["a", "b"]) {
    await client.fetchQuery(
      ownedQueryOptions<string>([owner, "item", "/item"], read),
    );
    expect(read).toHaveBeenLastCalledWith("/item", {
      owner,
      signal: expect.any(AbortSignal),
    });
  }
  expect(client.getQueryData(["a", "item", "/item"])).toBe("A");
  expect(client.getQueryData(["b", "item", "/item"])).toBe("B");
});

it("stores the mapped snapshot so cache hits do not repeat the mapping", async () => {
  const client = new QueryClient();
  const read = vi.fn().mockResolvedValue({ title: "Report" });
  const map = vi.fn((data: { title: string }) => data.title);
  const options = mappedOwnedQueryOptions(["a", "item", "/item"], read, map);
  await client.fetchQuery(options);
  expect(await client.ensureQueryData(options)).toBe("Report");
  expect(map).toHaveBeenCalledTimes(1);
});

it("skips network work when cancelled during the initial mount", async () => {
  const client = new QueryClient();
  const read = vi.fn();
  const options = ownedQueryOptions<string>(["a", "item", "/item"], read);
  const result = client.fetchQuery(options).catch((error: unknown) => error);
  await client.cancelQueries({ queryKey: options.queryKey });
  expect(isCancelledError(await result)).toBe(true);
  expect(read).not.toHaveBeenCalled();
});
