import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkArchitecture } from "./checkArchitecture.mjs";

test("resolves aliases, re-exports, lazy imports and cycles across feature APIs", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todocal-boundaries-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function put(file, body) {
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
  }
  put(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        moduleResolution: "bundler",
        paths: { "@/*": ["./src/*"] },
      },
    }),
  );
  put("src/features/tasks/index.ts", "export const task = 1;");
  put("src/features/auth/index.ts", "export const session = 1;");
  put("src/features/auth/private.ts", "export const secret = 1;");
  put("src/shared/transport.ts", "export const read = 1;");
  put(
    "src/features/tasks/query.ts",
    'import { session } from "@/features/auth"; import { read } from "../../shared/transport";',
  );
  assert.deepEqual(checkArchitecture(dir), []);
  put("src/shared/leak.ts", 'export * from "@/features/tasks";');
  put("src/features/tasks/lazy.ts", 'void import("../auth/private");');
  put("src/features/auth/other.ts", 'import type { Task } from "../tasks";');
  put("src/features/auth/view.module.css", ".view {}");
  put(
    "src/features/tasks/styles.ts",
    'import styles from "@/features/auth/view.module.css";',
  );
  const errors = checkArchitecture(dir);
  assert.equal(errors.length, 4);
  assert.ok(
    errors.some((e) => e.startsWith("shared/leak.ts imports features/tasks/")),
  );
  assert.ok(
    errors.some((e) =>
      e.startsWith("features/tasks/lazy.ts imports features/auth/private.ts"),
    ),
  );
  assert.ok(
    errors.some((e) => e.includes("imports features/auth/view.module.css")),
  );
  assert.ok(errors.some((e) => e.startsWith("Feature dependency cycle:")));
});

test("requires shared Button in production JSX", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todocal-buttons-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function put(file, body) {
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
  }
  put("tsconfig.json", JSON.stringify({ compilerOptions: {} }));
  put(
    "src/shared/components/Button/index.tsx",
    "export const Button = () => <button />;",
  );
  put("src/app/view.test.tsx", "export const Fixture = () => <button />;");
  put("src/app/view.tsx", "export const View = () => <Button />;");
  assert.deepEqual(checkArchitecture(dir), []);
  put("src/app/view.tsx", "export const View = () => <button>Open</button>;");
  assert.deepEqual(checkArchitecture(dir), [
    "app/view.tsx:1 must use shared Button",
  ]);
  put("src/app/view.tsx", "export const View = () => <button />;");
  assert.deepEqual(checkArchitecture(dir), [
    "app/view.tsx:1 must use shared Button",
  ]);
});

test("requires shared native form controls in production JSX", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todocal-controls-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function put(file, body) {
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
  }
  put("tsconfig.json", JSON.stringify({ compilerOptions: {} }));
  for (const [folder, tag] of [
    ["Input", "input"],
    ["Checkbox", "input"],
    ["Select", "select"],
    ["TextArea", "textarea"],
    ["Fieldset", "fieldset"],
  ]) {
    put(
      `src/shared/components/${folder}/index.tsx`,
      `export const Control = () => <${tag} />;`,
    );
  }
  put("src/app/view.test.tsx", "const fixture = <input />;");
  put("src/app/view.tsx", "const view = <Select><option /></Select>;");
  assert.deepEqual(checkArchitecture(dir), []);
  put(
    "src/app/view.tsx",
    "const view = <><input /><select><option /></select><textarea /><fieldset /></>;",
  );
  assert.deepEqual(checkArchitecture(dir), [
    "app/view.tsx:1 must use shared Input or Checkbox",
    "app/view.tsx:1 must use shared Select",
    "app/view.tsx:1 must use shared TextArea",
    "app/view.tsx:1 must use shared Fieldset",
  ]);
});

test("requires shared Collapsible for native disclosure JSX", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todocal-disclosure-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src/app"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src/shared/components/Collapsible"), {
    recursive: true,
  });
  fs.writeFileSync(path.join(dir, "tsconfig.json"), "{}");
  fs.writeFileSync(
    path.join(dir, "src/shared/components/Collapsible/index.tsx"),
    "const view = <details><summary>More</summary></details>;",
  );
  const view = path.join(dir, "src/app/view.tsx");
  fs.writeFileSync(view, 'const view = <Collapsible summary="More" />;');
  assert.deepEqual(checkArchitecture(dir), []);
  fs.writeFileSync(
    view,
    "const view = <details><summary>More</summary></details>;",
  );
  assert.deepEqual(checkArchitecture(dir), [
    "app/view.tsx:1 must use shared Collapsible",
  ]);
});

test("requires shared interactive primitives for literal roles", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todocal-roles-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function put(file, body) {
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
  }
  put("tsconfig.json", "{}");
  put(
    "src/shared/components/Combobox/index.tsx",
    'const view = <Input role="combobox" />;',
  );
  put(
    "src/shared/components/Switch/index.tsx",
    'const view = <Button role="switch" />;',
  );
  put("src/app/view.test.tsx", 'const view = <Button role="switch" />;');
  put("src/app/view.tsx", "const view = <><Combobox /><Switch /></>;");
  assert.deepEqual(checkArchitecture(dir), []);
  put(
    "src/app/view.tsx",
    'const view = <><Input role="combobox" /><Button role={"switch"} /></>;',
  );
  assert.deepEqual(checkArchitecture(dir), [
    "app/view.tsx:1 must use shared Combobox",
    "app/view.tsx:1 must use shared Switch",
  ]);

  put("src/app/view.tsx", "const view = <><Combobox /><Switch /></>;");
  put(
    "src/shared/components/Button/index.tsx",
    'const view = <button role="switch" />;',
  );
  put(
    "src/shared/components/Input/index.tsx",
    'const view = <input role={"combobox"} />;',
  );
  assert.deepEqual(
    checkArchitecture(dir).sort((a, b) => a.localeCompare(b)),
    [
      "shared/components/Button/index.tsx:1 must use shared Switch",
      "shared/components/Input/index.tsx:1 must use shared Combobox",
    ],
  );
  put("src/shared/components/Button/index.tsx", "const view = <button />;");
  put("src/shared/components/Input/index.tsx", "const view = <input />;");
  assert.deepEqual(checkArchitecture(dir), []);

  put("src/app/view.tsx", 'const view = <button role="switch" />;');
  assert.deepEqual(checkArchitecture(dir), [
    "app/view.tsx:1 must use shared Button",
    "app/view.tsx:1 must use shared Switch",
  ]);
  put("src/app/view.tsx", 'const view = <input role="combobox" />;');
  assert.deepEqual(checkArchitecture(dir), [
    "app/view.tsx:1 must use shared Input or Checkbox",
    "app/view.tsx:1 must use shared Combobox",
  ]);
});
