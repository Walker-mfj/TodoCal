---
name: database-migration
description: Add a PostgreSQL migration to the DigitalHome Go API and verify upgrade and deployment impact.
---

# Database migration

Read the embedded migrator and latest files in `apps/api/internal/database/migrations`. Add a new version. Preserve the bytes and checksums of applied versions. Include ownership in foreign keys across account-scoped tables. Review dependent data lifecycle and backup checks.

Exercise a fresh database and an upgrade on disposable Compose storage. Use a unique `COMPOSE_PROJECT_NAME` and unused `POSTGRES_HOST_PORT` for `make test-integration`. Review `deploy/lightsail/releaseImpact.py` and document maintenance, validation and restore steps. Never point test resets at a user database.
