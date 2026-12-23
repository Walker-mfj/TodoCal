---
name: ui-review
description: Review DigitalHome screens and primitives for UI001–UI010, accessibility, keyboard use and responsive behavior.
---

# Ui review

Read root UI rules and `packages/ui/AGENTS.md`. Inspect the actual changed surface at narrow and desktop widths. Follow focus through disclosure, validation, confirmation and cancellation. Check dark mode where supported, reduced motion and long translated labels.

Run `npm run check:ui`. Inspect indirect computed styles and lazy or error states the checker cannot infer. Report reproducible defects with paths. Follow UI007 when deciding whether browser coverage is warranted.
