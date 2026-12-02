<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## TodoCal implementation rules

Mandatory for all frontend changes.

- **No counters:** Do not introduce or use counters in any implementation. This includes manually incremented or decremented state, refs, module variables, sequence numbers, reset/version counters, and counters automatically changed on each render. Do not use counters to force rendering, remounting, retries, notification delivery, or event identity. Model actual state and lifecycle explicitly, derive values from source data, and use real event identity when necessary. Redesign any proposed counter-based solution rather than introducing an exception.

## TodoCal UI rules

Mandatory for all frontend changes.

- **UI001 — Colors:** Define fixed UI colors only in `src/shared/styles/tokens.css` or `src/shared/constants/colorValues.ts` (when CSS variables cannot be used). Reuse semantic tokens, light/dark overrides, currentColor or derived colors. No fixed color literals or duplicate palettes elsewhere. Allow validated user/API colors, test/generated data, intrinsic branding/illustration colors, mask stencil paint and forced-colors system colors. Document other narrow exceptions; preserve API color contracts.
- **UI002 — Skeleton:** Use shared `Skeleton` for initial content, lazy imports, Suspense and missing inline values. No visible text-only placeholders or local skeletons. Keep layout stable, retain cached content during refetch, and distinguish empty/error/offline states.
- **UI003 — LoadingIndicator:** Use the shared spinner only for the initiating in-flight action, pending toast or focus settlement. Track action identity; stop on settlement, failure or uncertain/offline states awaiting retry. Preserve labels, timer digits, disabled and retry behavior. No local spinners.
- **UI004 — LoadingPage:** Use shared `LoadingPage` (composing LoadingIndicator) for genuine page/bootstrap loading, including session restoration. Keep existing workspace content during local loading/refetch/mutations; no unnecessary route fallbacks or global overlays. Never flash another account's content.
- **UI005 — Assets:** Prefer Lucide; keep custom static SVG/images in `assets/` (brand/icons/illustrations). No authored image data URIs, Base64 or static inline SVG. Inline SVG is allowed for state-driven internal geometry/progress/interaction, not just size, color or CSS rotation. Use currentColor or token-colored masks for themed icons; external SVGs do not inherit page colors. Reserve `public/` for required stable root-relative URLs; keep Next.js metadata conventions. No duplicate assets or private data in public. See [asset inventory](assets/README.md) for documented paths and exceptions.

Loading UI must preserve keyboard behavior, respect reduced motion, expose appropriate aria-busy and accessible status, and hide decorative indicators from assistive technology. Keep the button's default padding, place a visible spinner in normal layout before the full label with the standard button gap, and center the combined content. Do not reserve empty spinner space, truncate the label, or add symmetric spinner padding.

Run format, lint (including UI001–UI005), architecture, typecheck and tests per [quality checks](../../docs/architecture/qualityChecks.md). Review indirect/computed cases and asset ownership manually; automated checks are not exhaustive.
