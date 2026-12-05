#!/usr/bin/env node
// Assemble the npm package (docs/releasing.md, design §8.5): one package whose root is the CLI
// (bin/, dist/, templates/) with the other workspace packages bundled in node_modules/@slider/*
// (bundleDependencies). Their third-party dependencies are hoisted into the package's own
// `dependencies`, so they resolve from the bundled copies by walking up node_modules (npm and pnpm).
//
//   node scripts/pack.mjs            # → release/<name>/ and release/<name>-<version>.tgz
//   node scripts/pack.mjs --no-tgz   # directory only
//
// Run `pnpm build` first. The workspace packages stay private; only this assembled one is published.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const fail = (m) => {
  console.error(`pack: ${m}`);
  process.exit(1);
};

/** Workspace packages built into a self-contained browser bundle: their dependencies are not needed at run time. */
const BROWSER_BUNDLES = new Set(["@slider/app", "@slider/renderer"]);

// ---- workspace packages ------------------------------------------------------
const workspace = new Map(); // name → { dir, pkg }
for (const parent of ["packages", "themes"]) {
  for (const d of readdirSync(path.join(root, parent))) {
    const f = path.join(root, parent, d, "package.json");
    if (existsSync(f)) {
      const pkg = readJson(f);
      workspace.set(pkg.name, { dir: path.dirname(f), pkg });
    }
  }
}
const cli = workspace.get("@slider/cli");
const rootPkg = readJson(path.join(root, "package.json"));
const { version } = cli.pkg;
const name = cli.pkg.release?.name ?? fail('packages/cli/package.json has no "release.name"');
const license = cli.pkg.release?.license ?? "UNLICENSED";

// internal packages the CLI needs at run time (transitively)
const internal = [];
const visit = (n) => {
  for (const dep of Object.keys(workspace.get(n).pkg.dependencies ?? {})) {
    if (workspace.has(dep) && !internal.includes(dep)) {
      internal.push(dep);
      visit(dep);
    }
  }
};
visit("@slider/cli");
internal.sort();

// ---- hoisted third-party dependencies ------------------------------------------
const deps = {};
const addDeps = (from, d) => {
  for (const [dep, range] of Object.entries(d ?? {})) {
    if (workspace.has(dep)) continue;
    if (deps[dep] && deps[dep].range !== range) fail(`${dep}: "${range}" in ${from} but "${deps[dep].range}" in ${deps[dep].from}; align the ranges`);
    deps[dep] = { range, from };
  }
};
addDeps("@slider/cli", cli.pkg.dependencies);
for (const n of internal) if (!BROWSER_BUNDLES.has(n)) addDeps(n, workspace.get(n).pkg.dependencies);

// ---- assemble ----------------------------------------------------------------
const releaseDir = path.join(root, "release");
const out = path.join(releaseDir, name.replace(/^@/, "").replace("/", "-"));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

/** Copy a package's `files` (no source maps / build info; they only bloat the tarball). */
const copyFiles = (from, to, files) => {
  for (const f of files) {
    const src = path.join(from, f);
    if (!existsSync(src)) fail(`${path.relative(root, src)} is missing (run \`pnpm build\`)`);
    cpSync(src, path.join(to, f), {
      recursive: true,
      filter: (s) => !/\.(map|tsbuildinfo)$/.test(s) && !/\.test\.(js|d\.ts)$/.test(s),
    });
  }
};

copyFiles(cli.dir, out, cli.pkg.files);
// guides the MCP server serves from the repository's docs/ (get_guide{topic:"themes"})
mkdirSync(path.join(out, "templates", "docs"), { recursive: true });
for (const f of ["themes.md"]) cpSync(path.join(root, "docs", f), path.join(out, "templates", "docs", f));
for (const n of internal) {
  const { dir, pkg } = workspace.get(n);
  if (!pkg.files) fail(`${n} has no "files" in package.json`);
  const to = path.join(out, "node_modules", n);
  mkdirSync(to, { recursive: true });
  copyFiles(dir, to, pkg.files);
  // bundled copy: no workspace: ranges, no dev metadata; dependencies are hoisted to the top package
  const { name: n2, type, exports, main, types } = pkg;
  writeFileSync(path.join(to, "package.json"), JSON.stringify({ name: n2, version, type, main, types, exports }, null, 2) + "\n");
}

// public API for plugins: `import { definePlugin, stepOf } from "<name>"`
writeFileSync(path.join(out, "api.js"), 'export * from "@slider/core";\n');
writeFileSync(path.join(out, "api.d.ts"), 'export * from "@slider/core";\n');
for (const f of ["README.md", "CHANGELOG.md", "LICENSE"]) if (existsSync(path.join(root, f))) cpSync(path.join(root, f), path.join(out, f));

const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
const pkg = {
  name,
  version,
  description: cli.pkg.description,
  license,
  ...Object.fromEntries(
    ["author", "repository", "homepage", "bugs", "keywords"].flatMap((k) => (cli.pkg.release?.[k] ? [[k, cli.pkg.release[k]]] : [])),
  ),
  type: "module",
  bin: { slider: "./bin/slider.js" },
  exports: { ".": { types: "./api.d.ts", default: "./api.js" }, "./package.json": "./package.json" },
  files: ["bin", "dist", "templates", "api.js", "api.d.ts", "CHANGELOG.md"],
  engines: rootPkg.engines,
  // npm bundles only what is also in `dependencies`; the bundled copies are used, never fetched
  dependencies: sorted({ ...Object.fromEntries(Object.entries(deps).map(([k, v]) => [k, v.range])), ...Object.fromEntries(internal.map((n) => [n, version])) }),
  bundleDependencies: internal,
};
writeFileSync(path.join(out, "package.json"), JSON.stringify(pkg, null, 2) + "\n");

const size = (p) => (statSync(p).isDirectory() ? readdirSync(p).reduce((s, f) => s + size(path.join(p, f)), 0) : statSync(p).size);
console.log(`${path.relative(root, out)}: ${name}@${version}, ${internal.length} bundled packages, ${Object.keys(deps).length} dependencies, ${(size(out) / 1e6).toFixed(1)} MB`);

if (!process.argv.includes("--no-tgz")) {
  const tgz = execFileSync("npm", ["pack", "--pack-destination", releaseDir, "--silent"], { cwd: out, encoding: "utf8" }).trim().split("\n").pop();
  const file = path.join(releaseDir, tgz);
  console.log(`${path.relative(root, file)}: ${(statSync(file).size / 1e6).toFixed(1)} MB`);
}
