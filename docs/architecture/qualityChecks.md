# Architecture and quality checks

The product contracts are in [docs/features](../features/README.md). A structural change preserves the currently shipped workflows, including recurring edits from a selected occurrence onward, scheduled notifications and session renewal.

## Where changes belong

- **Web:** `app` wires routes/providers, `home` composes features, and `shared` contains domain-independent mechanisms and reused presentation. Features may use another feature's public `index.ts`; they cannot import its private components, hooks, types or styles. The same rule applies to colocated tests. Tests that mount the whole provider tree belong with the app composition. The calendar owns its slot/preview inputs; the task editor owns drafts and the exact payload/key of an uncertain save. Focus owns the server clock anchor shared by its displays.
- **Go:** HTTP controllers call services; services run account-owned workflows in repository-backed transactions. Recurrence creation, materialization, edits and stop/restore live in separate files in the same service package. Planning reports, settlements and snapshots share the original transaction machinery. Moving a function must preserve account locking, bounded catch-up, revision checks, journal writes and idempotent command receipts.
- **Generated code:** edit `api/openapi.yaml`, then run `make generate-api-types`. Commit the generated TypeScript only when the contract changes.

## Local and CI checks

| Check | Command from the repository root |
|---|---|
| Install exact frontend dependencies | `cd apps/web && npm ci` |
| Frontend formatting and lint | `cd apps/web && npm run format:check && npm run lint` |
| Frontend and Go import boundaries, including negative fixtures | `make check-web-architecture check-go-architecture` |
| TypeScript, unit tests and production build | `make typecheck test-web build-web` |
| Go formatting and lint | `make format-go-check lint-go` |
| Go analysis, builds and race tests | `(cd apps/api && go vet ./... && go build ./...)`, then `make test-go build-api` |
| Database integration | `make test-integration` |
| Browser workflows and layout checks | `make test-e2e` (Chrome, Firefox and WebKit) |

Run `npm run format` or `npm run lint:fix` in `apps/web` to apply local fixes. CI runs read-only checks. Oxfmt and Oxlint versions come from the npm manifest and lockfile. Oxlint checks hooks, Next.js, TypeScript and module cycles. React Compiler-specific purity/immutability, render-time ref and effect-state rules are outside this migration; the app does not enable React Compiler. Hook ordering and effect dependencies are enforced. The additional TypeScript import check resolves path aliases and feature boundaries, including cycles between features whose individual modules are acyclic.

The Go linter uses the checked-in configuration in `apps/api/.golangci.yml`. The local installer and CI both read `scripts/tools/golangci-lint.version`. On macOS/Linux, the first local run downloads the release binary for the current platform, verifies its published checksum, and caches it under `.local/tools`. No runtime Go dependency is added.

The integration and browser scripts use only the project's dedicated test databases. To run them on a separate volume while another checkout has its database open, supply a unique Compose project and free local port, for example:

```sh
COMPOSE_PROJECT_NAME=todocal-refactor POSTGRES_HOST_PORT=55439 make test-integration
COMPOSE_PROJECT_NAME=todocal-refactor POSTGRES_HOST_PORT=55439 make test-e2e
```

The default database port remains 55432. Browser suites still share local web/API ports 3002/18080; run them sequentially. These commands never need a production database URL.

## E2E test scope

Follow [UI007 in apps/web/AGENTS.md](../../apps/web/AGENTS.md#todocal-ui-rules). Do not create new browser tests solely for minor visual changes such as spacing, alignment, colors or validation-message wrapping. Prefer manual visual verification and unit/component tests for any changed behavior or accessibility semantics. Reserve new E2E coverage for meaningful workflows and significant browser-dependent regressions that lower-level tests cannot adequately cover. This limits new test creation, not execution of existing E2E suites or other CI checks.

## Frontend UI checks

The mandatory UI001–UI010 rules are defined in [apps/web/AGENTS.md](../../apps/web/AGENTS.md#todocal-ui-rules). `npm run lint` runs `check:ui` and its regression fixtures. Automated checks cover direct color literals, loading JSX, route fallbacks and static SVG/image literals; review indirect expressions, action ownership and asset placement manually.

The architecture check also guards native button, input, select, textarea, fieldset, details and summary JSX, and literal combobox/switch roles outside their shared owners. Tests and unstyled semantic labels are intentionally not banned. Computed roles and component behavior still require review.

## Shared UI ownership

The shared form controls, FormField/FormLabel, Fieldset, Alert, Collapsible, Combobox and Switch live in their own component folders with colocated CSS/tests. Button owns the control hook and loading state; the single-argument class binding helper retains semantic class names alongside CSS Modules. The remaining shared utility stylesheet contains reusable layout, typography, brand and progress utilities, not native control or alert styles.

LoadingIndicator remains independent. Its current production consumers are Button (in-flight action), LoadingPage (bootstrap), TimerBar and TimerClock (focus settlement), and HomePage (pending calendar-save toast). No clickable consumer needs a separately nested spinner. Retain these non-button uses rather than simulating them with disabled Buttons.

TaskDetail's plain native label for confirmation of completed-occurrence deletion is an intentional semantic exception. Form-field errors retain their association and semantic hook; feature-specific layout and retry actions remain with their owners. Verify layout, focus, light/dark and responsive behavior manually when possible; UI007 limits new cosmetic E2E coverage.
