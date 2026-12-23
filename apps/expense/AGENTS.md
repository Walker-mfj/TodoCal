<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Expense

Follow the [workspace rules](../../AGENTS.md). Keep the interface in Vietnamese, amounts in whole VND and dates in the user's local calendar. Treat server revisions as authoritative. Bind commands to the active account, preserve idempotency keys on uncertain retries, and exclude transfers from income and expenses. Keep anonymous browser entries separate from account data.

Preserve existing entries when local storage is unavailable or unreadable. Cover data changes with `npm run test:expense` and verify the browser workflow with `npm run test:e2e:expense` from the repository root.
