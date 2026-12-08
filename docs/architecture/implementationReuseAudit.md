# Reusing existing APIs in TodoCal

These follow-up candidates came from reviewing the web app, Go API, test and deployment scripts, CI and performance suite. The highest-priority changes address a stale recovery record and duplicate server reads.

## Web app

| Priority | Code | Suggested change and behavior to verify |
|---|---|---|
| 1 | [Calendar scheduling and Undo](../../apps/web/src/features/calendar/hooks/useSchedule.ts) | Move mutation settlement to the existing durable mutation adapter. A successful response after unmount currently returns before clearing the stored command. Test navigation during a write, removal of only the matching record, explicit replay, and Undo expiry calculated from server time. |
| 2 | [Task editor](../../apps/web/src/features/tasks/components/TaskEditor/index.tsx) and [task detail](../../apps/web/src/features/tasks/components/TaskDetail/index.tsx) | Both read the same recurrence series. Replace the editor’s fetch effect, liveness flag and read-error state with the existing owner-scoped series query. Retain the restored draft’s base revision when a newer response arrives. |
| 3 | [Workspace day reports](../../apps/web/src/home/components/HomePage/index.tsx), [task history](../../apps/web/src/features/tasks/components/TaskDetail/index.tsx) and [day rollover](../../apps/web/src/home/hooks/useDayRollover.ts) | Use one query key per owner and date for the same day report. Today, the day panel and task history currently cache it separately. The endpoint returns the richer AnalyticsDay shape. Update rollover invalidation and test two simultaneous views and account switching. |
| 4 | [Task editor saves](../../apps/web/src/features/tasks/hooks/useTaskSave.ts) | Delegate pending, failure and retry state to TanStack and reuse durable command storage. Keep field validation, recurrence scope, the original draft revision and the distinction between submitted and unsaved edits. Test old persisted drafts before switching formats. |
| 5 | [Opening current tasks and resuming drafts](../../apps/web/src/home/components/HomePage/index.tsx) | Both paths fetch the same task imperatively. Share owner-scoped query options with `queryClient.fetchQuery`. Opening an editor needs a fresh revision. A slower response must also respect a later task selection. |

The auth provider coordinates session renewal across tabs and clears account-owned caches on logout. Query caching alone would leave those responsibilities uncovered. The Focus task picker currently waits for the complete list before enabling selection. Switching to incremental pagination would change that interaction.

## Go API and tooling

| Code | Existing alternative | Behavior to verify |
|---|---|---|
| [Repository row collection](../../apps/api/internal/repository/rowMapping.go) | pgx v5 `CollectRows` and its JSONB codec | Keep empty lists non-null. Check callers that may consume partial results on terminal cursor errors, and decode existing historical and snapshot fixtures before removing the manual JSON step. |
| [Operations acceptance test](../../scripts/testOperations.py) | Docker-assigned loopback port, already used by the [load harness](../../scripts/testLoad.py) | Publish `127.0.0.1::5432` and read the assigned port with the existing lookup. This removes the race between releasing a test socket and Docker binding it. |
| [HTTP query parameters](../../apps/api/internal/services/commandTypes.go) | Standard-library `url.Values.Get` | Check missing, empty and repeated values at the controller boundary. |
| [k6 workload](../../tests/performance/k6/workload.js) | k6’s `crypto.randomUUID()` | Generate a key once per new command and reuse it when measuring a replay. |
| [In-memory scheduler tests](../../apps/api/internal/workers/scheduler_test.go) | Go’s `testing/synctest` | Advance virtual time over the reconciliation interval and assert the exact query count. Real database lock tests still need PostgreSQL. |
| [Go import policy](../../scripts/checkGoArchitecture.py) | The pinned golangci-lint includes `depguard` | Verify layer boundaries, production-file scope and all negative fixtures before retiring the checker. |
| [Refresh response encryption](../../apps/api/internal/services/authRefresh.go) | Go’s `cipher.NewGCMWithRandomNonce` | Verify an existing encrypted response can be opened with the family ID as associated data. Keep this change isolated from refresh behavior. |

Deployment readiness across consecutive probes, Nginx worker draining and the calendar’s daylight-saving gap and overlap rules encode product or operational requirements. Preserve those checks during library upgrades.
