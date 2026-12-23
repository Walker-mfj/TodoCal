import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkArchitecture } from "./checkArchitecture.mjs";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "workspace-architecture-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function put(file, body) {
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
  }
  for (const [workspace, dependencies] of Object.entries({
    "apps/web": { "@test/ui": "*" },
    "apps/expense": {},
    "packages/ui": { "@test/utils": "*" },
    "packages/utils": {},
  })) {
    put(
      workspace + "/package.json",
      JSON.stringify({
        name: "@test/" + path.basename(workspace),
        dependencies,
      }),
    );
    put(workspace + "/tsconfig.json", "{}");
  }
  return { dir, put };
}

await test("resolves aliases, re-exports, lazy imports and cycles across feature APIs", (t) => {
  const { dir, put } = fixture(t);
  put(
    "apps/web/tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        moduleResolution: "bundler",
        paths: { "@/*": ["./src/*"] },
      },
    }),
  );
  put("apps/web/src/features/tasks/index.ts", "export const task = 1;");
  put("apps/web/src/features/auth/index.ts", "export const session = 1;");
  put("apps/web/src/features/auth/private.ts", "export const secret = 1;");
  put("apps/web/src/shared/transport.ts", "export const read = 1;");
  put(
    "apps/web/src/features/tasks/query.ts",
    'import { session } from "@/features/auth"; import { read } from "../../shared/transport";',
  );
  assert.deepEqual(checkArchitecture(dir), []);
  put("apps/web/src/shared/leak.ts", 'export * from "@/features/tasks";');
  put("apps/web/src/features/tasks/lazy.ts", 'void import("../auth/private");');
  put(
    "apps/web/src/features/auth/other.ts",
    'import type { Task } from "../tasks";',
  );
  put("apps/web/src/features/auth/view.module.css", ".view {}");
  put(
    "apps/web/src/features/tasks/styles.ts",
    'import styles from "@/features/auth/view.module.css";',
  );
  const errors = checkArchitecture(dir);
  assert.equal(errors.length, 4);
  assert.ok(
    errors.some((e) =>
      e.startsWith("apps/web/src/shared/leak.ts imports features/tasks/"),
    ),
  );
  assert.ok(
    errors.some((e) =>
      e.startsWith(
        "apps/web/src/features/tasks/lazy.ts imports features/auth/private.ts",
      ),
    ),
  );
  assert.ok(
    errors.some((e) => e.includes("imports features/auth/view.module.css")),
  );
  assert.ok(errors.some((e) => e.includes("Feature dependency cycle:")));
});

await test("requires shared Button in production JSX", (t) => {
  const { dir, put } = fixture(t);
  put(
    "packages/ui/src/components/Button/index.tsx",
    "export const Button = () => <button />;",
  );
  put(
    "apps/web/src/app/view.test.tsx",
    "export const Fixture = () => <button />;",
  );
  put("apps/web/src/app/view.tsx", "export const View = () => <Button />;");
  assert.deepEqual(checkArchitecture(dir), []);
  put(
    "apps/web/src/app/view.tsx",
    "export const View = () => <button>Open</button>;",
  );
  assert.deepEqual(checkArchitecture(dir), [
    "apps/web/src/app/view.tsx:1 must use shared Button",
  ]);
  put("apps/web/src/app/view.tsx", "export const View = () => <button />;");
  assert.deepEqual(checkArchitecture(dir), [
    "apps/web/src/app/view.tsx:1 must use shared Button",
  ]);
});

await test("requires shared native form controls in production JSX", (t) => {
  const { dir, put } = fixture(t);
  for (const [folder, tag] of [
    ["Input", "input"],
    ["Checkbox", "input"],
    ["Select", "select"],
    ["TextArea", "textarea"],
    ["Fieldset", "fieldset"],
  ]) {
    put(
      `packages/ui/src/components/${folder}/index.tsx`,
      `export const Control = () => <${tag} />;`,
    );
  }
  put("apps/web/src/app/view.test.tsx", "const fixture = <input />;");
  put("apps/web/src/app/view.tsx", "const view = <Select><option /></Select>;");
  assert.deepEqual(checkArchitecture(dir), []);
  put(
    "apps/web/src/app/view.tsx",
    "const view = <><input /><select><option /></select><textarea /><fieldset /></>;",
  );
  assert.deepEqual(checkArchitecture(dir), [
    "apps/web/src/app/view.tsx:1 must use shared Input or Checkbox",
    "apps/web/src/app/view.tsx:1 must use shared Select",
    "apps/web/src/app/view.tsx:1 must use shared TextArea",
    "apps/web/src/app/view.tsx:1 must use shared Fieldset",
  ]);
});

