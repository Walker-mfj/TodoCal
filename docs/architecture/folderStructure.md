# DigitalHome — Folder Structure Guide

> **Purpose:** A practical reference for file placement, module ownership, and dependency boundaries.

## 1. Core decisions

| Area | Rule |
|---|---|
| Repository | Use npm workspaces for TodoCal, Expense and shared frontend packages. Keep the Go module in `apps/api` |
| Frontend | **Feature-first:** code for a feature lives together; use `components`, `hooks`, `utils`, `types`, `constants` as needed |
| Component styling | A styled component owns a colocated `.module.css` file; no shared dumping ground for component-specific CSS |
| Main screen | `home` composes the workspace; browser route remains `/` |
| Backend | **Layer-first** directly under `internal`: `controllers` → `services` → `repository` |
| File/folder names | React component folders, named component files and identifiers use **PascalCase**. Primary files use `index.tsx`, `index.module.css` and `index.test.tsx`. Other custom names use camelCase. |
| CSS selectors | Custom CSS classes use **kebab-case** |
| Change policy | Document boundaries before structural refactors; retain user behavior, API/URL contracts and data |

**Why this design?** Feature-first keeps frontend UI and its helpers close. Layer-first makes the backend's request-to-database flow explicit. Do **not** introduce extra domain layers, generic repositories or monorepo tools for cosmetic symmetry.

## 2. Top-level repository

```text
TodoCal/
├── .github/workflows/            CI, deployment and performance automation
├── api/                          TodoCal, shared identity and Expense contracts
├── apps/
│   ├── web/                      TodoCal Next.js app
│   ├── expense/                  Expense Next.js app
│   └── api/                      Go REST API with embedded scheduler
├── deploy/
│   ├── cloudflare/               TodoCal frontend and same-origin gateway
│   ├── expense/                  Private Expense assets and independent releases
│   ├── lightsail/                API deployment, host operations and backups
│   ├── lifecycle/                Retention runbook, SQL, offline checks and rehearsal
│   ├── README.md
│   └── monitoring.md
├── docs/
│   ├── architecture/             Cross-cutting engineering conventions
│   └── features/                 Feature behavior and acceptance contracts
├── packages/
│   ├── ui/                       Shared React controls, styles and assets
│   ├── design-tokens/            CSS tokens, light/dark themes and reset
│   ├── api-client/               JSON transport and query options
│   ├── auth-client/              Login, logout, session restore and refresh
│   ├── tooling/                  Workspace quality checks and fixtures
│   └── utils/                    Shared utilities
├── scripts/                      Integration, E2E, load, operations
├── tests/web/                    Shared Vitest setup and Playwright browsers
├── tests/performance/            Isolated harness, workloads, regression budgets and CI policy
├── package.json                  Frontend workspaces, scripts and development tools
├── package-lock.json             Shared frontend dependency lockfile
├── AGENTS.md                     Shared implementation and UI rules
├── compose.yaml                  Local PostgreSQL
├── Makefile                      Local build/test/dev entry points
└── README.md                     Start here
```

### Workspace boundaries

Run `npm ci` at the root. Use `npm install <dependency> -w apps/<name>` to add an application dependency. Keep the Cloudflare toolchain and the Go module independent.

- Apps import packages through their public `@digitalhome/*` exports. Packages can use other packages through their declared dependencies. Never import another app or reach across workspaces with relative source paths.
- Each Next.js layout loads `@digitalhome/design-tokens/tokens.css` and `@digitalhome/design-tokens/reset.css` before its own document styles. Use `@digitalhome/ui/Button` and the other component subpaths for controls.
- TodoCal configures `createApiClient` from `@digitalhome/api-client` with its own base path and error policy. `@digitalhome/auth-client` owns the session lock, credential changes and renewal. TodoCal keeps its settings, drafts and cache invalidation.
- Expense keeps its VND ledger, validation and local persistence in `apps/expense/src/features/expenses`. The local ledger retains `digitalhome:expense:v1`. The account ledger calls `/api/v1/expenses` through the shared session client. The `internal/expense` module owns its PostgreSQL schema.
- Follow the [add-app guide](../../.agents/skills/digitalhome-add-app/SKILL.md) to set up another application.

### Identity and account transactions

