# Frontend update detection on app return

Status: proposal; product behavior agreed on 2026-12-09, implementation pending.
Target: [PR #103](https://github.com/Walker-mfj/TodoCal/pull/103).
Reviewed implementation: [`9a93c438`](https://github.com/Walker-mfj/TodoCal/commit/9a93c438e5c0a8a216edd86402d6010c7dbfb423).

This document proposes replacing the PR's Server-Sent Events (SSE) delivery with
checks of a static frontend version manifest when the user opens or returns to
TodoCal. Adding this document does not change the current SSE implementation.

## Decision and scope

Continue in PR #103. Its purpose remains showing an update action to a user
running a different frontend build, and the PR already contains the build
identity and reload UI needed for this design. A separate PR would split the
decision from the implementation it replaces.

The agreed behavior is:

- Check when the workspace first opens and when the user returns to its window.
- Cover both browser tabs and installed PWA windows, including switching between
  windows and restoring a minimized window.
- Accept delayed detection until the next eligible open or return event.
- Do not poll on a schedule, including a 15-minute interval. Do not keep an SSE
  or WebSocket connection, schedule retries, or publish a release announcement.
- Retain the existing update button and user-confirmed reload.

A window that stays continuously visible and focused may keep running its old
build until the next eligible event. There is no maximum detection delay. This
is accepted product behavior, including a calendar left on a second screen.

## Existing implementation to reuse

[build.mjs](../../deploy/cloudflare/build.mjs) creates one UUID per frontend
build, passes it as `NEXT_PUBLIC_BUILD_ID`, and writes the same value to
`apps/web/out/version.json`. Keep this relationship: the manifest identifies
the frontend artifact published with it. Do not replace the build ID with an
independent API release identifier or generate a new ID on every request.

[UpdateButton](../../apps/web/src/home/components/WorkspaceSidebar/UpdateButton.tsx)
already owns the sidebar action and shared confirmation dialog. Keep its labels,
placement, and explicit reload behavior; replace its subscription mechanism.

The [Cloudflare configuration](../../deploy/cloudflare/wrangler.jsonc) runs the
Worker first for `/api/*`. The existing `/version.json` asset can therefore be
served directly without a Go endpoint, database query, or Durable Object.

## When a check runs

| Situation | Proposed behavior |
| --- | --- |
| Workspace mounts while visible | Start a version check without blocking rendering. |
| Workspace mounts while hidden | Wait until it becomes visible. |
| `window.focus` while the document is visible | Check, including a return from another desktop window while TodoCal remained visible. |
| `document.visibilitychange` to `visible` | Check after restoring a minimized PWA or returning to a hidden browser tab. |
| `blur`, visibility becoming hidden, ordinary rerender, or navigation within the mounted workspace | Do not start a check. |
| Focus and visibility events overlap an existing check | Share the in-flight request. |
| Window remains continuously visible and focused | Do not schedule further checks. |
| Version request fails | Keep the app usable and wait for the next eligible open or return event. |

Visibility and focus are separate signals. A window can remain visible while
another window receives interaction. TanStack Query v5's default focus handling
uses `visibilitychange`, so relying on `refetchOnWindowFocus` alone does not
cover the window-switching requirement. Register explicit window focus and
document visibility listeners for this feature. See [Page Visibility API][visibility]
and [TanStack Query focus handling][query-focus].

This proposal does not add an `online` listener as an independent trigger.
Network recovery can complete an already requested query according to the
existing query runtime, but it does not introduce a recurring recovery loop.

## Frontend design

Keep the lifecycle logic in a small hook owned by the workspace, for example
`apps/web/src/home/hooks/useFrontendVersion.ts`, and call it from the existing
update button. Reuse the current QueryClient; do not add a global provider,
cross-window leader, or generic event framework for this feature.

### An explicitly triggered query

Use an account-independent key such as `["frontend-version"]` and observe its
data through TanStack Query with automatic execution disabled (`enabled: false`).
Register the two lifecycle listeners and make the initial visible check in one
effect. Each eligible trigger calls `refetch({ cancelRefetch: false })` so a
request already in progress is not cancelled and restarted.

Keep `retry: false`, `refetchInterval: false`, `refetchOnWindowFocus: false`, and
`refetchOnReconnect: false` for this query. The feature's explicit listeners
own when a check begins. `enabled: false` is intentional: the query is observed
for UI state but only requested by the permitted lifecycle events.

This also isolates the query from existing broad invalidation.
[SessionProvider](../../apps/web/src/features/auth/components/SessionProvider/index.tsx)
calls unfiltered `client.invalidateQueries()` during reconnect and cross-tab
refresh. A normally enabled version query could consequently issue requests
outside the agreed lifecycle. Keep its key outside the account-owned query
namespace and do not alter global auth or data-refresh behavior. Disabled
queries support explicit refetch and ignore automatic invalidation refetches;
see [disabling queries][query-disabled] and the [query reference][query-reference].

In-flight deduplication applies within an app instance. Two events separated by
a completed request may produce two checks; this is acceptable. Do not add a
cooldown timer, retry timer, or artificial event/version counter to enforce an
exact number of requests per user interaction.

Remove event listeners on unmount. Pass the query's abort signal to fetch so
unused requests can be cancelled normally. Cleanup and development StrictMode
must not leave duplicate listeners, unhandled cancellation errors, or custom
retry work behind. Follow [frontend implementation rules](../../apps/web/AGENTS.md).

### Manifest request and validation

Fetch `/version.json` directly with `cache: "no-cache"` and the query's abort
signal. Do not use the authenticated `apiFetch` path, which prefixes `/api/v1`,
or let this optional check change the session's connected state.

The payload contract remains:

```json
{ "buildId": "opaque-frontend-build-id" }
```

Require a successful HTTP response, valid JSON, and a non-empty string build ID.
If the compiled `NEXT_PUBLIC_BUILD_ID` is absent, disable the feature and its
requests; local builds must not display a false update notification.

Compare valid build IDs for inequality. They identify artifacts and do not have
numeric or chronological ordering. This also allows a rollback to a different
build to be offered as an update.

Derive availability from the last successful manifest and the compiled build
ID. A failed or malformed response must not replace valid data, mark the app
up to date, or clear a previously known update. A later successful response
whose ID matches the running build can clear the notice.

### Cache policy

`cache: "no-cache"` requests HTTP cache revalidation; it does not schedule
requests. Cloudflare Static Assets currently supplies
`Cache-Control: public, max-age=0, must-revalidate` and ETag by default, which
fits this manifest. Keep `/version.json` out of any future long-lived or
immutable asset-cache rule. No cache-busting timestamp or random query string
is needed. See [Fetch cache modes][fetch-cache] and [static asset headers][asset-headers].

If an explicit response override becomes necessary, put it in a static asset
`_headers` rule. Changing only `worker.fetch()` response headers does not govern
this asset's normal direct route. Revalidation describes the artifact served
by that request; it does not guarantee simultaneous rollout at every edge.

### User interaction

Perform checks without a loading overlay, error toast, or interruption to task
editing. Keep the existing shared Button and confirmation dialog. **Not now**
leaves the application open; **Reload now** performs the existing reload after
confirmation. The check does not save unfinished edits or force a reload.

The notification service worker remains independent. It currently handles push
and notification clicks, and is registered through explicit device enablement.
Checking a frontend manifest must work without enabling notifications or
changing service-worker activation. See [browserPush.ts](../../apps/web/src/features/notifications/utils/browserPush.ts)
and [sw.js](../../apps/web/public/sw.js).

## Implementation changes proposed within PR #103

| Area | Planned change |
| --- | --- |
| `deploy/cloudflare/build.mjs` | Retain the shared compiled build ID and `out/version.json` generation. |
| `apps/web/src/home/components/WorkspaceSidebar/UpdateButton.tsx` | Retain UI and confirmation; replace EventSource and reconnect timeout with the lifecycle query hook. |
| Workspace sidebar integration and CSS | Retain the existing placement and styling. |
| `UpdateButton.test.tsx` and the new hook's tests as needed | Replace SSE-specific expectations with lifecycle, request, and update-state coverage. |
| `deploy/cloudflare/releaseEvents.mjs` and `releaseEvents.test.mjs` | Remove the release stream implementation and its dedicated tests. |
| `deploy/cloudflare/announceRelease.mjs` | Remove the post-deploy announcement script. |
| `deploy/cloudflare/worker.mjs` | Remove release-event import/export and `/api/release-events` handling; retain normal API proxy behavior. |
| `deploy/cloudflare/wrangler.jsonc` | Remove the unused release-events binding; handle its migration according to the deployment note below. Retain normal asset routing. |
| `deploy/cloudflare/package.json` and `.github/workflows/deployFrontend.yml` | Remove the announcement command; retain the existing build, publication, readiness, and tested-commit safeguards. |
| `deploy/lightsail/testPublish.py` | Remove announcement-specific expectations while retaining readiness, current-main, and publication regression coverage. |
| Feature documentation | After implementation, record the actual behavior in `docs/features/12-pwa-notifications.md` and update this proposal's status. |

If the PR's Durable Object migration has never been deployed, remove its unused
creation migration with the SSE configuration. If it has been applied in any
environment, preserve the applied history and plan retirement through the
appropriate subsequent deletion migration; deleting a class also deletes its
stored state. Deployment state has not been established by this document.
See [Durable Object migrations][do-migrations].

## Why the other approaches are deferred

**API response metadata (E):** TodoCal already makes `/auth/me` requests when
users return, and its Cloudflare proxy could attach the frontend build ID.
This is viable, but it would distribute version detection across the build
pipeline, proxy response headers, and API client. The selected manifest check
keeps the feature independent and sufficient for the agreed open/return behavior.

**Service-worker updates (C):** The current worker is for notifications and is
not registered for every user. Frontend changes need not change its script.
Using its update lifecycle would require universal registration and a frontend
asset/version policy. Revisit this when the worker owns offline app assets.

**Periodic checks and push delivery:** Neither is required by the agreed
detection delay. Do not add them as fallback behavior during this refactor.

## Acceptance and verification for implementation

| Scenario | Expected result |
| --- | --- |
| Initial visible workspace, matching manifest | A check completes; no update action appears. |
| Initial hidden workspace | No check until an eligible visible return. |
| Deployment while PWA stays visible and focused | No request is generated merely because time passes. |
| Switch to another desktop window, then return while visibility stayed visible | The focus event checks the manifest and can show the new build. |
| Minimize then restore PWA; hide then return to browser tab | A visible-return check can show the new build. |
| Blur or transition to hidden | No new request. |
| Focus and visible-return events arrive during a pending request, including with cached data | Existing work is shared rather than cancelled or duplicated. |
| Offline/network failure, HTTP error, malformed JSON, or invalid build ID | Workspace remains usable; any known update is retained; a later eligible event can recover. |
| Missing compiled build ID | No request and no update action. |
| Ordinary rerender, account data invalidation, or cross-tab data change | No independent version check. |
| Unmount and remount | Listeners are cleaned up; unused work is cancellable; later checks still work. |
| Different valid build, including rollback | Update action appears; Not now does not reload; Reload now reloads only after confirmation. |

Use targeted hook/component tests for the changed behavior and retain the
existing relevant frontend and deployment tests. Verify the no-polling contract
by advancing time without lifecycle events and asserting no additional fetch.
Manually verify window switching and minimize/restore in an installed desktop
PWA as well as a browser tab; a simulated visibility event does not certify
the operating system's actual window behavior.

For the later implementation, run the affected checks in
[qualityChecks.md](qualityChecks.md), the Cloudflare test suite, and publication
regressions. Retain all required CI gates. The documentation-only addition
requires checking its links, scope, and diff; it does not claim the proposed
runtime behavior has been implemented or tested.

[visibility]: https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API
[query-focus]: https://tanstack.com/query/latest/docs/framework/react/guides/window-focus-refetching
[query-disabled]: https://tanstack.com/query/latest/docs/framework/react/guides/disabling-queries
[query-reference]: https://tanstack.com/query/latest/docs/framework/react/reference/useQuery
[fetch-cache]: https://developer.mozilla.org/en-US/docs/Web/API/Request/cache
[asset-headers]: https://developers.cloudflare.com/workers/static-assets/headers/
[do-migrations]: https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/
