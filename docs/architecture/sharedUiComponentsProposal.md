# Shared UI components — implementation proposal

Status: proposed; documentation only. No implementation is included in the proposal PR.

Baseline: main at `c88e49c`, after PR #67 migrated the remaining native JSX buttons to shared Button.

Related: [folder structure](folderStructure.md), [quality checks](qualityChecks.md), [web implementation rules](../../apps/web/AGENTS.md).

## 1. Goal and non-goals

Apply the same ownership model as Button to reusable form controls and presentation primitives. Each primitive owns its UI behavior, accessibility and colocated CSS. Feature components retain their business logic, data fetching, drafts, validation rules, command lifecycle and context-specific layout.

Preserve existing product behavior, DOM semantics, light/dark appearance, responsive layouts, keyboard interaction, API contracts and persisted data. This is a frontend-only refactor, not a redesign, library replacement, backend change or introduction of a new design system. Do not add a dependency merely to wrap native controls.

Use the existing tokens, Lucide and owned assets, native form controls where appropriate, and the existing shared primitives. Follow UI001–UI005 and the prohibition on artificial lifecycle counters. Keep native props rather than inventing parallel APIs for ordinary HTML attributes.

## 2. Current inventory

The baseline audit counted direct JSX declarations across 58 production TSX files in `apps/web/src`, excluding tests. Counts are source locations, not DOM instances; loops can render multiple instances. Recheck against the implementation branch before migrating.

| Primitive | Baseline | Current consumers / ownership |
|---|---:|---|
| Input excluding checkbox | 26 | Auth, Focus, Settings, TimezonePicker, Notifications, Groups, TaskEditor, CompletionTimeForm, task filters and progress |
| Select | 11 | TimerTaskPicker, SettingsForm, TaskEditorFields, TaskFilters, ProgressPanel, TaskListPanel |
| Checkbox | 4 | SettingsForm, NotificationSettings, TaskEditorFields, TaskDetail |
| TextArea | 1 | TaskEditorFields; same form-control contract as Input and Select |
| Label | 36 | Form controls across the features above; some labels are layout or accessibility-only |
| Fieldset | 4 | SettingsForm, NotificationSettings, Groups, TaskEditor |
| Alert | 15 error + 7 notice class usages | Auth, settings, tasks, calendar, workspace and ValidatedForm; distinguish field errors and transient toasts |
| Collapsible | 2 | NotificationSettings delivery information; CalendarWorkspace unscheduled section |
| Combobox | 1 | TimezonePicker |
| Switch | 1 | WorkspaceSidebar floating focus preference |

`formControls.module.css` owns styles for native input, select, textarea, label and fieldset. `uiPrimitives.module.css` contains the select wrapper/chevron, notice/error styles and form layout helpers. `bindStyles(value, true)` applies the shared control class. Select currently repeats the wrapper at all 11 call sites.

Button is already shared. Dialog, AppDialog, DialogHeading, ContentCard, SidebarPanel, Toast, LoadingIndicator, LoadingPage, LoadingRegion, Skeleton, PriorityBadge, ProgressRing and ValidatedForm already have shared owners; do not create duplicate primitives.

TextArea and Fieldset are included to complete the form-control family. Combobox and Switch have one existing consumer each; their extraction is explicitly in scope as a reusable foundation, rather than evidence of existing cross-feature reuse. Keep their APIs narrow and verify independent, domain-neutral usage in component tests.

## 3. Target ownership

Each styled primitive lives under `apps/web/src/shared/components/<camelCaseName>/`:

- `input/input.tsx`, `input.module.css`, `input.test.tsx`
- `select/select.tsx`, `select.module.css`, `select.test.tsx`
- `checkbox/checkbox.tsx`
- `textArea/textArea.tsx`
- `formField/formField.tsx` (including label/layout support)
- `fieldset/fieldset.tsx`
- `alert/alert.tsx`
- `collapsible/collapsible.tsx`
- `combobox/combobox.tsx`
- `switch/switch.tsx`

Apply the same colocated CSS/test naming to the remaining entries; do not create empty stylesheets or speculative helper directories.

Shared components must not import features, home or app. Reuse global semantic tokens, not fixed color literals. Put intrinsic style in the owning component module and margin, spacing, sizing constraints and feature-specific layouts in the parent module. Maintain kebab-case CSS class names and camelCase paths.