The Go `internal/identity` package owns credentials, access cookies and refresh families. Product hooks provision TodoCal defaults and associate notification devices within the transaction. `internal/platform` serializes account reads and applies replay-safe commands. TodoCal history remains in the service layer. Existing account IDs, cookie paths, the configured origin and the physical tables remain compatible with previous TodoCal deployments.

The [identity contract](../../api/auth.openapi.yaml) references the existing operations by path. Generate both clients with `npm run generate:api`. The identity client reads the same account and CSRF token for every app. It retries a rejected session or CSRF check once, and refuses replay under another account.

### Generated files

| Source | Regenerate from the repository root | Outputs checked in CI |
|---|---|---|
| [OpenAPI](../../api/openapi.yaml) | `make generate-api-types` runs the locked web generator and formatter | `apps/web/src/shared/api/apiTypes.generated.ts` |
| Pinned IANA files in [scripts/data](../../scripts/data/) | `node scripts/generateTimezoneAliases.mjs` | `timezoneAliases.json` in `apps/api/internal/localdate/` and `apps/web/src/shared/utils/` |

Commit regenerated outputs with their inputs. See [quality checks](qualityChecks.md) for drift checks.

## 3. Frontend: `apps/web`

### Structure

```text
apps/web/
├── src/
│   ├── app/
│   │   ├── page.tsx              / route; renders HomePage
│   │   ├── layout.tsx
│   │   ├── Providers.tsx         Composes global providers
│   │   └── manifest.ts           Framework-owned PWA metadata
│   ├── home/
│   │   ├── components/
│   │   │   ├── HomePage/
│   │   │   └── OrderedTasks/     Shared by TaskListPanel and CalendarWorkspace
│   │   └── hooks/                Panels, draft recovery, navigation, order and backlog
│   ├── features/
│   │   ├── auth/
│   │   ├── tasks/
│   │   │   ├── components/
│   │   │   │   └── TaskEditor/
│   │   │   │       ├── index.tsx
│   │   │   │       ├── index.module.css
│   │   │   │       └── index.test.tsx
│   │   │   ├── hooks/            Task queries, completion, visibility and editor commands
│   │   │   ├── utils/
│   │   │   └── types/
│   │   ├── calendar/             Range queries, schedule changes and Undo
│   │   ├── focus/
│   │   ├── analytics/            Day and period reports
│   │   ├── notifications/        Permission UI and hook, device validation, API types
│   │   └── settings/             Workspace save and recovery, auto-hide, sound preview
│   └── shared/
│       ├── api/
│       ├── components/
│       ├── constants/
│       ├── hooks/
│       ├── utils/
│       └── styles/
│           ├── todoCalTokens.css   TodoCal calendar, Focus and brand colors
│           └── globals.css
├── assets/                       Imported brand/icons
└── tests/e2e/                    TodoCal Playwright workflows
```

The workspace shell, sidebar, heading, task list, filters, progress and day details have component-owned modules under `home/components`. Task editor draft/save hooks live under `features/tasks/hooks`; Calendar event/interaction mapping stays under `features/calendar/utils`. Feature `index.ts` files form deliberate public boundaries. Import components by their folder (e.g. `@digitalhome/ui/LoadingIndicator`).

Use the same base name for a named component, its CSS Module and its test (e.g. `TimerClock.tsx`, `TimerClock.module.css` and `TimerClock.test.tsx`). Helpers and scenario-specific tests retain descriptive camelCase names inside the owner folder. Do not create empty CSS or test files.

### Ownership and dependencies

| Location | Owns |
|---|---|
| `app/` | Next.js routes, layout, metadata, error boundaries, provider composition; **no domain logic** |
| `home/` | Main workspace layout, navigation and feature composition; **not** a separate `/home` route |
| `features/<feature>/components/` | UI, handlers and component-owned styles |
| `features/<feature>/hooks/` | React effects, feature queries, mutations and lifecycle |
| `features/<feature>/utils/` | Pure validation, payload transformations and calculations |
| `features/<feature>/types/` | Feature-local types; reuse OpenAPI-generated types rather than copy them |
| `features/<feature>/constants/` | Meaningful shared feature constants; not every literal |
| `shared/` | TodoCal-specific controls, hooks, styles, API configuration and utilities used across features |

```text
app/ → home/ → features/ → shared/
                        └──────→ shared/api/
```

