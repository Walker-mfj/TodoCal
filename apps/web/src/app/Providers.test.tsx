import { requiredAt } from "../../../../tests/web/requiredAt";
import { Button } from "@digitalhome/ui/Button";
import { it, expect, vi } from "vitest";
import {
  act,
  render,
  renderHook,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { Providers } from "./Providers";
import { useSession } from "../features/auth";
import { useOwnedQuery } from "../features/auth";
import { AuthScreen } from "../features/auth";
const settings = { timezone: "Asia/Tokyo", appearance: "dark", revision: 1 };
function Harness() {
  const s = useSession();
  const data = useOwnedQuery<{ title: string }>("private", "/tasks/test");
  if (!s.session) return <AuthScreen />;
  return (
    <>
      <span>{s.session.user.email}</span>
      <span>{data.data?.title}</span>
      <Button onClick={s.logout}>Sign out</Button>
    </>
  );
}
it("registers, loads account theme, and clears private data on logout/account switch", async () => {
  let user = "";
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/auth/register") || url.endsWith("/auth/login")) {
      user = JSON.parse(init!.body as string).email;
      return new Response("{}");
    }
    if (url.endsWith("/auth/logout")) {
      user = "";
      return new Response("{}", {
        headers: { "X-Account-ID": "one@example.com" },
      });
    }
    if (url.endsWith("/auth/me"))
      return user
        ? new Response(
            JSON.stringify({
              user: { id: user, email: user },
              csrfToken: "csrf",
              settings,
            }),
          )
        : new Response("{}", { status: 401 });
    return new Response(
      JSON.stringify({
        title: user === "one@example.com" ? "Private one" : "Private two",
      }),
      { headers: { "X-Account-ID": user } },
    );
  });
  render(
    <Providers>
      <Harness />
    </Providers>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Create an account" }),
  );
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "one@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "strong-password-123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByText("Private one");
  expect(document.documentElement.dataset["mode"]).toBe("dark");
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByLabelText("Email");
  expect(screen.queryByText("Private one")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "two@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "strong-password-123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("Private two");
  expect(screen.queryByText("Private one")).not.toBeInTheDocument();
});

it("coalesces session refresh and avoids starting requests canceled by Strict Mode", async () => {
  const { StrictMode } = await import("react");
  let meCalls = 0;
  let dataCalls = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/auth/me")) {
      meCalls++;
      return new Response(
        JSON.stringify({
          user: { id: "strict", email: "strict@example.com" },
          csrfToken: "csrf",
          settings,
        }),
      );
    }
    dataCalls++;
    return new Response(JSON.stringify({ title: "Strict data" }), {
      headers: { "X-Account-ID": "strict" },
    });
  });
  function RefreshHarness() {
    const session = useSession();
    return (
      <>
        {session.session && <Harness />}
        <Button
          onClick={() => {
            return Promise.all([session.refresh(), session.refresh()]);
          }}
        >
          Refresh together
        </Button>
      </>
    );
  }
  const view = render(
    <StrictMode>
      <Providers>
        <RefreshHarness />
      </Providers>
    </StrictMode>,
  );
  await screen.findByText("Strict data");
  expect(meCalls).toBe(1);
  expect(dataCalls).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Refresh together" }));
  await waitFor(() => expect(meCalls).toBe(2));
  expect(dataCalls).toBe(1);
  view.unmount();
});