After migration, remove obsolete form-control CSS, the select wrapper selectors and the notice/error styles from the shared utility file only when their consumers have been migrated. Remove the legacy boolean `control` argument of `bindStyles` after every real dependency is replaced (including lingering Button call sites that pass it). Preserve needed feature classes and semantic hooks used by tests and CSS. Keep genuinely generic utilities and document-level styling in the existing shared styles.

## 4. Component contracts

The examples below are proposed public APIs, not current code. Prefer ordinary native attributes and minimal additional props. Retain refs to real DOM elements and do not silently alter native defaults.

### 4.1 Input, Select, TextArea and Checkbox

```tsx
<Input type="number" name="focusMinutes" min={1} required />
<Select name="priority" required>
  <option value="low">Low</option>
  <option value="medium">Medium</option>
</Select>
<TextArea name="description" rows={3} />
<Checkbox name="sound" checked={sound} onChange={onChange} />
```

- Input owns native text, email, password, number, date, time, datetime-local, range and color styling. Preserve native input type, browser picker, autocomplete, step/min/max, required, value/defaultValue, event types, and ref behavior. Do not add a separate DatePicker, Slider or ColorPicker without an actual need.
- Select renders a real select, with its own wrapper and chevron asset. Preserve native options, optgroups, controlled/uncontrolled value, names, validation and refs. The wrapper is not the focusable control. Keep forced-colors, disabled chevron and dark/light behavior; account for existing wrapper class/layout overrides. No duplicate select-wrap at consumers.
- TextArea renders a real textarea and preserves resizing and row/length constraints.
- Checkbox renders a real input of type checkbox with checked/defaultChecked, disabled, required, form name/value and optional accessible label via normal label association. Keep native keyboard and focus behavior. Do not use a Button to simulate a checkbox.
- Native props such as `className`, `aria-invalid`, `aria-describedby`, `id`, `name` and `ref` must reach the correct control. Invalid styling and focus-visible must work even when validation updates DOM attributes directly.

### 4.2 FormField and Fieldset

```tsx
<FormField label="Task title">
  <Input name="title" required />
</FormField>
<Fieldset disabled={saving}>
  {/* Existing native form controls */}
</Fieldset>
```

FormField owns label association, vertical field layout and supported inline/checkbox layout; allow existing explicit label/control association and accessible labels for compact filters. Preserve meaningful standalone labels and specialized feature layouts rather than forcing every label through an unsuitable wrapper. Use stable React IDs when an association needs a generated ID, not counters. Fieldset renders a native fieldset and retains disabled inheritance, legend semantics and native submission behavior.

**ValidatedForm compatibility is a hard gate:** the existing implementation uses `form.elements`, namedItem, native validity, field.labels, direct text nodes of the first label, and portals a validation message into field.parentElement. Wrappers and nested label text can break this behavior. Inspect each affected label and portal target. Keep a native control and correct accessible name; update label/message lookup and error placement explicitly if the new markup requires it. Preserve focus on the invalid field, server field errors, error clearing and existing descriptions (merge owned validation IDs with other aria-describedby IDs rather than discarding them). Avoid duplicate roles, duplicate errors or an alert that changes the field's accessible name.

Do not replace native constraint validation with a new schema/form framework. Feature validation and the existing ValidatedForm remain the owners of their current logic.

### 4.3 Alert

```tsx
<Alert tone="error">Unable to load settings.</Alert>
<Alert tone="info">Your draft is kept.</Alert>
```

Support `info`, `warning`, `error`, and `success` tones using existing semantic tokens (extend the global token file only if required). Use the existing Lucide conventions. Default presentation should preserve current notice/error behavior; icons may be decorative and must not replace accessible text.

Alert owns inline message presentation, not timeout, portal or command behavior. Keep the announcement policy context-sensitive: urgent errors may use alert, routine status may use status, static explanatory content need not be a live region. Do not make every inline notice assertive. Support appropriate block or inline host semantics where needed for the existing ValidatedForm portal. Field-validation messages should remain field-associated and keep their compact layout; do not mechanically turn each into a large alert.

Toast remains the shared owner of transient floating notifications. Do not replace an existing inline recoverable error or conflict action with an auto-dismiss toast. Parent components own retry/discard action layout (e.g. Settings conflict actions and Calendar retry) and handlers.

