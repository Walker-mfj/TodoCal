import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSource, checkUi } from "./checkUi.mjs";
await test("rejects local colors and content loading but allows operation status and data", () => {
  assert.ok(checkSource("a.module.css", "a { color: #fff; }").length);
  assert.ok(checkSource("a.tsx", "const a = <p>Loading tasks…</p>").length);
  assert.equal(
    checkSource(
      "a.tsx",
      "const a = <button><LoadingIndicator/>Saving…</button>",
    ).length,
    0,
  );
  assert.equal(
    checkSource("a.module.css", "a { color: var(--color-ink); }").length,
    0,
  );
  assert.equal(
    checkSource("a.tsx", "const a = <i style={{color: group.color}} />").length,
    0,
  );
});
await test("recognizes expression and suspense placeholders without rejecting accessible text or anchors", () => {
  for (const source of [
    'const a=<p>{"Loading tasks…"}</p>',
    'const a=<Suspense fallback="Loading…"/>',
    'const a=<i style={{color:"red"}}/>',
  ])
    assert.ok(checkSource("a.tsx", source).length);
  for (const source of [
    'const a=<span className="sr-only">Loading tasks…</span>',
    'const a=<a href="#abc">Link</a>',
  ])
    assert.equal(checkSource("a.tsx", source).length, 0);
});
await test("detects direct loading expressions and exact hidden class tokens", () => {
  for (const source of [
    "const a=<p>Loading</p>",
    "const a=<p>Fetching tasks…</p>",
    'const a=<p>{pending && "Loading tasks…"}</p>',
    'const a=<p className="not-sr-only">Loading tasks…</p>',
  ])
    assert.ok(checkSource("a.tsx", source).some((e) => e.includes("UI002")));
  for (const source of [
    "a {color: green;}",
    "a {color: rebeccapurple;}",
    "a {background: linear-gradient(red, blue);}",
  ])
    assert.ok(checkSource("a.css", source).some((e) => e.includes("UI001")));
});
await test("requires shared indicators in direct pending UI and shared route loading pages", () => {
  assert.ok(
    checkSource(
      "button.tsx",
      'const a=<button>{busy ? "Saving…" : "Save"}</button>',
    ).some((e) => e.includes("UI003")),
  );
  assert.equal(
    checkSource(
      "button.tsx",
      'const a=<button>{busy ? <><LoadingIndicator/>Saving…</> : "Save"}</button>',
    ).length,
    0,
  );
  assert.ok(
    checkSource(
      "feature.module.css",
      "@keyframes spin {to {transform:rotate(360deg);}}",
    ).some((e) => e.includes("UI003")),
  );
  assert.ok(
    checkSource(
      "src/app/loading.tsx",
      "export default function Loading(){return <p>Please wait…</p>}",
    ).some((e) => e.includes("UI004")),
  );
  assert.equal(
    checkSource(
      "src/app/loading.tsx",
      "export default function Loading(){return <LoadingPage/>}",
    ).length,
    0,
  );
});
await test("UI005 rejects authored encoded/base64 images and fixed SVG, but accepts real dynamic geometry and assets", () => {
  for (const source of [
    'a { background: url("data:image/svg+xml,%3Csvg%3E;%3C/svg%3E"); }',
    'const icon="data:image/png;base64,AAAA";',
    'const icon=<svg width={size} className={styles.spin}><circle cx="12" cy="12" r="9" /></svg>',
  ])
    assert.ok(
      checkSource(source.startsWith("a ") ? "a.css" : "a.tsx", source).some(
        (e) => e.includes("UI005"),
      ),
    );
  for (const source of [
    "const a=<LoaderCircle size={size}/>;",
    "const a=<svg><circle style={{strokeDashoffset: 100 * ratio}} /></svg>;",
    'const a="data:application/json;base64,e30=";',
    'import icon from "../assets/icon.svg";',
  ])
    assert.equal(checkSource("a.tsx", source).length, 0);
  assert.equal(
    checkSource(
      "a.css",
      'a {mask: url("../assets/icons/chevronDown.svg"); background: var(--color-muted);}',
    ).length,
    0,
  );
});
await test("does not mistake reservation attributes or literal geometry for exceptions", () => {
  assert.ok(
    checkSource(
      "a.tsx",
      '<p data-button-reserve="true">Loading tasks…</p>',
    ).some((x) => x.includes("UI002")),
  );
  assert.ok(
    checkSource("a.tsx", "<svg><circle r={9}/></svg>").some((x) =>
      x.includes("UI005"),
    ),
  );
});

await test("limits spinner styles to the shared UI package", () => {
  const animation = "@keyframes spin {to {transform:rotate(360deg);}}";
  for (const owner of ["Skeleton", "LoadingIndicator"]) {
    const css = "components/" + owner + "/index.module.css";
    assert.deepEqual(checkSource("packages/ui/src/" + css, animation), []);
    for (const location of [
      "apps/web/src/shared/",
      "apps/expense/src/",
      "packages/utils/src/",
    ]) {
      assert.ok(
        checkSource(location + css, animation).some((e) => e.includes("UI003")),
      );
    }
  }
});

await test("scans all workspace sources and keeps color exemptions at their owners", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "workspace-ui-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function put(file, source) {
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, source);
  }
  const color = 'export const brand = "#fff";';
  const style = ".sample { color: #fff; }";
  put("packages/design-tokens/tokens.css", style);
  put("apps/web/src/shared/styles/todoCalTokens.css", style);
  put("apps/web/src/shared/constants/colorValues.ts", color);
  put("packages/ui/src/Button.test.tsx", color);
  put("apps/web/src/shared/styles/tokens.css", style);
  put("apps/expense/src/shared/constants/colorValues.ts", color);
  put("packages/design-tokens/reset.css", style);
  put("packages/ui/src/components/Button/index.module.css", style);
  put("packages/utils/src/palette.ts", color);
  assert.deepEqual(
    checkUi(dir)
      .map((error) => error.split(":")[0])
      .sort((a, b) => a.localeCompare(b)),
    [
      "apps/expense/src/shared/constants/colorValues.ts",
      "apps/web/src/shared/styles/tokens.css",
      "packages/design-tokens/reset.css",
      "packages/ui/src/components/Button/index.module.css",
      "packages/utils/src/palette.ts",
    ],
  );
});
