import { readFileSync } from "node:fs";
import { createServer } from "vite";

/** Load the actual components through Vite so Node can handle CSS Modules.
 * Identity names match the stylesheet fixtures; production keeps hashed names. */
export async function layoutComponent<T>(path: string): Promise<T> {
  const server = await createServer({
    root: "../..",
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    css: { modules: { generateScopedName: "[local]" } },
  });
  try {
    return (await server.ssrLoadModule(path)) as T;
  } finally {
    await server.close();
  }
}

/** Static markup retains the semantic hooks; remove only CSS Modules scoping syntax.
 * Include the same foundation and component styles as the application. */
export function layoutStyles(...modules: string[]) {
  return [
    "../../packages/design-tokens/tokens.css",
    "../../packages/design-tokens/reset.css",
    "src/shared/styles/todoCalTokens.css",
    "src/shared/styles/globals.css",
    "../../packages/ui/src/components/FormField/index.module.css",
    "../../packages/ui/src/components/Fieldset/index.module.css",
    "../../packages/ui/src/styles/uiPrimitives.module.css",
    "../../packages/ui/src/components/Alert/index.module.css",
    ...modules,
  ]
    .map((file) =>
      readFileSync(file, "utf8").replace(/:global\(([^)]+)\)/g, "$1"),
    )
    .join("\n");
}