- **`shared` must never import `features`, `home` or `app`.** Features must not import `home` or `app`.
- Compose cross-feature workflows in `home` where possible; avoid deep imports of private components, hooks and editor-only types across features. Prefer small props/callbacks or a stable public feature API for deliberate dependencies; avoid circular feature imports.
- Move reusable TodoCal logic to `shared` once multiple features need it. Put domain-neutral UI primitives in `packages/ui` with independent tests. Keep Task, Calendar and Focus business-specific behavior with its owning feature.
- The session provider and `useOwnedQuery` stay in `features/auth`. Provider composition stays in `app/Providers.tsx`. Features that already have an authenticated reader can pass it to `ownedQueryOptions([owner, name, path], read)` in `@digitalhome/api-client/ownedQueryOptions`. Use `mappedOwnedQueryOptions` to transform a snapshot before caching it. Keep revision reconciliation, permissions and retry policy with the feature.
- The server owns task state, recurrence, scheduling, Focus time and analytics. React may manage drafts, UI state and cache invalidation, not duplicate server-authoritative business rules.
- `apiTypes.generated.ts` is generated from `api/openapi.yaml`; **never edit generated types directly**.

### Choosing a shared component

Import named components from `@digitalhome/ui/<Component>`. Keep product-specific controls such as `PriorityBadge` in the app. Pass layout classes through `className` and leave the component’s internal selectors in its CSS Module.

| Need | Shared API | Caller responsibilities |
|---|---|---|
| Text action or standalone icon | `Button` with `variant="text"`, or `IconButton` from `Button` | Choose the color and supply an `aria-label` and `icon` for icon actions. Icon buttons default to `type="button"`. |
| Native choice list | `Select` with `options` | Supply unique string values, labels and optional disabled flags. Native children appear first, which lets a feature add its own placeholder. |
| Field guidance | `FormField` with `hint` | Pass a control that forwards ARIA props. The hint augments existing descriptions and survives validation. Use `after` for unrelated content. |
| Responsive form | `FormSection`, `FormRow`, `FieldGroup` from `FormLayout` | Supply headings and controls. Rows wrap and stack on narrow screens inside a section. A field group keeps related controls and help together. |
| Form or dashboard card | `ContentCard` and `CardHeading` from `ContentCard` | The default form layout limits the width. Use `layout="panel"` for lists and reports. Pass `wrap` to the heading when controls should wrap. |
| Short loading placeholder | `LoadingSummary` from `LoadingRegion` | Give the two-line placeholder a descriptive status label. Compose other shapes with `LoadingRegion` and `Skeleton`. |
| Percentage | `Ring` from `ProgressRing` | Choose `size` (small, medium or large). Pass the unrounded percentage as `ratio` for color bands. Supply `completionLabel` when 100% should display a check mark. |

For browser refresh events, `subscribeToFocusAndVisibility(callback)` in `@digitalhome/utils/focusAndVisibility` returns the cleanup function. It forwards focus and both visibility transitions. The consumer decides when to run the first check and whether to skip hidden tabs.

### Styling rules

