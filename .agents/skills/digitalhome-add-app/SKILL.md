---
name: digitalhome-add-app
description: Add or migrate a frontend into this DigitalHome npm workspace. Use when creating an app alongside TodoCal and Expense, wiring shared packages or extending app coverage in CI.
---

# Add a DigitalHome app

1. Read the root `AGENTS.md`, `docs/architecture/folderStructure.md` and the installed Next.js guides relevant to the change. Inspect `apps/expense` for the minimal configuration. Keep product features, storage keys, auth policy and branding out of the template.
2. Create `apps/<name>` with a private manifest, a unique `@digitalhome/<name>` package name, its own development port and a `tsconfig.json` extending `../../tsconfig.base.json`. Register the app in root `workspaces`. Keep its React, React DOM and Next.js versions aligned with the other apps.
3. Declare each consumed workspace in the app manifest at its local version. Use public imports such as `@digitalhome/ui/Button`. In the layout load `@digitalhome/design-tokens/tokens.css` and `@digitalhome/design-tokens/reset.css` before app styles. Keep server endpoints and generated models in the consuming app. Choose a unique storage namespace if persisting local data.
4. Add root dev and build scripts and include the app in `npm run build`. Add a `typecheck` script in its manifest. From the root, run `npm install` to update `package-lock.json`. Check the diff for unintended dependency changes. Keep a single frontend lockfile.
5. Place tests under `src` with a `.test.ts` or `.test.tsx` suffix. For browser journeys, reuse `tests/web/browsers.ts`, reserve a separate port and extend the browser job in `.github/workflows/ci.yml`. Keep deployment targets and secrets specific to each product.
6. Run `npm ci`, `npm run check` and `npm run build` at the root. Verify one real user workflow and record the URL, runtime prerequisites and storage behavior in `README.md`.
