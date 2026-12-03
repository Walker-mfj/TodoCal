# Frontend mutation lifecycle refactor proposal

**Status:** Proposed, not implemented. This is a documentation-only follow-up to [PR #78](https://github.com/Walker-mfj/TodoCal/pull/78). Merge and implementation are separate decisions.

**Baseline:** PR #78 head [aa811cc](https://github.com/Walker-mfj/TodoCal/commit/aa811cc5a14e2d74e0f5679989bdd2ef4b948b3b), after reverting [8b4f9ae](https://github.com/Walker-mfj/TodoCal/commit/8b4f9aecf8f67746629d549be36c9d744fe22add) and [f1894dd](https://github.com/Walker-mfj/TodoCal/commit/f1894dd59a75a81d1df7eb826e49d8d5b84d4401). Recheck the merged baseline before implementation. Keep the accepted Settings UI and ordinary-draft reset behavior. The clean-group revision rebase and E2E save-settlement fixes in [4f5df9d](https://github.com/Walker-mfj/TodoCal/commit/4f5df9dc38a5b2aacdfa1adc86ac6a22e9846171) remain in PR #78.

## 1. Decision and scope

Use the existing TanStack Query v5 QueryClient as the foundation for runtime mutation lifecycle. Keep custom mechanisms only for TodoCal's exact command persistence, revision conflict/recovery and account isolation, using existing authenticated transport and feature-owned domain behavior. Do not build a second mutation scheduler, Promise registry, server-state cache or automatic retry engine.

Migrate **Settings first**, then **Groups**, then **Notification devices** in separate, reviewable stages. Preserve other command consumers until their behavior has been audited; do not implicitly replace TaskEditor, Focus, Calendar or workspace commands as part of Settings. No backend or OpenAPI change is planned. The existing transactional workspace PATCH, expected revisions, ownership, idempotency receipts and CSRF contract remain authoritative.

Read [technology guidelines](techStack.md), [ownership boundaries](folderStructure.md), [quality checks](qualityChecks.md), [Settings contract](../features/13-settings.md) and [Web AGENTS.md](../../apps/web/AGENTS.md) before implementation. No artificial lifecycle counters, polling, periodic reconciliation or forced remount workarounds. Reuse shared loading and feedback controls (UI002–UI004, UI008) and proportionate testing (UI007).

## 2. Current problems and review history

Source references below point to the post-revert PR baseline, not necessarily current main.

| ID | Priority / status | Reproduction and impact |
|---|---|---|
| M-01 | P2, outstanding | Change Appearance, Save, leave Settings before response, let PATCH succeed, then return. [useCommand](https://github.com/Walker-mfj/TodoCal/blob/aa811cc5a14e2d74e0f5679989bdd2ef4b948b3b/apps/web/src/shared/hooks/useCommand.ts#L62-L78) clears the persisted command but skips its success callback when unmounted. [SettingsForm](https://github.com/Walker-mfj/TodoCal/blob/aa811cc5a14e2d74e0f5679989bdd2ef4b948b3b/apps/web/src/features/settings/components/SettingsForm/index.tsx#L392-L414) performs session refresh in that callback. SessionProvider still has old settings/theme/revision in the initiating tab until another refresh. The reopened clean form can display stale data even though the database committed the save. |
| M-02 | P2, outstanding | Save, leave, reopen before response. A new hook restores the persisted command as uncertain, even though the original request is still running. The old instance settles and removes storage, but the new instance has no runtime subscription. Retry save and disabled fields can remain after success; retrying unnecessarily replays a committed command. |
| M-03 | Design risk, verify in baseline | Known conflict/validation failure while the editor is absent may lose submitted input or error context. Command persistence is removed on definitive failure, while [useAccountDraft](https://github.com/Walker-mfj/TodoCal/blob/aa811cc5a14e2d74e0f5679989bdd2ef4b948b3b/apps/web/src/shared/hooks/useAccountDraft.ts#L14-L30) restores Settings only if a command exists. Define explicit recovery rules rather than relying on mount timing. |
| M-04 | Design risk, verify in baseline | A refresh/auth renewal or idempotent replay may return a lower revision after a newer mutation. SessionProvider and local notification loads have separate lifecycle and revision handling. Ensure lower revisions cannot regress the authoritative settings or notification preferences. |
| M-05 | Previously fixed, retain | Clean-group revision rebasing: a group that returns to the latest baseline must inherit its latest revision before the next edit. A still-dirty group must keep its original expected revision. |
| M-06 | Previously fixed, retain | Disabled Save is not evidence of a successful request: it also means submitting or clean. Keep the E2E helper's successful response, toast, settled busy state and disabled assertions. |

### Reverted experiments (not active implementation)

- 8b4f9ae published canonical workspace settings from SessionProvider with a revision guard. The useful design principle is independent settlement and monotonic revisions, not the reverted code. Its incomplete prop removal in TimezoneGate was a build error in that intermediate commit; do not report it as outstanding after revert.
- f1894dd added a module-level inFlight Promise map, observers and onResumedSuccess callbacks. It improved the successful remount path, but introduced split ownership: if a resumed command failed with conflict while notifications were still loading, command storage could be cleared before SettingsEditor restored its draft. Groups and NotificationSettings did not supply the resumed callback, so group form cleanup or device reload could be skipped. These are findings on the reverted experiment, not claims that its code is on main. Test them when replacing the shared lifecycle.

### Structural root cause

- QueryProvider already owns a QueryClient; authenticated reads use account-scoped useOwnedQuery. In contrast, useCommand owns a component-local pending ref, flags and callbacks, and sessionStore owns separate persisted bytes.
- SettingsForm manually loads notification state and observes focus/visibility/BroadcastChannel. SettingsEditor copies server data into a baseline and a persisted combined draft; SessionProvider owns account settings independently. Correctness depends on effects and storage removal occurring in the right order.
- Runtime request state, durable unresolved request identity, draft input and canonical server state have different lifetimes. A storage key cannot establish whether a request is still running, whether an outcome is known, or whether a form needs conflict recovery.
- Groups and notification devices use the same shared hook, but need different success effects (clear form versus refresh subscriptions); changing generic hook semantics without migrating consumers creates regressions.

## 3. Target ownership

| State / responsibility | Owner |
|---|---|
| Account session, CSRF, auth renewal, owner validation | Existing SessionProvider and apiClient |
| Canonical account settings | SessionProvider initially; revision-aware publish path shared by refresh, renewal and mutation settlement |
| Canonical notification preferences and device list | Existing account-scoped Query Cache, via useOwnedQuery or an extension of its key conventions |
| Runtime pending/success/error, mutation variables | TanStack Mutation Cache, observed via useMutationState |
| Exact unresolved request identity and submitted input | Small account-scoped persistence adapter over sessionStore |
| Known conflict/rejection recovery | Feature-owned typed recovery derived from outcome + submitted envelope; retained until explicit resolution according to policy below |
| Ordinary editable draft, disclosure, sound preview | Feature-local UI state; no ordinary Settings draft persistence |

```text
Settings UI: local edits / recovery controls
    | submit immutable envelope / observe by account + feature + command ID
    v
Feature mutation adapter (useMutation + useMutationState)
    |                         |
    |                         +--> sessionStore: unresolved envelope only
    v
Existing authenticated transport (owner, CSRF, idempotency)
    |
    v
Go API / transactional revisions and receipts
    |
    v
Mutation-level settlement (independent of mounted editor)
    +--> SessionProvider: publish canonical settings
    +--> Query Cache: publish preferences / invalidate affected reads
    +--> classify outcome / conditional storage cleanup
```

Use stable owner-first keys consistent with the existing [useOwnedQuery](../../apps/web/src/features/auth/hooks/useOwnedQuery.ts) convention (currently [owner, name, path]). Define typed query and mutation key factories rather than duplicating literals. Mutation keys identify account + operation family; the envelope's real idempotency key identifies a specific submission. Never use an artificial sequence number to force re-rendering.

## 4. TanStack Query runtime lifecycle

- Use the existing QueryProvider and locked dependency; no new state-management package.
- Use feature mutation adapters built on useMutation; observe account/feature mutations with useMutationState so a new component can see pending work and the outcome of the specific command. A mutationKey alone does not deduplicate calls. Enforce one unresolved submission per owner/operation family where current UX requires it, synchronously at admission; check cache pending state and persisted command identity before starting another. Do not queue a second user action that would silently execute later. If using mutation scope, treat its serialization as a supplementary guarantee, not deduplication.
- Put required cache/session publication, durable outcome classification and conditional cleanup in mutation-level callbacks (or stable mutation defaults), not in per-call mutate callbacks or mounted UI effects. The latter are for optional UI-only feedback. No callback needs a reference to the original editor.
- Keep a finite, deliberate mutation cache retention policy. Pending mutation entries must survive unmount; retained settled entries are not durable recovery storage. Select by explicit command ID and owner, not merely the last array entry or an old success from another form. Avoid retaining private payloads longer than required. Reconcile storage and cache identity on mount; acknowledge consumed outcomes without creating duplicate toasts.
- Preserve retry:false. Explicitly choose network behavior (e.g. networkMode: always plus current connected/online admission guards) to avoid silent offline pausing/resumption of user writes. Test offline races. Existing auth renewal/replay for definitive pre-write authentication failures remains in transport; do not add a second automatic retry policy.
- A successful HTTP mutation is distinct from a failed cache refresh. Never convert a confirmed commit into an uncertain command solely because an invalidation or notification refresh fails. Report refresh failure separately; retain confirmed canonical data and allow explicit refresh.
- Do not dehydrate/persist the whole Mutation Cache or automatically resume paused mutations after a page reload. Persist the minimum domain command; a full browser reload loses runtime knowledge and requires explicit confirmation/retry.
- Remove duplicate local busy/error/uncertain state for migrated operations; derive it from actual mutation state and recovery data. Do not add a custom inFlight Promise map. A thin persistence/guard adapter is allowed, not a second lifecycle engine.

## 5. Exact command persistence and recovery

Use a versioned, validated envelope, conceptually:

```ts
type CommandEnvelope<T> = {
  schemaVersion: 1;
  owner: string;
  operation: "workspace-settings" | "groups" | "notification-devices";
  path: string;
  method: "POST" | "PATCH" | "DELETE";
  idempotencyKey: string;
  body: T;
};
```

Schema version is a data-format discriminator, not a lifecycle counter. Use generated API request types and operation-specific validation. Persist before dispatch through the existing sessionStore fallback; preserve the exact path/method/body representation and key across explicit retry, including both expected revisions. Do not store CSRF tokens, cookies, functions, signals or credentials. Validate allowlisted paths/methods and owner; reject corrupt/unsupported data without issuing a request. Legacy persisted {path, options} commands must be read and validated under their original account key or explicitly surfaced as unrecoverable; never generate a new key for a potentially committed legacy command. Cover upgrades from an installed PWA with outstanding legacy commands.

| Outcome | Runtime / persistence policy |
|---|---|
| No submit | Ordinary Settings edits remain local and reset on navigation; no command persisted. |
| Submitting | One exact envelope is persisted; matching live mutation is pending, not uncertain. Remount observes it; no resend. |
| Confirmed success | Publish canonical result for the active account, clear matching unresolved envelope only, clear submitted edits. Reopen clean. |
| Confirmed revision conflict (409 as defined by API) | No replay of stale revision. Atomically retain submitted payload + conflict recovery marker before retiring unresolved retry state. Read latest state; user explicitly reapplies or discards. |
| Confirmed validation/other definitive rejection | No uncertain retry; retain submitted input for correction, display appropriate error. New corrected submission gets new key. |
| Ambiguous network/5xx/unresolved auth outcome | Retain exact envelope, allow explicit same-key retry after reconnection or same-account reauthentication. No new payload or key. |
| Full reload with unresolved envelope and no runtime entry | Treat as genuinely uncertain; restore submitted input and require explicit retry. |
| Explicit logout | Remove owner's persisted recovery and command state; late settlement must not recreate it. |

For known failures, recovery is distinct from an unresolved retryable command. Use a single versioned storage record with a discriminated recovery state (or equivalently atomic transition) so removing retry state never loses the submitted input. Proposed policy: preserve known conflict/rejection for an editor that is open or remounting during submission, and keep recovery until explicit reapply/discard or correction; do not silently restore ordinary never-submitted edits. Decide and document the retention of known failures across later navigation/reload, including expiry/cleanup, before implementation; same-account reauthentication must preserve unresolved commands. Storage failures retain existing memory fallback and warning; never imply guaranteed recovery after reload when storage is unavailable.

Conditional cleanup compares the stored command ID and owner with the settled envelope. An old completion must never remove a newer record. A success can be replayed with the same key, but an idempotency receipt is not proof the returned revision is still the latest.

### Account isolation

- Capture owner and the existing session identity/epoch at admission. Pass the explicit owner to authenticated execute; use the existing response-owner validation and pre-write auth renewal guards. Verify active owner and auth boundary again before publishing, invalidating private state, showing feedback or modifying recovery records.
- Clear in-memory private query/mutation state on account change, logout and session expiry using the existing session boundary. Clearing a cache is not cancellation of a network write: suppress late callbacks from obsolete sessions. Explicit logout removes persisted owner records; expiry preserves unresolved records for the same account only. No new session receives another account's payload, result or retry.
- Preserve BroadcastChannel invalidation hints and current auth refresh behavior. Reconcile same-owner changes with server revisions; cross-tab duplicates are still protected by server revision/idempotency, not by a single-tab cache.
- Test logout/re-login to the same account while an old request settles as well as switching to a different account. Do not log command bodies, private preferences or credentials.

## 6. Stage 1: Settings design

### Canonical data

- Keep SessionProvider as the sole source of account settings for theme, timezone and focus defaults. Extract a narrow owner-checked publication mechanism and enforce monotonic settings revisions on every path (refresh, auth renewal, workspace mutation response). Do not create a competing settings Query Cache in this stage. If later moved to Query Cache, migrate all consumers together.
- Move notification reads to existing account-scoped query conventions; replace manual loading state, load-version bookkeeping and redundant event handlers. Existing focus, reconnect and cross-tab invalidation behavior must remain. Keep cached content during refetch; initial missing content uses shared Skeleton. Use revision-aware reconciliation for preferences on every cache-write path, including late query responses; device list freshness is separate from preference revision.
- PATCH /settings/workspace returns both canonical groups. On confirmed success publish both before exposing an editable clean form; do not wait for a redundant GET to display saved values. Preserve existing invalidation of affected views (timezone/day settlement, focus defaults, reports/calendar/tasks where applicable). Avoid double invalidation between the existing execute transport and mutation adapter; choose a single owner without changing unmigrated consumers.
- Cancel or supersede stale reads where appropriate and compare revisions independently for each group. An older idempotent response or out-of-order GET must not roll back newer canonical values. Refresh failure after commit must not relabel the command as uncertain.

### Local draft and revision conflict

Prefer a feature-local edit model: base snapshot/revision for each dirty group plus changed fields (or an equivalent small reducer), with clean groups derived from current canonical data. Do not copy all query data into permanent form state or synchronize multiple full snapshots via effects. Preserve current product semantics for dirty groups: pin the original base while dirty, do not silently merge unrelated remote changes into a full replacement payload or advance expectedRevision. If a group matches the latest canonical values, adopt that baseline and revision immediately. Validate normalized defaults (timer sound, volume) and canonical timezone values consistently with server response.

Build the full combined PATCH only on Save using each group's correct expectedRevision. For an uncertain/conflict command, reconstruct the submitted values from the immutable envelope, not an independently persisted form copy. Ordinary unsaved Settings edits disappear on leaving the page; collapse/expand preserves edits. Validation remains accessible and opens invalid disclosures.

On conflict, read both latest groups; preserve submitted input. Discard uses latest data. Reapply must be an explicit user choice with latest revisions and a new idempotency key on the next submission (not an automatic retry of the old envelope). Preserve the existing full-draft reapply semantics unless product approval changes it to a field-level merge. Distinguish those alternatives; do not silently overwrite concurrent changes.

Settings Save state: clean -> disabled; dirty -> enabled if connected and valid for submission; submitting -> loading and inputs locked; uncertain -> explicit retry, inputs locked; conflict -> explicit reapply/discard; known rejection -> editable input and error. Retain independent device actions and existing mutual exclusion where required. Toasts are optional presentation, not proof of durable settlement.

## 7. Migration stages

### Stage 1 — Settings (first implementation PR)

- Add the minimal typed envelope adapter, admission guard and mutation observer using TanStack Query. Integrate session boundary and revision-aware publication.
- Migrate workspace save and notification reads; retain current UI and product contract. Remove Settings-only legacy draft persistence after safe legacy command recovery. Leave Groups/notification device commands on their current hook and avoid changing its behavior.
- Resolve M-01/M-02 and verify M-03/M-04; retain M-05/M-06. Run deterministic lifecycle tests before merge.

### Stage 2 — Groups (separate PR)

- Migrate create/edit/delete; preserve group editing draft recovery, delete confirmation, revision checks and error/explicit retry behavior. Do not reset ordinary group drafts merely because Settings does.
- Clear the submitted group form once on confirmed success, including after remount; never clear a newer edit. Prevent duplicate creation by a second submission after the original settled. Handle different action types explicitly, including delete and uncertain retry. Update affected group/task queries and keep account isolation.
- Reuse the same persistence adapter and mutation semantics; do not add a feature-specific Promise registry.

### Stage 3 — Notification devices (separate PR)

- Migrate enable/revoke and exact retry; keep browser permission, subscription preparation, current-device detection and device-specific UI separate from network mutation lifecycle. Never automatically prompt permission or subscribe on remount/retry of a sent payload.
- Confirmed device action updates/invalidate the account notification query even when originating editor is absent. Preserve reminder preferences and combined-save mutual exclusion. Keep focus sound independent and revoke semantics unchanged.
- Verify push enrollment and revocation, conflict, ambiguous retry, remount and same-account auth renewal.

### Stage 4 — Cleanup and audit

Inventory all remaining useCommand/useAccountDraft consumers, including workspace actions and task-specific command logic. Remove obsolete legacy mechanisms only when no consumer needs them and migration of stored commands is safe; any further feature migration requires its own scope and review. Update current-implementation docs once stages land; delete this proposal when its checklist is complete or replace it with an accurate architecture reference.

## 8. Verification and acceptance criteria

Use deterministic deferred Promises and isolated QueryClients for component/mutation-layer tests. Prefer table-driven tests covering lifecycle/outcome combinations; do not create one browser test for each combination. Assert exact payload/key, canonical revision, UI state and request count.

| Lifecycle | Confirmed success | Conflict / validation | Ambiguous outcome |
|---|---|---|---|
| Stay on editor | Clean, canonical values | Input + explicit recovery | Exact retry |
| Leave before settlement, reopen after | Latest canonical state | Defined recovery policy | Exact retry |
| Reopen while pending | Pending, no duplicate, then clean | Submitted input retained | Pending transitions to retry |
| Settle before initial notifications load | Canonical result not overwritten | Recovery survives loading | Envelope survives loading |
| Full page reload with unresolved record | Explicit same-key retry resolves receipt | Definitive recovery after retry | Remains unresolved |
| Same-account auth renewal/expiry | Correct session and revisions | No lost recovery | Same-owner retry only |

Additional coverage:

- Lower-revision refresh/renewal/idempotency response before and after success; independent settings/preferences revisions; remote update while dirty and clean-group rebase.
- Double click, simultaneous observers, different actions, storage replacement, malformed/legacy envelope, denied storage/quota, cache garbage collection, offline transition and refetch failure after commit.
- Logout, account switch, same-owner re-login, late completion, no private cross-account data, no resurrection of cleared command records.
- Groups: create once, edit/delete with correct revision, clear correct submitted input on success; notification devices: enable/revoke once, latest subscription list, no duplicate browser enrollment, preserve unsaved preference edits.
- Test known rejection versus ambiguous error classification from actual API contract, including auth renewal, cancellation and owner mismatch. Do not treat every 409 as a revision conflict if API code identifies another condition.
- Keep existing E2E coverage and add only meaningful navigation/reload and device/group journeys. Verify Save waits for successful response and completed UI settlement, not just disabled state. Manually check existing slider and spacing if touched; no CSS-only E2E tests.

Run the repository's [quality checks](qualityChecks.md): format, lint/UI rules, architecture, typecheck, unit tests, build and relevant browser E2E; all required CI gates stay enabled. No backend changes expected; verify existing API contract/integration coverage remains green.

## 9. Alternatives and non-goals

- **Custom shared registry:** can work, but duplicates Mutation Cache lifecycle and requires bespoke observer, eviction, isolation and error propagation. Rejected in favor of existing dependency.
- **Block navigation while saving:** reduces one race but does not solve reload, session expiry, stale data or shared consumers. Not the default UX.
- **Persist/dehydrate all TanStack mutations or use automatic offline queue:** changes explicit retry semantics and increases private-data storage; out of scope.
- **Move all auth, timer and task state to Query Cache:** unnecessary for this problem; SessionProvider remains the account boundary. No broad state-management rewrite, backend schema changes, optimistic writes before server confirmation, new dependencies or performance claims without evidence.

## 10. Implementation checklist

- [ ] Stage 1: typed exact envelope + legacy migration, mutation lifecycle, account guards, revision-aware canonical publication and Settings draft/recovery.
- [ ] Stage 1: M-01 through M-06 regression coverage, storage/account isolation, existing E2E and quality gates.
- [ ] Stage 2: Groups migration and its regression coverage.
- [ ] Stage 3: Notification devices migration and its regression coverage.
- [ ] Stage 4: inventory remaining consumers, remove only unused mechanisms, update implemented architecture docs.

## References

- [TanStack Query v5 — Mutations](https://tanstack.com/query/v5/docs/framework/react/guides/mutations): mutation-level versus per-call callbacks, retry and mutation scope.
- [useMutation](https://tanstack.com/query/v5/docs/framework/react/reference/useMutation) and [useMutationState](https://tanstack.com/query/v5/docs/framework/react/reference/useMutationState): runtime state and cross-component observation.
- [Updates from mutation responses](https://tanstack.com/query/v5/docs/framework/react/guides/updates-from-mutation-responses) and [Invalidations from mutations](https://tanstack.com/query/v5/docs/framework/react/guides/invalidations-from-mutations): canonical cache updates and invalidation.
- [Existing QueryProvider](../../apps/web/src/shared/components/QueryProvider/index.tsx), [SessionProvider](../../apps/web/src/features/auth/components/SessionProvider/index.tsx), [useCommand](../../apps/web/src/shared/hooks/useCommand.ts), [sessionStore](../../apps/web/src/shared/utils/sessionStorage.ts), [apiClient](../../apps/web/src/shared/api/apiClient.ts).