it("ignores a previous session's refresh while the new account is signing in", async () => {
  const previous = Promise.withResolvers<Response>();
  const next = Promise.withResolvers<Response>();
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockReturnValueOnce(previous.promise)
    .mockResolvedValueOnce(new Response("{}"))
    .mockReturnValueOnce(next.promise);
  const { result } = renderHook(useSession, { wrapper: Providers });
  const oldRefresh = result.current.refresh();
  let signingIn!: Promise<void>;
  act(() => {
    signingIn = result.current.authenticate(
      "next@example.com",
      "password",
      false,
    );
  });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  const newRefresh = result.current.refresh();
  await act(async () => {
    previous.resolve(new Response("{}", { status: 401 }));
    await oldRefresh;
  });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(result.current.refresh()).toBe(newRefresh);
  expect(result.current.loading).toBe(true);
  await act(async () => {
    next.resolve(
      Response.json({
        user: { id: "next", email: "next@example.com" },
        csrfToken: "next-csrf",
        settings,
      }),
    );
    await signingIn;
  });
  expect(result.current.session?.user.id).toBe("next");
  expect(result.current.loading).toBe(false);
});

it("normalizes canceled reads without marking the session offline", async () => {
  const { isCancelledError } = await import("@tanstack/react-query");
  let canceled: unknown;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/auth/me"))
      return new Response(
        JSON.stringify({
          user: { id: "one", email: "one@example.com" },
          csrfToken: "csrf",
          settings,
        }),
      );
    return new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener(
        "abort",
        () =>
          reject(new DOMException("The operation was aborted.", "AbortError")),
        { once: true },
      );
    });
  });
  function CancellationHarness() {
    const s = useSession();
    return (
      <>
        <span>{s.session?.user.email}</span>
        <span>{s.connected ? "Connected" : "Offline"}</span>
        <Button
          onClick={() => {
            const controller = new AbortController();
            s.read("/reports/period", { signal: controller.signal }).catch(
              (error) => {
                canceled = error;
              },
            );
            controller.abort();
          }}
        >
          Cancel report
        </Button>
      </>
    );
  }
  render(
    <Providers>
      <CancellationHarness />
    </Providers>,
  );
  await screen.findByText("one@example.com");
  fireEvent.click(screen.getByText("Cancel report"));
  await waitFor(() => expect(isCancelledError(canceled)).toBe(true));
  expect(screen.getByText("Connected")).toBeInTheDocument();
});

it("uses one bootstrap loading page until session restore resolves, then exposes offline login", async () => {
  let reject!: (reason: Error) => void;
  vi.spyOn(globalThis, "fetch").mockImplementation(
    () =>
      new Promise<Response>((_, r) => {
        reject = r;
      }),
  );
  const { container } = render(
    <Providers>
      <Harness />
    </Providers>,
  );
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Opening your workspace…",
  );
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(screen.queryByLabelText("Email")).toBeNull();
  reject(new Error("offline"));
  await screen.findByLabelText("Email");
  expect(screen.queryByText("Opening your workspace…")).toBeNull();
  expect(screen.getByText(/Connection unavailable/)).toBeInTheDocument();
});

it("keeps newer settings through session refresh and CSRF renewal, and replays with the renewed token", async () => {
  const owner = "monotonic-session";
  let token = "old";
  const csrfHeaders: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/auth/me"))
      return Response.json({
        user: { id: owner, email: "owner@example.com" },
        csrfToken: token,
        settings,
      });
    csrfHeaders.push(new Headers(init?.headers).get("X-CSRF-Token") || "");
    if (csrfHeaders.length === 1) {
      token = "new";
      return Response.json({ error: { code: "csrf" } }, { status: 403 });
    }
    return Response.json({}, { headers: { "X-Account-ID": owner } });
  });
  const { renderHook, act } = await import("@testing-library/react");
  const view = renderHook(() => useSession(), { wrapper: Providers });
  await waitFor(() => expect(view.result.current.session?.user.id).toBe(owner));
  const newer = {
    ...view.result.current.session!.settings,
    revision: 5,
    appearance: "light" as const,
  };
  act(() => view.result.current.publishSettings(owner, newer));
  await act(() => view.result.current.refresh());
  expect(view.result.current.session?.settings).toEqual(newer);
  await act(() =>
    view.result.current.execute("/settings/workspace", {
      owner,
      method: "PATCH",
      body: {},
      key: "test",
    }),
  );
  expect(csrfHeaders).toEqual(["old", "new"]);
  act(() => {
    view.result.current.publishSettings(owner, {
      ...newer,
      revision: 4,
      appearance: "dark",
    });
    view.result.current.publishSettings("another-owner", {
      ...newer,
      revision: 9,
      appearance: "dark",
    });
  });
  expect(view.result.current.session?.csrfToken).toBe("new");
  expect(view.result.current.session?.settings).toEqual(newer);
  expect(document.documentElement.dataset["mode"]).toBe("light");
});

