---
name: create-feature
description: Implement a DigitalHome product feature in a Next.js app, including owner boundaries and behavioral tests.
---

# Create feature

Identify the target app and read its AGENTS.md and relevant feature contracts. Keep the route thin. Put behavior in `src/features/<feature>` and expose intentional entry points at its `index.ts`. Put orchestration across TodoCal features in `home`.

Separate query data by user ID. Reset or cancel stale requests when the account changes. Keep local drafts distinct from server state and retain input after uncertain writes. Add a colocated Vitest scenario and run `npm run check`. Use the browser suite for an actual journey.
