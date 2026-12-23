# Expense releases

The [Expense workflow](../../.github/workflows/deployExpense.yml) publishes a private, assets-only Worker called `digitalhome-expense`. The [TodoCal gateway](../cloudflare/worker.mjs) mounts it at `/expense` through an optional [Cloudflare service binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/http/). Both sites run on the same origin and use the existing `/api/v1` proxy. Treat both frontend releases as trusted code with access to that origin.

Only GET and HEAD for the Expense path reach the static service. The gateway strips the mount prefix, maps the entry point to `/index.html` and builds a fresh request without viewer headers or query strings. The private Worker disables its public hostname, preview URLs and [automatic HTML redirects](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/). TodoCal keeps the push service worker at `/sw.js`.

## First activation

1. Leave the repository variable `NEXT_PUBLIC_EXPENSE_ENABLED` unset or `false`. Let the existing main workflow deliver the shared API and database migration. Check that `/api/readyz` returns 200 and an unauthenticated GET to `/api/v1/expenses` returns 401.
2. In the production environment, set `CLOUDFLARE_ACCOUNT_ID` to the account hosting TodoCal. The existing `CLOUDFLARE_API_TOKEN` secret must be able to publish Workers in that account. Keep both products in the same account.
3. Dispatch **Deploy Expense** on the latest tested `main`. The workflow requires successful CI for that exact commit, validates the integrated static export and publishes the private Worker. At this point there is no public Expense endpoint.
4. Set the repository variable `NEXT_PUBLIC_EXPENSE_ENABLED=true` and dispatch **CI** on `main`. The normal TodoCal release enables the app switcher and the `EXPENSE` binding together. Its smoke check verifies the mounted HTML, application script and security headers.
5. Open [Expense](https://todocal.digitalhome.workers.dev/expense) with a test account. Check account switching, sign-out, ledger persistence after reload and navigation back to TodoCal.

## Subsequent releases and rollback

Run **Deploy Expense** on tested `main` for Expense-only releases. It verifies the current main head immediately before publishing. With the binding live, it retains the previous two static dependency sets and checks the published build ID, manifest, HTML and scripts. Keep the API compatible with already open tabs. An API change still follows the existing backend release and migration procedure.

For an Expense regression, restore the last working private Worker version in Cloudflare, then verify the mounted page. To remove public access and the switcher, set `NEXT_PUBLIC_EXPENSE_ENABLED=false` and rerun **CI** on main. Confirm the gateway rollout before removing a private Worker. The database and ledgers remain intact.

## Local verification

Run these commands at the repository root on Node.js 24. The final command validates packaging locally.

```sh
npm ci
npm ci --prefix deploy/cloudflare
npm test --prefix deploy/cloudflare
STATIC_EXPORT=true EXPENSE_INTEGRATED=true npm run build:expense
node deploy/expense/release.mjs prepare
deploy/cloudflare/node_modules/.bin/wrangler deploy --dry-run --config deploy/expense/wrangler.jsonc
```
