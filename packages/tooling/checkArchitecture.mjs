// TypeScript resolves both relative and tsconfig path-aliased module specifiers.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repository = fileURLToPath(new URL("../../", import.meta.url));

function projectPath(base, file) {
  return path.relative(base, file).split(path.sep).join("/");
}

// TypeScript does not resolve stylesheets and other assets without declarations.
function resolveAsset(spec, file, options) {
  if (spec.startsWith(".")) {
    const asset = path.resolve(path.dirname(file), spec);
    if (ts.sys.fileExists(asset)) return asset;
  }
  for (const [pattern, paths] of Object.entries(options.paths ?? {})) {
    const [prefix, suffix] = pattern.split("*");
    if (
      suffix === undefined
        ? spec !== pattern
        : !spec.startsWith(prefix) || !spec.endsWith(suffix)
    )
      continue;
    const match = spec.slice(
      prefix.length,
      spec.length - (suffix?.length ?? 0),
    );
    for (const target of paths) {
      const asset = path.resolve(
        options.baseUrl ?? options.pathsBasePath,
        target.replace("*", match),
      );
      if (ts.sys.fileExists(asset)) return asset;
    }
  }
}

export function checkArchitecture(repo = repository) {
  const workspaces = fs
    .globSync(["apps/*/package.json", "packages/*/package.json"], { cwd: repo })
    .map((file) => ({
      directory: path.dirname(file).split(path.sep).join("/"),
      manifest: JSON.parse(fs.readFileSync(path.join(repo, file), "utf8")),
    }));
  return workspaces.flatMap(({ directory, manifest }) => {
    const others = workspaces.filter(
      (workspace) => workspace.directory !== directory,
    );
    const dependencies = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    };
    const problems = others
      .filter((workspace) => workspace.directory.startsWith("apps/"))
      .map((workspace) => workspace.manifest.name)
      .filter((name) => Object.hasOwn(dependencies, name))
      .map((name) => directory + "/package.json depends on " + name);
    return [
      ...problems,
      ...checkProject(repo, directory, others, dependencies),
    ];
  });
}