1. **Colocation:** `index.module.css` belongs beside `index.tsx`; a component with no unique styles does not require an empty CSS file.
2. **CSS class casing:** use kebab-case, e.g. `.task-title` and `.is-active`. With CSS Modules, reference as `styles["task-title"]` (or the repository's existing class-name binding helper).
3. **Global stylesheet scope:** `tokens.css` owns shared themes, `todoCalTokens.css` owns product-specific colors, `reset.css` owns reset, `globals.css` owns document foundations (e.g. `html`/`body`). Shared buttons, form controls, alerts, disclosures, comboboxes, switches, dialogs and toasts own their module styles, not component selectors in globals. Keep only reusable utilities in `uiPrimitives.module.css`; `bindStyles` takes a single class-name argument and components own their semantic hooks.
4. **Third-party styling:** scope FullCalendar overrides **inside the owning Calendar CSS Module**, under a local wrapper and only use `:global(...)` for third-party class selectors. Do not style all calendars globally.
5. **Regression checks:** dark/light mode, breakpoints, portal/dialog stacking, hover/focus states, drag-and-drop and Calendar rendering. Dynamic values may use CSS custom properties or inline styles; static layout rules belong in CSS Modules.

### Testing

- Keep unit/component tests **next to the implementation** (`*.test.ts` / `*.test.tsx`).
- Keep E2E workflows in `apps/<app>/tests/e2e/` and shared setup in `tests/web/setup.ts`.
- New/relocated tests must be discoverable by Vitest; do not rely on their old directory.
- A component split is not complete until it builds, typechecks and preserves its visible states. Split by coherent responsibility, not an arbitrary line limit; preserve one owner for drafts, session state and commands. Move styles and tests with the owning component.

## 4. Backend: `apps/api`

### Structure

```text
apps/api/
├── cmd/
│   ├── api/main.go                API and embedded scheduler startup
│   ├── perfhttp/                  Disposable HTTP benchmark server
│   └── perfseed/                  Performance database fixture setup
└── internal/
    ├── router/                    Route registration
    ├── middleware/                HTTP security, proxy, request policies
    ├── controllers/               HTTP handlers and response mapping
    ├── dto/                       Request/response parsing
    ├── identity/                  Account credentials, sessions and refresh rotation
    ├── platform/                  Account reads, command replay and idempotency
    ├── services/                  TodoCal business rules and identity integration
    ├── repository/                SQL queries + scanning/mapping
    ├── models/                    Shared domain/data structures
    ├── database/
    │   ├── migrate.go
    │   ├── transaction.go
    │   └── migrations/            Versioned SQL up/down
    ├── workers/                   Scheduler, leadership, lifecycle batches and retries
    ├── config/                    Configuration
    ├── monitoring/                Error reporting / redaction
    ├── diagnostics/               Logs, traces, metrics and lifecycle telemetry
    ├── perftest/                  Go fixtures and helpers that need internal API access
    └── localdate/                 Time-zone/calendar-date helpers
```

Recurrence creation, materialization, editing and stopping live in separate files in `services/`. Planning uses `planningReport`, `planningSnapshot` and `planningSettlement`. Task validation, lifecycle, events and Focus settlement also have separate workflows in this package.

For refresh, history, recurrence, notification delivery and restore expiry, follow the service into the corresponding repository for SQL and row mapping. Service code chooses the order of operations. For example, [Refresh](../../apps/api/internal/identity/authRefresh.go) locks the session before reading its token through [authRefreshRepository](../../apps/api/internal/repository/authRefreshRepository.go). Infrastructure SQL stays with the code responsible for advisory locks, schedule wakeups, transaction timeouts and database size reporting.

### Layer responsibilities

| Layer | Do | Do not |
|---|---|---|
| `router/` | Register API paths/methods | Business calculations or SQL |
| `middleware/` | HTTP security, origin/proxy headers, request policies | Task/repetition rules |
| `controllers/` | Decode input, access authenticated identity, call services, map output/errors to HTTP | Own transactions, write SQL |
| `dto/` | Boundary request/response shapes and parsing | Persist data |
| `identity/` | Authenticate, rotate and revoke sessions, invoke registered lifecycle hooks | Import TodoCal settings, expense or notification logic |
| `platform/` | Revalidate the session under lock and record successful mutations | Run product-specific planning or history logic |
| `services/` | Validate business rules, enforce ownership/revisions, orchestrate transactions, history and recurrence | Depend on `http.ResponseWriter`, controllers or router |
| `repository/` | Account-scoped SQL, row scans/mappers | Choose HTTP status or UI presentation |
| `models/` | Shared types and business-neutral result structures | Import controllers, repository or database |
| `database/` | Connection/migrations, shared transaction machinery | Define task-specific behavior |
| `workers/` | Schedule and execute background work through services | Call HTTP controllers as business helpers |
| `cmd/` | Initialize config and wire executables | Accumulate business logic |

```text
router → controllers → services → repository → PostgreSQL
           ↕ DTO         ↕ models      ↕ database transaction
```

### Transaction boundaries

- [Account hooks](../../apps/api/internal/services/accountHooks.go) validate the registration timezone, initialize TodoCal settings and reconcile browser notification consent. A hook failure rolls back its account or session transaction. The API adds TodoCal settings to the shared identity projection for compatibility with existing clients.
- [Shared account transactions](../../apps/api/internal/platform/commands.go) use the user row for serialization. Products with additional settlement requirements can call `platform.Apply` inside their existing account transaction. A receipt belongs to an account and request key. Its digest covers HTTP method, URI and body.

- A service owns the user command transaction. Repositories share that transaction and must never partially commit the command. Preserve receipts, account ownership, optimistic revisions, undo, planning settlement and Focus integrity.
- [LoadRetention](../../apps/api/internal/config/retention.go) reads and validates startup policy. The scheduler delegates lifecycle deadlines and retries to [LifecycleRunner](../../apps/api/internal/workers/lifecycleRunner.go). Its `RunLifecycle` method opens one transaction per page and passes it to the [registered handler](../../apps/api/internal/workers/lifecycle.go).
- [PurgeTaskPage](../../apps/api/internal/services/taskPurge.go) checks restore policy, locks the account for apply, assesses candidates and calls [task purge SQL](../../apps/api/internal/repository/taskPurge.go). Task changes, canary usage, job totals and the cursor commit together. Dry runs can record progress while leaving business rows untouched.
- [Measurement.Advance](../../apps/api/internal/repository/lifecycleMeasurement.go) runs after the read-only page transaction commits. Measurements have a separate checkpoint. On the final page the repository opens a short write transaction to remove that checkpoint and publish the result atomically.

**Current implementation detail (verified):** `database.WithTx` locks the account's `settings` row using `SELECT ... FOR UPDATE`. `services.WithTx` can commit bounded catch-up batches before the final user-command transaction. Do not confuse this mechanism with a PostgreSQL advisory lock. Worker and HTTP operations follow the same service-level rules.

For testability, define small interfaces **at the consumer only when needed**; don't introduce an interface for every query or a generic repository framework. Split oversized Go service **files by workflow within the existing `services` package**, preserving exported signatures and transaction boundaries. Keep `*_test.go` adjacent to its package; use isolated database integration tests to verify transaction rollback and account isolation.

## 5. Naming conventions and exceptions

| Item | Preferred convention | Example |
|---|---|---|
| Custom non-component folder/file | `camelCase` | `tasks/`, `taskPayload.ts`, `taskCommands.go` |
| React component folder | `PascalCase` | `TaskEditor/`, `LoadingIndicator/` |
| Primary component entry | `index.tsx` | `TaskEditor/index.tsx` |
| Named React component file | `PascalCase.tsx` | `TaskEditor/RecurrenceScopeDialog.tsx` |
| React component / TS type | `PascalCase` identifier | `TaskEditor`, `FocusState` |
| React hook | `useXxx` | `useFocus.ts` |
| CSS Module | Primary component: `index.module.css` | `TimerPanel/index.module.css` |
| Custom CSS class | `kebab-case` | `.task-title`, `.is-active` |
| Frontend unit/component test | `.test.ts(x)` suffix; primary component test: `index.test.tsx` | `TaskEditor/index.test.tsx` |
| Playwright test | `.spec.ts` suffix | `calendar.spec.ts` |
| Go packages | One lowercase word | `services`, `repository`, `localdate` |
| Go exported identifiers | Go naming/initialisms | `GetTask`, `HTTPServer` |
| Go test | `_test.go` suffix | `task_test.go` |
| Scripts/docs (custom) | `camelCase` base name | `testE2e.sh`, `folderStructure.md` |

**Do not rename framework/tool-required filenames:** `page.tsx`, `layout.tsx`, `apple-icon.png`, `global-error.tsx`, `instrumentation-client.ts`, `next.config.ts`, `next-env.d.ts`, `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts`, `package.json`, lockfiles, `go.mod`, `go.sum`, `Dockerfile`, `Makefile`, `README.md`, `AGENTS.md` and dotfiles.

Also preserve:

- Already-applied SQL migration filenames, sequence numbers, table and column names.
- API paths, JSON field names and externally visible contracts.
- Third-party/library CSS classes, import package names and generated outputs.
- Tool-generated/build/cache directories; do not treat them as rename candidates.

On case-insensitive macOS filesystems, a case-only rename may need a **temporary intermediate name** so Git registers it. Update imports, link targets, build scripts, generated-type commands, Docker/CI and deployment paths together.

## 6. Where to put new code

| Change | Location |
|---|---|
| Task edit dialog or task-only helper | `src/features/tasks/components` / `utils` |
| Calendar event UI or drag interaction | `src/features/calendar/components` / `hooks` / `utils` |
| Timer UI and lifecycle hook | `src/features/focus/components` / `hooks` |
| Reusable dialog/toast/form primitive | `packages/ui/src/components` |
| Account login/session behavior | `src/features/auth` |
| Cross-feature screen composition | `src/home` |
| JSON transport and query helpers | `packages/api-client` |
| TodoCal API configuration and generated models | `apps/web/src/shared/api` |
| New REST endpoint | `apps/api/internal/router` + `controllers` (+ DTO) |
| Validation, recurrence, planning or Focus business rule | `apps/api/internal/services` |
| SQL for account-owned entity | `apps/api/internal/repository` |
| Schema change | **New** versioned file in `apps/api/internal/database/migrations` |
| Background process orchestration | `apps/api/internal/workers` + service |
| API contract / type generation | `api/openapi.yaml` → generate to `shared/api` |
| Hosting/proxy/release logic | `deploy`, `.github/workflows` |
| Feature behavior | `docs/features` |
| Cross-cutting structure decisions | `docs/architecture` |

Frontend `src/` paths in this table are relative to `apps/web`. Prefer an existing owner; **do not create a new folder just because a layer name appears in the tree**.

## 7. Structural-change workflow

For structural changes, preserve the current ownership boundaries and verify affected frontend and backend workflows.

For structural changes, follow these safeguards without repeating unnecessary migrations:

1. **Inventory** current paths, callers, CSS, tests and baseline results; document the mapping before renaming.
2. **Refactor web structure** by ownership, then update imports, test discovery and the generated-types pipeline.
3. **Move component CSS** into local modules; verify style isolation, responsive, dark mode and FullCalendar behavior.
4. **Refactor Go by layer**, moving HTTP, domain orchestration and SQL based on responsibility, not just by filename.
5. **Update all consumers:** Makefile targets, scripts, assets, CI, Docker, Cloudflare builds, links and `go:embed` migration references.
6. **Verify** after each internal checkpoint. Separate commits inside the **same PR** are allowed for review, but do not split the planned FE/Go cleanup into multiple PRs. Run the full combined regression suite before merge.

### Verification checklist

- `make typecheck`, `make test-web` and `make build-web`; run **oxfmt `format:check`**, **oxlint `lint`** and `make check-web-architecture` as the local/CI quality gates.
- `make test-go`, `make test-integration`, `make build-api`; retain `gofmt`/`go vet`; **`make lint-go`** runs the same pinned `golangci-lint` version/config as CI, and `make check-go-architecture` enforces package boundaries.
- `make generate-api-types` does not introduce unintended OpenAPI changes.
- `make test-e2e` covers auth, tasks, calendar, Focus, analytics and settings.
- Review visual states: light/dark, mobile/responsive, overlays, focus/hover, FullCalendar drag/resize.
- Cover account isolation, conflict/revision, idempotency, schedule undo and atomic rollback in backend tests.
- Verify API/scheduler startup, migration embedding, test scripts and hosting references.
- Confirm there are no broken imports/links, newly circular packages, or accidental UI, schema or URL changes.

Track maintained guides in `docs/architecture/` and `docs/features/` normally. Local drafts in `docs/specs/` and `docs/superpowers/`, prototypes in `docs/uiDemo/` and outputs in `docs/verification/` stay ignored. Keep operational runbooks next to their tools, including the [lifecycle runbook](../../deploy/lifecycle/README.md).

## 8. Practical rules for contributors

- Start in the **feature** on the web side; start in the correct **layer** on the Go side.
- Share mechanics, **not** feature-specific assumptions.
- Keep controllers thin, services authoritative and repositories focused on SQL.
- Keep styles near UI; don't add feature selectors to `globals.css`.
- Use current destinations rather than obsolete paths: `home` instead of `workspace`, `shared/api` instead of `src/lib/api`, `controllers` instead of `internal/server` handlers, `services` for business logic, and `repository` for SQL.
- When adding a feature, update the relevant feature doc and API contract before introducing new abstractions.
- The embedded scheduler runs only while an API process holds the shared local scheduler lock. See [production architecture](productionArchitecture.md) for Blue-Green ownership and failure boundaries.

## Related documents

- [Project README](../../README.md)
- [Feature documentation](../features/README.md)
- [Technology stack & dependencies](techStack.md) — technologies, library ownership, quality checks, and dependency policy.
- [OpenAPI contract](../../api/openapi.yaml)
- [Deployment guide](../../deploy/README.md)
- [Workspace rules](../../AGENTS.md), [TodoCal rules](../../apps/web/AGENTS.md) and [Expense rules](../../apps/expense/AGENTS.md)

**Maintenance:** Update this guide when file ownership, naming rules, dependency direction or repo top-level structure changes. Keep detailed product behavior in `docs/features/`; avoid repeating every file from the live tree.