### 4.4 Collapsible

```tsx
<Collapsible summary="About delivery">
  {/* Delivery information */}
</Collapsible>
<Collapsible
  summary={summary}
  open={unscheduledOpen}
  onOpenChange={setUnscheduledOpen}
>
  {/* Unscheduled tasks */}
</Collapsible>
```

Render native details/summary so keyboard, focus and browser disclosure behavior remain intact. Support controlled open and uncontrolled defaultOpen, summary content (including the task count), refs and contextual content/layout classes. Keep user-controlled disclosure state and existing restoration semantics in CalendarWorkspace. Do not place other interactive controls inside summary or recreate the disclosure with a Button plus custom keyboard logic. Migrate both existing uses.

### 4.5 Combobox

Extract only the reusable UI/interaction mechanics from TimezonePicker into a searchable selection primitive. The initial consumer stays TimezonePicker.

```tsx
<Combobox
  value={selected}
  options={options}
  onChange={setSelected}
  aria-label="Timezone"
/>
```

Use explicit option identities/values and labels; allow domain-provided filtering/search text and display-label resolution where necessary. Preserve free text as search input, not as an unvalidated selected value. The primitive owns input, popup/listbox, highlight and selection, keyboard (ArrowUp/ArrowDown, Enter, Escape, Tab/blur), scrolling, pointer interaction, empty state, disabled/focus state, and accessible combobox/listbox/option relationships including active descendant. Stable option IDs must remain unique even with duplicate labels. Model active option identity and open/search state directly; no artificial counters for rerender/reset. Option position may be derived from the actual ordered list for navigation.

TimezonePicker retains timezone enumeration, canonicalization, alias search, original identifier fallback for the backend, selected value, device timezone action and settings-specific hints. Do not move these domain rules into shared. Preserve selection across alias-equivalent labels and the current keyboard behavior. Combobox should compose Input where appropriate, without nesting labels or creating a second focusable input.

### 4.6 Switch

```tsx
<Switch
  checked={!focusHidden}
  onCheckedChange={onFocusVisibilityChange}
  aria-label="Show floating focus timer"
/>
```

Migrate WorkspaceSidebar's existing Button with role=switch and aria-checked. A button-based Switch can compose shared Button with type=button, the switch role and checked state, while owning its track/thumb CSS. A switch is a binary preference, not a checkbox substitute in an existing form. Preserve controlled state, disabled behavior, accessible label, Space/Enter interaction and visible focus; it must not accidentally submit a form. Keep the floating-widget preference and persistence in the workspace/focus owners, not shared.

## 5. LoadingIndicator and Button boundary

**Keep LoadingIndicator as an independent shared presentation primitive.** Button already composes it for `loading`; it must not become a dependency of LoadingIndicator.

```text
Button -------> LoadingIndicator
LoadingPage --> LoadingIndicator
TimerBar -----> LoadingIndicator
TimerClock ---> LoadingIndicator
```

The current TimerBar and TimerClock render the indicator beside "Confirming completion…" when settling a focus session. LoadingPage renders a larger indicator with a separate status label. Those are not buttons and must remain non-interactive. UI003 also allows pending toast indicators; UI004 governs page loading. Skeleton remains the initial-content placeholder.

- For an actual clickable action, prefer `<Button loading={pending}>Label</Button>`; remove manually nested/duplicated spinners from Button call sites if any remain. The Button owns replacement of its icon, unchanged label, disabled state and aria-busy. Do not reintroduce a caller-managed busy prop.
- For a non-interactive pending state, retain LoadingIndicator directly (or a shared loading/status container when appropriate). Do not use an invisible or disabled Button merely to obtain a spinner.
- Audit direct and indirect LoadingIndicator uses when implementing. Retain valid pending toast, focus settlement and page/bootstrap uses; use Skeleton for initial region loading.
- Maintain action identity, concurrent action independence, reduced motion, accessible status, and stop on settlement/failure/uncertain retry state. Preserve timer digits and the inline spinner geometry.

## 6. Implementation checkpoints

These are independently verifiable checkpoints for the frontend migration. The proposal PR is documentation only. Implementation may use ordered commits within one reviewable PR or separately reviewed, independently complete frontend changes; no partially migrated broken states.

