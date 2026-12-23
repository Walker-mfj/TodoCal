# TodoCal assets

- The light login screen uses `brand/todocalLogo.webp`.
- The sidebar and dark login screen use `brand/calendarCheckmark.webp`. The sidebar wordmark is theme-aware text with a blue gradient accent.
- `icons/androidChrome192x192.png` and `icons/androidChrome512x512.png`: installation icons referenced by `src/app/manifest.ts`.

When the original PNGs in `brand/` change, regenerate both WebP files at quality 90. Preserve the aspect ratios and use widths of 108 px for the icon and 756 px for the logo, three times their display widths. The static export serves these files directly.

Components and the manifest import their assets directly. Next.js emits their public URLs during the build; these imported files do not need to be placed in `public/`.

The browser favicon (`src/app/favicon.ico`) and Apple icon (`src/app/apple-icon.png`) stay in the App Router directory so Next.js generates their metadata links automatically.

The favicon contains 16×16, 32×32, and 48×48 images exported from `icons/androidChrome512x512.png`.

## Asset inventory and URL contracts

Follow [UI005 in AGENTS.md](../../../AGENTS.md#frontend-ui-rules).

- [Shared chevron](../../../packages/ui/assets/icons/chevronDown.svg): monochrome CSS mask stencil; its black stroke defines opacity only. Shared select wrappers provide semantic paint, with ButtonText in forced-colors mode. The bundler emits the URL for normal and static builds.
- `public/sw.js`: stable `/sw.js` URL for service worker registration and scope. Document new stable URLs and their consumers/cache policy here.
- LoadingIndicator uses Lucide LoaderCircle; TimerClock renders its state-driven progress ring inline. Neither needs a separate asset file.

References: [Next.js public folder](https://nextjs.org/docs/app/api-reference/file-conventions/public-folder), [App Router icon metadata](https://nextjs.org/docs/app/api-reference/file-conventions/metadata/app-icons).
