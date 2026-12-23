import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill("SIGTERM");
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));
for (const [app, port] of [
  ["expense", 3001],
  ["web", 3000],
]) {
  const base = new URL("../apps/" + app + "/", import.meta.url);
  const next = createRequire(new URL("package.json", base)).resolve(
    "next/dist/bin/next",
  );
  const child = spawn(
    process.execPath,
    [next, "dev", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: fileURLToPath(base),
      stdio: "inherit",
      env: {
        ...process.env,
        NEXT_PUBLIC_EXPENSE_ENABLED: "true",
        EXPENSE_INTEGRATED: "true",
      },
    },
  );
  children.push(child);
  child.once("error", (error) => {
    console.error(error.message);
    stop(1);
  });
  child.once("exit", (code) => stop(code ?? 1));
}
