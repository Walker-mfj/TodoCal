# Reusing existing APIs in TodoCal

TodoCal uses TanStack Query for account-scoped server reads and writes. On the API side, pgx and the Go standard library own row collection, query parameter parsing and refresh-response encryption.

## Web app

| Area | Implementation |
|---|---|
| [Calendar scheduling and Undo](../../apps/web/src/features/calendar/hooks/useSchedule.ts) | The durable mutation adapter settles the matching stored command even after navigation. Explicit retry preserves its payload and key. The Undo deadline uses the server response time. |
| [Task editor](../../apps/web/src/features/tasks/components/TaskEditor/index.tsx) and [task detail](../../apps/web/src/features/tasks/components/TaskDetail/index.tsx) | Both observe the same account-scoped recurrence series through TanStack Query. A restored or edited draft keeps the revision it was based on. |
| [Day reports](../../apps/web/src/features/analytics/hooks/useDayReport.ts) | Today, the day panel and task history share one query key per owner and date. Midnight rollover invalidates the same query. |
| [Task editor saves](../../apps/web/src/features/tasks/hooks/useTaskSave.ts) | TanStack tracks the write. The durable adapter reads legacy pending commands from their original draft and retains the original task and series revisions when retrying. Field validation and recurrence scope stay with the editor. |
| [Opening a task or resuming a draft](../../apps/web/src/home/hooks/useWorkspacePanels.ts) | The [Tasks hooks](../../apps/web/src/features/tasks/hooks/useTaskList.ts) fetch the latest task by account and ID. The panel keeps the original request identity across cancellations. Changing selection supersedes the pending read. |
| [Task completion and visibility](../../apps/web/src/features/tasks/hooks/useTaskCompletion.ts) | Both actions use the same mutation observer. Explicit retry resends the original path, body and key. The workspace decides when to offer Undo. |
| [Calendar range](../../apps/web/src/features/calendar/hooks/useCalendarRange.ts) and [period report](../../apps/web/src/features/analytics/hooks/usePeriodReport.ts) | The workspace chooses the visible dates and enables period reports on Progress. Each feature builds its own account-scoped query. |
| [Workspace settings](../../apps/web/src/features/settings/hooks/useWorkspaceSettings.ts) | Save sends settings and reminder preferences together with their original revisions. Device commands and workspace saves check each other before dispatch. The [Tasks auto-hide switch](../../apps/web/src/features/settings/hooks/useAutoHideSettings.ts) saves immediately through the account settings endpoint. |
| [Timer sound preview](../../apps/web/src/features/settings/hooks/useTimerSoundPreview.ts) | Settings reuses the Focus sound player. A sound change cancels pending or active playback. Closing the editor or switching accounts releases its audio context. |

The auth provider coordinates session renewal across tabs and clears account-owned caches on logout. Query caching alone would leave those responsibilities uncovered. The Focus task picker currently waits for the complete list before enabling selection. Switching to incremental pagination would change that interaction.

## Go API and tooling

| Area | Implementation |
|---|---|
| [Repository row collection and JSONB reads](../../apps/api/internal/repository/planningRepository.go) | pgx collects result rows and decodes historical JSONB into the existing structs. Successful empty lists serialize as arrays. Services propagate cursor errors, so no response includes partial rows. Fixtures cover old JSONB in text and binary formats. |
| [Operations acceptance test](../../scripts/testOperations.py) | Docker assigns a loopback port. A separate container holds the network namespace through PostgreSQL shutdown and restart, so the same running API reconnects to the same endpoint. |
| [HTTP query parameters](../../apps/api/internal/services/commandTypes.go) | Controllers pass `url.Values` directly to services. Missing, empty and repeated parameters keep standard Go semantics. |
| [k6 workload](../../tests/performance/k6/workload.js) | `crypto.randomUUID()` supplies each command’s key. Replays use the original key. |
| [In-memory scheduler tests](../../apps/api/internal/workers/scheduler_test.go) | Go’s `testing/synctest` exercises retries, wakeups and reconciliation with virtual time. Integration tests still use PostgreSQL for lock behavior. |
| [Go import policy](../../apps/api/.golangci.yml) | Five depguard rules enforce the production package boundaries. Independent fixtures cover prohibited imports, nested packages, allowed dependencies, similarly named packages and test-file exemptions. |
| [Refresh response encryption](../../apps/api/internal/identity/authRefresh.go) | `cipher.NewGCMWithRandomNonce` manages the nonce. Compatibility tests open old-format ciphertext and check the family ID as associated data. |

Deployment readiness across consecutive probes, Nginx worker draining and the calendar’s daylight-saving gap and overlap rules encode product or operational requirements. Preserve those checks during library upgrades.
