# Architecture and quality checks

Follow [workspace AGENTS.md](../../AGENTS.md) for implementation and UI rules, [folder structure](folderStructure.md) for ownership and dependency boundaries, and [feature contracts](../features/README.md) for product behavior.

## Local and CI checks

Run these commands from the repository root:

| Check | Command |
|---|---|
| Install frontend dependencies | `npm ci` with Node.js 24+ |
| All frontend checks and builds | `npm run check && npm run build` |
| Workspace format and lint | `npm run format:check && npm run lint` |
| Architecture and regression fixtures | `make check-web-architecture check-go-architecture` |
| All workspace types | `npm run typecheck` |
| TodoCal and shared package tests, TodoCal build | `make test-web build-web` |
| Expense tests and build | `make test-expense build-expense` |
| Go format and lint | `make format-go-check lint-go` |
| Go vet, race tests and build | `(cd apps/api && go vet ./... && go build ./...)`, then `make test-go build-api` |
| Database integration | `make test-integration` |
| TodoCal browsers with isolated API and database | `make test-e2e` |
| Expense browsers with isolated local storage | `npm run test:e2e:expense` |

- Install Chromium, Firefox and WebKit locally with `npx playwright install` for browser tests. CI runs Chromium on pull requests and all three browsers on main.
- Web lint includes UI checks and their regression fixtures. Architecture checks enforce import boundaries and shared control ownership. Review indirect/computed cases manually.
- Apply local fixes with `npm run format` or `npm run lint:fix` in the repository root. Use the locked npm tool versions and the Go linter version in `scripts/tools/golangci-lint.version` with `apps/api/.golangci.yml`.
- Follow UI007 for E2E scope; see the [E2E guide](../../apps/web/tests/e2e/README.md) for test organization. Keep existing required CI checks enabled.

## Generated files, deployment and performance

Run drift checks on a clean checkout. After `npm ci` the web job verifies that Git tracks the generated file, regenerates the types and fails on a diff. Commit regenerated types alongside contract changes.

| Owner | Entry point from the repository root | Coverage |
|---|---|---|
| OpenAPI / web | `git ls-files --error-unmatch -- apps/web/src/shared/api/apiTypes.generated.ts && make generate-api-types && git diff --exit-code -- apps/web/src/shared/api/apiTypes.generated.ts` | Tracked and formatted web schema types |
| Time zones / both runtimes | `node scripts/generateTimezoneAliases.mjs --check && node --test scripts/generateTimezoneAliases.test.mjs` | Pinned aliases and generation fixtures |
| Web tooling | `npm run test:quality-tools` and `python3 scripts/testE2eRunner.py` | Lint and format fixtures, browser runner lifecycle |
| Cloudflare | `node --test deploy/cloudflare/*.test.mjs` | Frontend deployment tooling |
| Lightsail | `(cd deploy/lightsail && bash -n publish.sh && python3 -m unittest -v testDeploy testTrigger testPublish testBlueGreen)` | Host deployment tests. The [API job](../../.github/workflows/ci.yml) also verifies systemd units on Linux. |
| Lifecycle | [Generate the telemetry log and run the audit](../../deploy/lifecycle/README.md#reproduce-the-local-checks), then `sh deploy/lifecycle/rehearseRecovery.sh` | Offline SQL and alert checks plus synthetic recovery on disposable Compose only |
| Scheduler | `bash scripts/benchmarkScheduler.sh` | Deadline query plans on a dedicated benchmark database |
| Local load | `make test-load` | Bounded acceptance workload |
| Performance | [Harness guide](../../tests/performance/README.md) and [CI job](../../.github/workflows/ci.yml). Run `tests/performance/run.sh up`, `tests/performance/run.sh test`, then `tests/performance/run.sh down` | Isolated fixtures and deterministic budgets. CI also checks runner scripts, policies and k6 thresholds. |

## Test isolation

Integration and E2E runners use dedicated test databases, never production databases. To isolate a run from the development database, choose an unused Compose project and host port:

```sh
COMPOSE_PROJECT_NAME=todocal-refactor POSTGRES_HOST_PORT=55439 make test-integration
COMPOSE_PROJECT_NAME=todocal-refactor POSTGRES_HOST_PORT=55439 make test-e2e
```

The default database port is 55432. TodoCal uses ports 3002 and 18080 for browser tests. Expense starts its own Next.js server on port 3003 and needs no database.

## Shared account and Expense coverage

Run `npm run generate:api` from the root after a change to any of the three OpenAPI documents. Review the generated clients in `apps/web/src/shared/api`, `packages/auth-client/src` and `apps/expense/src/shared/api`. The isolated integration suite covers identity and account-scoped financial operations. Run `E2E_APP=expense make test-e2e` to exercise account registration and storage with an isolated API. The fast standalone `npm run test:e2e:expense` exercises the device ledger only.

## Integrated release checks

`E2E_APP=ecosystem make test-e2e` starts the isolated API, TodoCal and a second Next.js server on 3004. It mounts Expense at `/expense`. CI runs the full TodoCal, integrated and Expense suites in separate databases so their registrations never share rate-limit state. To focus on session sharing use `E2E_APP=ecosystem sh scripts/testE2e.sh --project=chromium ecosystem.spec.ts`.

Exercise deployment routing with `node --test deploy/cloudflare/*.test.mjs`. See [Expense deployment](../../deploy/expense/README.md) for local export verification and activation order.
