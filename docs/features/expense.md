# Expense

The Vietnamese interface offers two separate ledgers. The original device ledger stays at `digitalhome:expense:v1` on its original browser origin. Selecting the account ledger never uploads, merges or deletes device entries.

## Account ledger

- Sign in or create an account. The first visit provisions cash, bank and e-wallet accounts and standard categories. Add wallets with an opening balance and choose a color for each new income or expense category.
- Record, edit or remove income, expenses and transfers. Enter whole VND. A transfer is one transaction referencing two different wallets. It changes both balances without changing total income, expenditure or net worth.
- Choose a month for the dashboard and category report. Review the time trend and set monthly spending limits for expense categories. Reports use calendar dates and integer arithmetic.
- A stale revision requires a reload. For uncertain writes, retry the original command with its original key. The server returns the current ledger on replay. Switching accounts invalidates the previous owner's request function and UI.

## Data and release

The [contract](../../api/expense.openapi.yaml) exposes authenticated GET and POST on `/api/v1/expenses`. Writes use the owner ID, CSRF token, current ledger revision and an idempotency key. All wallet, category and transaction references include the authenticated user.

Each amount fits a safe JavaScript integer. Totals use bigint. To keep full snapshots bounded, each user can have up to 100 wallets, 200 categories, 10,000 transactions and 2,400 monthly budget records. New rows above these limits are rejected.

Migration 41 creates the `expense` schema. Follow the [deployment guide](../../deploy/README.md) for database backup, offline migration and readiness before exposing the UI. Revert the frontend first if a rollout fails. Keep the new tables during application rollback. The down migration deletes Expense records and is intended for disposable test databases.

## Linked apps and budget alerts

At `/expense`, TodoCal and Expense share their host-only browser session, Web Lock and cross-tab account events. Moving between the two loads a new document. A change of user discards the old account's request scope. No identity token is passed in a URL. This sign-in flow requires the same origin. Separately hosted domains would need their own identity integration.

Open **Ngân sách** to set a category limit. Expense shows an in-app warning for limits reached in the current calendar month. The notification button opts the open tab into device alerts for new crossings during this visit. The device alert contains no amount, category or account name. If the browser declines permission, the in-app status remains available. There is no background budget scheduler. TodoCal reminders retain their existing push subscription.