it("isolates a late group response from a new login by the same owner", async () => {
  const owner = "account-boundary",
    publish = vi.fn();
  const { act, renderHook } = await import("@testing-library/react");
  const { useDurableMutation } =
    await import("../shared/hooks/useDurableMutation");
  const replies: ((reply: Response) => void)[] = [];
  const session = { user: { id: owner }, settings, csrfToken: "csrf" };
  const ok = (body: unknown) =>
    Response.json(body, { headers: { "X-Account-ID": owner } });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/auth/me")) return ok(session);
    if (url.endsWith("/groups"))
      return new Promise<Response>((resolve) => replies.push(resolve));
    return ok({});
  });
  const view = renderHook(
    () => {
      const auth = useSession();
      const command = useDurableMutation({
        owner: auth.session?.user.id || "",
        operation: "groups",
        execute: auth.execute,
        validate: (_path, _method, body): body is string =>
          typeof body === "string",
        publish,
      });
      return { auth, command };
    },
    { wrapper: Providers },
  );
  await waitFor(() =>
    expect(view.result.current.auth.session?.user.id).toBe(owner),
  );
  let old!: Promise<void>, fresh!: Promise<void>;
  act(() => {
    old = view.result.current.command.run("/groups", "POST", "old");
  });
  await waitFor(() => expect(replies).toHaveLength(1));
  await act(() => view.result.current.auth.logout());
  expect(sessionStorage.getItem(`focus:command:${owner}:groups`)).toBeNull();
  await act(() =>
    view.result.current.auth.authenticate(
      "test@example.com",
      "password",
      false,
    ),
  );
  act(() => {
    fresh = view.result.current.command.run("/groups", "POST", "new");
  });
  await waitFor(() => expect(replies).toHaveLength(2));
  await act(async () => {
    requiredAt(replies, 0)(ok({}));
    await old;
  });
  expect(view.result.current.command.record?.command.body).toBe("new");
  expect(publish).not.toHaveBeenCalled();
  await act(async () => {
    requiredAt(replies, 1)(ok({}));
    await fresh;
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(view.result.current.command.record).toBeNull();
});

it("supersedes a cold device read that started before the revoke committed", async () => {
  const { act, renderHook } = await import("@testing-library/react");
  const owner = "device-cold-cache";
  const response = (body: unknown) =>
    Response.json(body, { headers: { "X-Account-ID": owner } });
  let release!: (reply: Response) => void;
  let reads = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/auth/me"))
      return response({ user: { id: owner }, settings, csrfToken: "csrf" });
    if (init?.method === "DELETE") return response({});
    reads++;
    if (reads === 1)
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    return response({ subscriptions: [] });
  });
  const view = renderHook(
    () => ({
      auth: useSession(),
      query: useOwnedQuery<{ subscriptions: string[] }>(
        "notifications",
        "/notifications",
      ),
    }),
    { wrapper: Providers },
  );
  await waitFor(() => expect(reads).toBe(1));
  await act(() =>
    view.result.current.auth.execute("/notifications/subscriptions/device", {
      owner,
      method: "DELETE",
      key: "device-revoke-key",
      body: {},
      backgroundInvalidation: true,
    }),
  );
  await waitFor(() =>
    expect(view.result.current.query.data?.subscriptions).toEqual([]),
  );
  await act(async () => {
    release(response({ subscriptions: ["revoked"] }));
  });
  expect(reads).toBe(2);
  expect(view.result.current.query.data?.subscriptions).toEqual([]);
});