await test("requires shared Collapsible for native disclosure JSX", (t) => {
  const { dir, put } = fixture(t);
  put(
    "packages/ui/src/components/Collapsible/index.tsx",
    "const view = <details><summary>More</summary></details>;",
  );
  const view = "apps/web/src/app/view.tsx";
  put(view, 'const view = <Collapsible summary="More" />;');
  assert.deepEqual(checkArchitecture(dir), []);
  put(view, "const view = <details><summary>More</summary></details>;");
  assert.deepEqual(checkArchitecture(dir), [
    "apps/web/src/app/view.tsx:1 must use shared Collapsible",
  ]);
});

await test("requires shared interactive primitives for literal roles", (t) => {
  const { dir, put } = fixture(t);
  put(
    "packages/ui/src/components/Combobox/index.tsx",
    'const view = <Input role="combobox" />;',
  );
  put(
    "packages/ui/src/components/Switch/index.tsx",
    'const view = <Button role="switch" />;',
  );
  put(
    "apps/web/src/app/view.test.tsx",
    'const view = <Button role="switch" />;',
  );
  put("apps/web/src/app/view.tsx", "const view = <><Combobox /><Switch /></>;");
  assert.deepEqual(checkArchitecture(dir), []);
  put(
    "apps/web/src/app/view.tsx",
    'const view = <><Input role="combobox" /><Button role={"switch"} /></>;',
  );
  assert.deepEqual(checkArchitecture(dir), [
    "apps/web/src/app/view.tsx:1 must use shared Combobox",
    "apps/web/src/app/view.tsx:1 must use shared Switch",
  ]);

  put("apps/web/src/app/view.tsx", "const view = <><Combobox /><Switch /></>;");
  put(
    "packages/ui/src/components/Button/index.tsx",
    'const view = <button role="switch" />;',
  );
  put(
    "packages/ui/src/components/Input/index.tsx",
    'const view = <input role={"combobox"} />;',
  );
  assert.deepEqual(
    checkArchitecture(dir).sort((a, b) => a.localeCompare(b)),
    [
      "packages/ui/src/components/Button/index.tsx:1 must use shared Switch",
      "packages/ui/src/components/Input/index.tsx:1 must use shared Combobox",
    ],
  );
  put(
    "packages/ui/src/components/Button/index.tsx",
    "const view = <button />;",
  );
  put("packages/ui/src/components/Input/index.tsx", "const view = <input />;");
  assert.deepEqual(checkArchitecture(dir), []);

  put("apps/web/src/app/view.tsx", 'const view = <button role="switch" />;');
  assert.deepEqual(checkArchitecture(dir), [
    "apps/web/src/app/view.tsx:1 must use shared Button",
    "apps/web/src/app/view.tsx:1 must use shared Switch",
  ]);
  put("apps/web/src/app/view.tsx", 'const view = <input role="combobox" />;');
  assert.deepEqual(checkArchitecture(dir), [
    "apps/web/src/app/view.tsx:1 must use shared Input or Checkbox",
    "apps/web/src/app/view.tsx:1 must use shared Combobox",
  ]);
});

await test("rejects app dependencies from other workspaces by path, alias and package name", (t) => {
  const { dir, put } = fixture(t);
  put("apps/web/src/app/page.ts", "export const page = 1;");
  put("apps/expense/src/page.ts", "export const expense = 1;");
  put("apps/expense/src/style.css", ".view {}");
  put("packages/ui/src/index.ts", 'export * from "@test/utils";');
  put("packages/utils/src/index.ts", "export const sum = 1;");
  put("apps/web/src/app/layout.ts", 'import "@test/ui";');
  assert.deepEqual(checkArchitecture(dir), []);
  put(
    "apps/expense/tsconfig.json",
    JSON.stringify({
      compilerOptions: { paths: { "@web/*": ["../web/src/*"] } },
    }),
  );
  put("apps/expense/src/page.ts", 'void import("@web/app/page");');
  put("apps/web/src/app/layout.ts", 'import "../../../expense/src/style.css";');
  put(
    "packages/ui/src/index.ts",
    'export * from "../../../apps/web/src/app/page";',
  );
  put(
    "packages/utils/src/index.ts",
    'type T = import("@test/expense/server").T;',
  );
  put(
    "packages/utils/package.json",
    JSON.stringify({ name: "@test/utils", dependencies: { "@test/web": "*" } }),
  );
  assert.deepEqual(
    checkArchitecture(dir).sort((a, b) => a.localeCompare(b)),
    [
      "apps/expense/src/page.ts imports apps/web/src/app/page.ts",
      "apps/web/src/app/layout.ts imports apps/expense/src/style.css",
      "packages/ui/src/index.ts imports apps/web/src/app/page.ts",
      "packages/utils/package.json depends on @test/web",
      "packages/utils/src/index.ts imports @test/expense/server",
    ],
  );
});

