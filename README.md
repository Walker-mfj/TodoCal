# TodoCal

[Open TodoCal](https://todocal.digitalhome.workers.dev/)

Plan tasks in day, week, or month views, schedule recurring work, and track completion over time. An optional Pomodoro timer records focus sessions.

TodoCal uses Next.js, a Go REST API, and PostgreSQL.

## Run locally

Install Go 1.26+, Node.js 24+ with npm, Docker with Compose, and Make.

From the repository root, set up the database and start the API.

```sh
cp .env.example .env
make db-up
make migrate
make api-dev
```

In a second terminal, start the frontend from the repository root.

```sh
npm ci --prefix apps/web
make web-dev
```

Open [http://localhost:3000](http://localhost:3000) and create an account. Use the hostname in `APP_ORIGIN` (default `localhost`) so sign-in requests reach the API with the expected origin.

## Documentation

- [Features and usage](docs/features/README.md)
- [Project structure](docs/architecture/folderStructure.md)
- [REST API specification](api/openapi.yaml)
- [Tests and quality checks](docs/architecture/qualityChecks.md)
- [Deployment guide](deploy/README.md)
