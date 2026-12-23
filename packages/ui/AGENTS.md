# Shared React controls

Apply [UI001–UI010](../../AGENTS.md#frontend-ui-rules) to every primitive. Keep each control in `src/components/<Name>/index.tsx`. The package exposes these folders as `@digitalhome/ui/<Name>`. Use relative imports inside the package.

Keep feature options, translations and data fetching in consumers. Accept labels, slots, native ARIA attributes and callbacks as needed. Give controls semantic defaults, forward refs and test keyboard and disabled states. Put intrinsic styles beside the component. Preserve the global hooks that TodoCal uses for layout.

When moving a native element into a new primitive, update its owner and regression fixtures together in `packages/tooling/checkArchitecture.mjs` and `checkArchitecture.test.mjs`. Check both apps after changing a shared prop or style.
