---
name: create-component
description: Create or promote a reusable React control in the DigitalHome design system.
---

# Create component

Check the component inventory in `packages/ui/src/components` and read `packages/ui/AGENTS.md`. If it needs a particular product's query cache or model, keep the adapter in that app. Define the reusable behavior using native props, accessible labels and callbacks.

Test it from the public subpath in a consumer. Check keyboard focus, disabled and pending states, label association and error announcements. Run `npm run check:ui` and `npm run check:architecture` before the full checks.