await test("requires declared package imports instead of relative and aliased paths", (t) => {
  const { dir, put } = fixture(t);
  put(
    "apps/web/tsconfig.json",
    JSON.stringify({
      compilerOptions: { paths: { "@raw/*": ["../../packages/ui/src/*"] } },
    }),
  );
  put("packages/ui/src/index.ts", 'export * from "./private";');
  put("packages/ui/src/private.ts", 'import "./view.module.css";');
  put("packages/ui/src/view.module.css", ".view {}");
  put("packages/utils/src/private.ts", "export const sum = 1;");
  put(
    "apps/web/src/page.ts",
    'import "@test/ui"; import "@test/ui/theme.css";',
  );
  put("packages/ui/src/helpers.ts", 'export * from "@test/utils/helpers";');
  assert.deepEqual(checkArchitecture(dir), []);

  put(
    "apps/web/src/page.ts",
    'import "@raw/view.module.css"; import "@raw/private";',
  );
  put(
    "apps/expense/src/page.ts",
    'import "../../../packages/ui/src/view.module.css";',
  );
  put("packages/ui/src/helpers.ts", 'export * from "../../utils/src/private";');
  put(
    "apps/web/src/page.css",
    '@import "../../../packages/ui/src/view.module.css";',
  );
  assert.deepEqual(checkArchitecture(dir).sort(), [
    "apps/expense/src/page.ts imports packages/ui/src/view.module.css",
    "apps/web/src/page.css imports packages/ui/src/view.module.css",
    "apps/web/src/page.ts imports packages/ui/src/private.ts",
    "apps/web/src/page.ts imports packages/ui/src/view.module.css",
    "packages/ui/src/helpers.ts imports packages/utils/src/private.ts",
  ]);
});

await test("requires direct workspace dependencies for package names and subpaths", (t) => {
  const { dir, put } = fixture(t);
  put("apps/expense/src/page.ts", 'import "@test/ui/theme.css";');
  put("packages/utils/src/index.ts", 'export * from "@test/ui";');
  assert.deepEqual(checkArchitecture(dir).sort(), [
    "apps/expense/src/page.ts imports undeclared dependency @test/ui",
    "packages/utils/src/index.ts imports undeclared dependency @test/ui",
  ]);
});

await test("checks CSS-only packages without requiring a tsconfig", (t) => {
  const { dir, put } = fixture(t);
  put("packages/tokens/package.json", JSON.stringify({ name: "@test/tokens" }));
  put("packages/ui/src/private.css", ".view {}");
  put("packages/tokens/theme.css", '/* @import "../ui/src/private.css"; */');
  assert.deepEqual(checkArchitecture(dir), []);
  put("packages/tokens/theme.css", '@import url("../ui/src/private.css");');
  assert.deepEqual(checkArchitecture(dir), [
    "packages/tokens/theme.css imports packages/ui/src/private.css",
  ]);
});

await test("only the UI package owns native controls across all workspaces", (t) => {
  const { dir, put } = fixture(t);
  for (const name of [
    "apps/web/src/shared",
    "apps/expense/src",
    "packages/utils/src",
    "packages/ui/src",
  ]) {
    put(name + "/components/Button/index.tsx", "const action = <button />;");
  }
  assert.deepEqual(
    checkArchitecture(dir).sort((a, b) => a.localeCompare(b)),
    [
      "apps/expense/src/components/Button/index.tsx:1 must use shared Button",
      "apps/web/src/shared/components/Button/index.tsx:1 must use shared Button",
      "packages/utils/src/components/Button/index.tsx:1 must use shared Button",
    ],
  );
});
