# DigitalHome

This repository contains TodoCal, Expense and the packages they share. Use Node.js 24+ and npm from the repository root. If you use nvm, run `nvm use` first.

```sh
npm ci
```

## Expense

```sh
npm run dev:expense
```

Open [Expense](http://127.0.0.1:3001). Choose **Mở sổ trên thiết bị** for the local ledger. Browser storage belongs to its hostname and port. Clearing site data removes those entries. The app never silently uploads them.

To run the account-backed version on that port, use the database setup below and start the API with `make api-dev APP_ORIGIN=http://127.0.0.1:3001`. Use a single matching origin for each API process. Sign in with an existing account or create one to use [wallets, transfers, categories, budgets and reports](docs/features/expense.md).

## TodoCal

[TodoCal](https://todocal.digitalhome.workers.dev/) lets you plan tasks, schedule recurring work, track completion and record focus sessions with an optional Pomodoro timer.

Install Go 1.26+, Docker with Compose and Make. For a fresh checkout, create `.env` from `.env.example`. Start PostgreSQL and the Go API from the repository root.

```sh
make db-up
make migrate
make api-dev
```

In a second terminal, run `npm run dev:web` and open [TodoCal](http://localhost:3000). Use the hostname in `APP_ORIGIN` so sign-in requests reach the API with the expected origin.

## Workspace

| Path | Responsibility |
|---|---|
| `apps/web`, `apps/api` | TodoCal frontend and Go service |
| `apps/expense` | Expense frontend |
| `packages/ui`, `packages/design-tokens` | React controls, CSS variables, themes and reset |
| `packages/utils`, `packages/api-client` | Browser helpers, calculations, JSON transport and query helpers |
| `packages/auth-client`, `packages/tooling` | Account session handling and workspace quality checks |

Run `npm run check` for frontend quality checks and tests. Run `npm run build` for both Next.js apps or `npm run build:web` and `npm run build:expense` separately. The production workflow publishes TodoCal only. Successful CI on `main` still triggers the TodoCal release workflow, including changes confined to Expense.

- [Project structure and package boundaries](docs/architecture/folderStructure.md)
- [Tests and quality checks](docs/architecture/qualityChecks.md)
- [Adding another app](.agents/skills/digitalhome-add-app/SKILL.md)
- [TodoCal features](docs/features/README.md), [REST API](api/openapi.yaml) and [deployment guide](deploy/README.md)
