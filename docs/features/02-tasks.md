# 02 — Task Management

## Purpose

Create, edit, complete, reopen, delete, and restore tasks. The task is the central entity: the calendar, recurrence, Pomodoro, and analytics all hang off it.

## Data

| Table | Role |
|-------|------|
| `tasks` | The live row of a task: title, description, group_id, priority, scheduled_date, start_time/end_time, deadline, status, estimated_pomodoros, focus_minutes, completed_at, `deleted_at` (soft delete), series_id/original_occurrence_date (for recurrence occurrences), `revision` |
| `task_events` | Immutable journal: one row per change, with `before_state`/`after_state` holding the **entire task JSON** before/after (not a diff) |

The fields `actualFocusSeconds`, `focusProgress`, `recurrenceCadence`, and `recurrenceIntervalDays` in returned JSON are **not columns** — they are computed at query time from `focus_sessions` and `recurrence_series`.

## Key rules

- Validation: title must be 1–300 characters; times must come as a start/end pair, belong to a scheduled date, satisfy `end > start`, and the local time must actually *exist* in the user's time zone (blocks times falling into a DST gap).
- Every edit/delete/complete sends `expectedRevision`; a mismatch returns 409 `revision_conflict` instead of blindly overwriting.
- Delete is a **soft delete** (`deleted_at = now`, revision + 1). The Undo toast lasts 10 seconds. Until publication, a matching deleted revision remains restorable without a time limit.
- **Restore policy** takes effect at the UTC timestamp returned by the first committed `SELECT publish_restore_policy()`. The deployed production scheduler publishes it automatically on first activation of task cleanup. Migration alone does not publish it. Restarting cannot extend the grace period. Check `SELECT started_at FROM restore_policy` for the effective time. No row means unpublished.
- New restore commands return 404 starting exactly 720 hours after the later of publication or the latest deletion, even if cleanup has yet to run. This gives older deletions 30 full days of grace. Restoring and deleting again starts a fresh window. A retained successful receipt still replays its original result.
- Completing sets `completed_at`; reopening clears it. The completion date can be edited manually, and superseded `completed` events are invalidated (`task_events.invalidated_at`) so the completion day is never double-counted.
- Every change goes through `Event(...)`: it appends to `task_events` and, if the change touches a past day, updates that day's snapshot via `refreshHistorical` (see doc 07).

## Task lifecycle

```mermaid
flowchart TD
    A[Create task] -->|Event: created<br/>before_state = NULL| B[incomplete - live]
    B -->|Edit content / reschedule| B1[Event: updated<br/>revision + 1]
    B1 --> B
    B -->|Complete| C[complete<br/>completed_at = now<br/>Event: completed]
    C -->|Reopen| B
    B -->|Delete| D[Soft delete<br/>deleted_at = now<br/>Event: deleted]
    C -->|Delete| D
    D -->|Restore with matching revision| B
    D --> E[Hidden from normal task views<br/>deleted task row and task_events retained]
    B -.->|If a recurrence occurrence:<br/>delete / date change writes recurrence_exceptions| X[(recurrence_exceptions)]
```

## One edit command (condensed)

```mermaid
sequenceDiagram
    participant W as Web
    participant A as API (Execute/WithTx)
    participant DB as PostgreSQL
    W->>A: PATCH task {expectedRevision, Idempotency-Key}
    A->>DB: Settle + check mutation_receipts
    A->>DB: Load current task
    alt revision mismatch
        A-->>W: 409 revision_conflict
    else match
        A->>DB: UPDATE tasks (revision + 1)
        A->>DB: INSERT task_events (before_state, after_state)
        A->>DB: refreshHistorical if a past day is touched
        A-->>W: 200 + updated task
    end
```

## Deletion, recovery, and completion semantics

- A soft-deleted row remains in `tasks` for recovery and historical identity; it is not physically purged when the toast expires. Any future retention/expiry policy must be specified and enforced by the API before the documentation can promise one.
- Restoring recovers the task's prior content/status (including a completed status) and creates another journal event. Re-check revisions to avoid restoring over intervening changes.
- A manually specified `completedAt` may attribute completion to a different date. The journal and affected daily snapshots must be reconciled once; do not count superseded completion events twice.
- Task completion is independent of the Pomodoro goal: hitting a planned number of sessions never silently marks a task complete.
- User-initiated backdated edits can intentionally adjust finalized history. This exception is auditable and distinct from automatic rescheduling or group cleanup; see [day finalization](07-planning-finalization.md).
- **Recurring deletion:** choose **This occurrence** or **This and following**. Tail deletion uses the selected original slot as the inclusive cutoff, preserves historical/Focus records, and requires confirmation for eligible completed occurrences. See [recurrence deletion](06-recurrence.md#delete-this-and-following).
