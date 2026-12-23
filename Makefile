SHELL := /bin/sh
.DEFAULT_GOAL := help
-include .env
export
DATABASE_URL ?= postgres://focus:focus_local_only@localhost:55432/focus?sslmode=disable
APP_ORIGIN ?= http://localhost:3000
API_ADDR ?= 127.0.0.1:8080

.PHONY: help db-up migrate api-dev test-go test-integration build-api
help:
	@echo 'Commands: db-up migrate api-dev test-go test-integration build-api web-dev expense-dev typecheck test-web test-expense build-web build-expense check-workspace test-e2e lint-go format-go-check check-go-architecture check-web-architecture'
db-up:
	docker compose up -d --wait
migrate:
	cd apps/api && go run ./cmd/api -migrate
api-dev:
	cd apps/api && go run ./cmd/api
test-go:
	cd apps/api && TEST_DATABASE_URL= go test -race -count=1 ./...
test-integration:
	sh scripts/testIntegration.sh
build-api:
	mkdir -p .local
	cd apps/api && go build -o ../../.local/focus-api ./cmd/api

.PHONY: web-dev expense-dev typecheck test-web test-expense build-web build-expense generate-api-types check-workspace
web-dev:
	npm run dev:web
expense-dev:
	npm run dev:expense
typecheck:
	npm run typecheck
test-web:
	npm run test:web
test-expense:
	npm run test:expense
build-web:
	npm run build:web
build-expense:
	npm run build:expense
generate-api-types:
	npm run generate:api
check-workspace:
	npm run check

.PHONY: test-e2e
test-e2e:
	sh scripts/testE2e.sh $(E2E_ARGS)

.PHONY: test-operations
test-operations: build-api
	python3 scripts/testOperations.py

.PHONY: test-load
test-load:
	python3 scripts/testLoad.py

GO_LINT_VERSION := $(strip $(shell cat scripts/tools/golangci-lint.version))
GO_LINT_BIN := .local/tools/golangci-lint-$(GO_LINT_VERSION)

.PHONY: lint-go format-go-check check-go-architecture check-web-architecture
$(GO_LINT_BIN): scripts/installGoLint.sh scripts/tools/golangci-lint.version
	sh scripts/installGoLint.sh
lint-go: $(GO_LINT_BIN)
	cd apps/api && ../../$(GO_LINT_BIN) run ./...
format-go-check:
	cd apps/api && unformatted=$$(gofmt -l .) && { test -z "$$unformatted" || { echo "$$unformatted"; exit 1; }; }
check-go-architecture: $(GO_LINT_BIN)
	cd apps/api && ../../$(GO_LINT_BIN) run --enable-only depguard ./...
	python3 -B scripts/testGoArchitecture.py $(GO_LINT_BIN)
check-web-architecture:
	npm run check:architecture
