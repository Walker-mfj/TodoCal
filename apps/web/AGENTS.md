<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## TodoCal implementation rules

Mandatory for all frontend changes.

- **No counter-based state or lifecycle workarounds:**
  Do not use artificial counters, sequence numbers,
  or reset/version counters to control rendering,
  remounting, retries, notifications, or event identity.

  Model actual state and lifecycle explicitly.
  Derive values from source data and use real
  event identity when necessary.

  Counters that measure actual events for metrics,
  observability, diagnostics, benchmarks, and
  statistics are allowed.

## TodoCal UI rules

Mandatory for all frontend changes.

- **UI001 — Colors:** Define fixed UI colors only in `../../packages/design-tokens/tokens.css` and `src/shared/styles/todoCalTokens.css` or `src/shared/constants/colorValues.ts` (when CSS variables cannot be used). Reuse semantic tokens, light/dark overrides, currentColor or derived colors. No fixed color literals or duplicate palettes elsewhere. Allow validated user/API colors, test/generated data, intrinsic branding/illustration colors, mask stencil paint and forced-colors system colors. Document other narrow exceptions; preserve API color contracts.
- **UI002 — Skeleton:** Use shared `Skeleton` for initial content, lazy imports, Suspense and missing inline values. No visible text-only placeholders or local skeletons. Match the loaded content’s shape, dimensions and responsive layout; use explicit stack, row or grid spacing rather than inline wrapping. Keep layout stable, retain cached content during refetch, and distinguish empty/error/offline states.
- **UI003 — LoadingIndicator:** Use the shared spinner only for the initiating in-flight action, pending toast or focus settlement. Track action identity; stop on settlement, failure or uncertain/offline states awaiting retry. Preserve labels, timer digits, disabled and retry behavior. No local spinners.
- **UI004 — LoadingPage:** Use shared `LoadingPage` (composing LoadingIndicator) for genuine page/bootstrap loading, including session restoration. Keep existing workspace content during local loading/refetch/mutations; no unnecessary route fallbacks or global overlays. Never flash another account's content.
- **UI005 — Assets:** Prefer Lucide; keep custom static SVG/images in `assets/` (brand/icons/illustrations). No authored image data URIs, Base64 or static inline SVG. Inline SVG is allowed for state-driven internal geometry/progress/interaction, not just size, color or CSS rotation. Use currentColor or token-colored masks for themed icons; external SVGs do not inherit page colors. Reserve `public/` for required stable root-relative URLs; keep Next.js metadata conventions. No duplicate assets or private data in public. See [asset inventory](assets/README.md) for documented paths and exceptions.

- **UI006 — Shared controls:** Use shared `Button`, `Input`, `Select`, `TextArea`, `Checkbox` and `Fieldset` for production JSX rather than direct native elements outside their owners. Preserve native props, refs and semantics; keep feature-specific layout in consumers. Use `FormField` for ordinary labeled controls and `FormLabel` for specialized or standalone labels; unstyled semantic labels may remain native.

- **UI007 — Proportionate testing:** Do not add E2E or browser layout tests solely for minor visual/CSS fixes (spacing, alignment, colors, wrapping, or moving an existing validation message to another row) that do not change user behavior. Review the affected UI manually at relevant viewport sizes and themes when possible; report any unverified visual checks. Use unit/component tests for changed behavior, validation and accessibility semantics. Add E2E coverage only for meaningful user workflows or significant browser-specific, responsive, accessibility or interaction regressions that lower-level tests cannot adequately cover. Keep existing relevant E2E tests and all required CI quality gates enabled.

- **UI008 — Inline feedback:** Use shared `Alert` for inline notice/error surfaces and field errors. Preserve the existing announcement role (or absence of a live region), host semantics and caller-owned retry actions. Keep transient notifications in `Toast`; feature-specific live regions and specialized calendar overlays may retain their own markup.

- **UI009 — Interactive primitives:** Use shared `Collapsible` for native disclosure, `Combobox` for searchable selection and `Switch` for binary preferences. Preserve native keyboard and focus behavior, controlled state and accessible names. Feature owners retain domain options, filtering rules and persistence. Do not use Switch as a substitute for a form Checkbox.

- **UI010 — Style ownership:** Shared primitives own their intrinsic styles and semantic hooks. Use `bindStyles(value)` only to bind local or genuinely shared utility classes; do not add a second control flag or manually attach an owned control class. Keep feature layout in consumers, retain existing semantic selectors needed by integrations, and do not recreate removed form, alert, or spinner styles in utility CSS. Button owns its loading presentation; retain independent LoadingIndicator for legitimate non-button pending states under UI003/UI004.

Loading UI must preserve keyboard behavior, respect reduced motion, expose appropriate aria-busy and accessible status, and hide decorative indicators from assistive technology.

Run format, lint (including UI001–UI005), architecture, typecheck and tests per [quality checks](../../docs/architecture/qualityChecks.md). Review indirect/computed cases and asset ownership manually; automated checks are not exhaustive.