| Checkpoint | Scope | Completion gate |
|---|---|---|
| A — Native form controls | Input, Select, TextArea, Checkbox; all corresponding native control call sites; remove duplicated select wrappers | Native semantics, labels, refs, form validation, focus/invalid/disabled and dark/light layout verified |
| B — Form composition | FormField, Fieldset, ValidatedForm integration; remaining control helper cleanup | Invalid messages and named fields work, no accidental form submit; legacy form controls CSS/helper removed when unused |
| C — Inline feedback | Alert; notice/error call sites, including explicit decision for ValidatedForm field errors | Announcements and retry layout preserved; no duplicate notification/validation messages |
| D — Interactive primitives | Collapsible (2), Combobox (TimezonePicker), Switch (WorkspaceSidebar) | Native disclosure, combobox keyboard/alias selection, switch accessibility and preference persistence verified |
| E — Final ownership audit | LoadingIndicator/Buttons, CSS helpers, production guard and documentation | No duplicate owned CSS, obsolete styles/imports or uncovered direct native control sites within scope |

Implement shared primitives before migrating consumers. Prefer narrow, behavior-preserving changes; inspect computed CSS and actual DOM rather than assuming identical class names guarantee identical rendering. If helper removal has to wait until a later checkpoint, identify the remaining callers and remove it only after migration.

Extend the existing architecture check for the new owned native controls once their migrations are complete: detect JSX opening/self-closing elements outside the owning primitive, with deliberate exceptions for tests, third-party-owned markup and documented semantic uses (e.g. standalone labels or legend/option children where appropriate). Keep negative fixtures and avoid broad bans on legitimate HTML. Do not modify the rules to hide a failure. Any new mandatory rule should be documented in the existing guidance, not a second AGENTS file.

## 7. Tests and acceptance

Run the existing [quality gates](qualityChecks.md), using the pinned formatter and linter: `npm run format:check`, `npm run lint`, `npm run check:architecture`, `npm run typecheck`, `npm test`, `npm run build` from apps/web; `make test-e2e` with isolated test databases, not production.

- Component tests: native refs, controlled/uncontrolled values, disabled/required, name/form submission, invalid attributes, existing aria descriptions, native select options/chevron and text area behavior, checkbox keyboard interaction, FormField label association and Fieldset disabled inheritance.
- ValidatedForm: missing/invalid value, min/max/length, named server field error, focus, clear-on-input, error association, select wrapper placement and accessibility. Keep existing tests and strengthen regression coverage rather than deleting assertions.
- Alert: tone, live-region semantics, inline field errors, conflict and retry actions; no duplicate Toast.
- Collapsible: keyboard, controlled/uncontrolled open, native toggle event, content and count retained.
- Combobox: typing/filtering, empty, duplicate labels/stable identities, arrow navigation, Enter/Escape/blur/Tab, scroll, pointer, disabled and timezone canonical/alias/backend fallback; "Use device timezone" still works.
- Switch: keyboard/click, checked state, disabled, accessible name, no submit and floating-widget preference persistence.
- Loading: existing Button concurrency/settlement behavior, TimerBar/TimerClock layout, pending toasts and bootstrap. No button rendered for a non-interactive spinner.
- Browser: auth, task creation/edit, recurrence and completion, group create/edit/delete, settings and notification save/retry, filters/pagination, Focus timer and widget, calendar unscheduled expansion, dark/light, mobile layout, keyboard/focus and axe checks. Verify the UI with real browser screenshots/computed layout. No arbitrary timeout increases or quality gate bypass.

Acceptance requires all migrated callers to use the intended shared primitive, except explicit semantic exceptions; native browser contracts and feature behavior preserved; obsolete component-specific selectors removed from shared utility CSS; relevant tests and full CI green. No backend, API schema, production config or unrelated feature changes.

## 8. Proposal review checklist

- [ ] Agree on primitive APIs and the boundary between shared UI and domain owners.
- [ ] Approve the form validation compatibility plan before markup changes.
- [ ] Approve Collapsible, Combobox and Switch in scope, including their current single-consumer exceptions.
- [ ] Agree to retain independent LoadingIndicator and audit Button action usage.
- [ ] Confirm the cleanup and guard strategy and implementation checkpoints.
- [ ] Require verified formatting, lint, architecture, typecheck, unit/build and browser regression results before merging implementation.
