# Architecture and quality checks

Follow [Web AGENTS.md](../../apps/web/AGENTS.md) for implementation and UI rules, [folder structure](folderStructure.md) for ownership and dependency boundaries, and [feature contracts](../features/README.md) for product behavior.

## Local and CI checks

Run these commands from the repository root:

| Check | Command |
|---|---|
| Install frontend dependencies | `(cd apps/web && npm ci)` |
| Web format and lint | `(cd apps/web && npm run format:check && npm run lint)` |
| Architecture and regression fixtures | `make check-web-architecture check-go-architecture` |
| Web types, unit tests and build | `make typecheck test-web build-web` |
| Go format and lint | `make format-go-check lint-go` |
| Go vet, race tests and build | `(cd apps/api && go vet ./... && go build ./...)`, then `make test-go build-api` |
| Database integration | `make test-integration` |
| Browser tests (Chromium, Firefox, WebKit) | `make test-e2e` |

- Web lint includes UI checks and their regression fixtures. Architecture checks enforce import boundaries and shared control ownership. Review indirect/computed cases manually.
- Apply local fixes with `npm run format` or `npm run lint:fix` in `apps/web`. CI checks are read-only. Use the locked npm tool versions and the Go linter version in `scripts/tools/golangci-lint.version` with `apps/api/.golangci.yml`.
- Follow UI007 for E2E scope; see the [E2E guide](../../apps/web/tests/e2e/README.md) for test organization. Keep existing required CI checks enabled.
- After an OpenAPI contract change, run `make generate-api-types`.

## Test isolation

Integration and E2E runners use dedicated test databases, never production databases. To isolate a run from the development database, choose an unused Compose project and host port:

```sh
COMPOSE_PROJECT_NAME=todocal-refactor POSTGRES_HOST_PORT=55439 make test-integration
COMPOSE_PROJECT_NAME=todocal-refactor POSTGRES_HOST_PORT=55439 make test-e2e
```

The default database port is 55432. Browser runners share web/API ports 3002/18080; run them sequentially.