function checkProject(repo, directory, others, dependencies) {
  const project = path.join(repo, directory);
  const root = path.join(project, "src");
  const files = ts.sys.readDirectory(root, [
    ".ts",
    ".tsx",
    ".mts",
    ".cts",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".css",
  ]);
  files.push(...ts.sys.readDirectory(project, [".css"], undefined, ["*.css"]));
  if (!files.length) return [];
  const config = path.join(project, "tsconfig.json");
  const configFile =
    !ts.sys.fileExists(config) && files.every((file) => file.endsWith(".css"))
      ? { config: {} }
      : ts.readConfigFile(config, (file) => ts.sys.readFile(file));
  if (configFile.error)
    throw new Error("Cannot read " + directory + "/tsconfig.json");
  const { options } = ts.parseJsonConfigFileContent(
    configFile.config,
    ts.sys,
    project,
  );
  const problems = new Set();
  const edges = new Map();
  for (const file of files) {
    const from = path.relative(root, file).split(path.sep);
    const relative = projectPath(repo, file);
    const text = fs.readFileSync(file, "utf8");
    if (file.endsWith(".css")) {
      const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
      for (const match of css.matchAll(
        /@import\s+(?:url\(\s*)?["']?([^"'\s)]+)/gi,
      )) {
        checkImport(match[1]);
      }
      continue;
    }
    const checkControls =
      !/\.(test|spec)\.[cm]?[jt]sx?$/.test(relative) &&
      !from.some((part) => ["__tests__", "test", "tests"].includes(part));
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      false,
    );
    function visit(node) {
      if (
        checkControls &&
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      ) {
        const tag = node.tagName.getText(source);
        const owners = {
          button: ["Button", "Button"],
          input: ["Input or Checkbox", "Input", "Checkbox"],
          select: ["Select", "Select"],
          textarea: ["TextArea", "TextArea"],
          fieldset: ["Fieldset", "Fieldset"],
          details: ["Collapsible", "Collapsible"],
          summary: ["Collapsible", "Collapsible"],
        };
        const role = node.attributes.properties.find(
          (attribute) =>
            ts.isJsxAttribute(attribute) &&
            attribute.name.getText(source) === "role",
        )?.initializer;
        const literalRole =
          role && ts.isStringLiteral(role)
            ? role.text
            : role &&
                ts.isJsxExpression(role) &&
                role.expression &&
                ts.isStringLiteralLike(role.expression)
              ? role.expression.text
              : undefined;
        const interactiveOwners = {
          combobox: ["Combobox", "Combobox"],
          switch: ["Switch", "Switch"],
        };
        const requiredOwners = [
          Object.hasOwn(owners, tag) ? owners[tag] : undefined,
          literalRole && Object.hasOwn(interactiveOwners, literalRole)
            ? interactiveOwners[literalRole]
            : undefined,
        ];
        for (const owner of requiredOwners) {
          if (
            owner &&
            !owner.slice(1).some((dir) => {
              return relative === `packages/ui/src/components/${dir}/index.tsx`;
            })
          ) {
            const position = node.getStart(source);
            const { line } = source.getLineAndCharacterOfPosition(position);
            problems.add(
              relative + ":" + (line + 1) + " must use shared " + owner[0],
            );
          }
        }
      }
      let specifier;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        specifier = node.moduleSpecifier;
      else if (ts.isExternalModuleReference(node)) specifier = node.expression;
      else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
        specifier = node.argument.literal;
      else if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) &&
            node.expression.text === "require"))
      )
        specifier = node.arguments[0];
      if (specifier && ts.isStringLiteralLike(specifier))
        checkImport(specifier.text);
      ts.forEachChild(node, visit);
    }
    function checkImport(spec) {
      const dependency = others.find(
        ({ manifest: { name } }) =>
          spec === name || spec.startsWith(name + "/"),
      );
      if (dependency?.directory.startsWith("apps/")) {
        problems.add(relative + " imports " + spec);
        return;
      }
      if (
        dependency &&
        !Object.hasOwn(dependencies, dependency.manifest.name)
      ) {
        problems.add(
          relative +
            " imports undeclared dependency " +
            dependency.manifest.name,
        );
      }
      const resolved = ts.resolveModuleName(
        spec,
        file,
        options,
        ts.sys,
      ).resolvedModule;
      const dest =
        resolved?.resolvedFileName ?? resolveAsset(spec, file, options);
      if (!dest) return;
      const destination = projectPath(repo, dest);
      // Workspace imports can resolve into packages/ via npm symlinks. Only
      // public npm imports are allowed to cross that boundary.
      if (
        (destination.startsWith("apps/") ||
          (destination.startsWith("packages/") &&
            (!dependency || !resolved?.isExternalLibraryImport))) &&
        !destination.startsWith(directory + "/")
      ) {
        problems.add(relative + " imports " + destination);
      }
      const target = path.relative(root, dest).split(path.sep);
      const crossFeature =
        from[0] === "features" &&
        target[0] === "features" &&
        from[1] !== target[1];
      if (
        (from[0] === "shared" &&
          ["features", "home", "app"].includes(target[0])) ||
        (from[0] === "features" && ["home", "app"].includes(target[0])) ||
        (from[0] === "home" && target[0] === "app") ||
        (crossFeature &&
          !(target.length === 3 && /^index\.[cm]?[jt]sx?$/.test(target[2])))
      ) {
        problems.add(relative + " imports " + target.join("/"));
      }
      if (crossFeature) {
        if (!edges.has(from[1])) edges.set(from[1], new Set());
        edges.get(from[1]).add(target[1]);
      }
    }
    visit(source);
  }
  const visited = new Set();
  function trace(feature, stack) {
    if (stack.includes(feature)) {
      problems.add(
        directory +
          " Feature dependency cycle: " +
          [...stack.slice(stack.indexOf(feature)), feature].join(" -> "),
      );
      return;
    }
    if (visited.has(feature)) return;
    for (const next of edges.get(feature) || [])
      trace(next, [...stack, feature]);
    visited.add(feature);
  }
  for (const feature of edges.keys()) trace(feature, []);
  return [...problems];
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const problems = checkArchitecture();
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}
