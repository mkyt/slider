import path from "node:path";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

/**
 * Where the CLI finds the files it serves or copies at run time (design §8.5). Every lookup goes
 * through this module, so the layouts it has to work in are handled in one place:
 *
 * - the workspace: `@slider/*` are pnpm links to `packages/*`
 * - the published package (`scripts/pack.mjs`): the CLI's `bin/`, `dist/`, `templates/` and
 *   `package.json` at the package root, the other `@slider/*` bundled in its `node_modules/`
 *
 * Both resolve `@slider/*` by package name from here, and the CLI's own files relative to `dist/`.
 */
const require = createRequire(import.meta.url);

/** Root of the CLI package (`packages/cli` or the published package) */
const cliRoot = path.resolve(import.meta.dirname, "..");

/** Built-in themes: name → directory containing theme.yaml */
export function builtinThemes(): Record<string, string> {
  return { minimal: path.dirname(require.resolve("@slider/theme-minimal/theme.yaml")) };
}

/** The renderer bundle (served at `/@renderer/`, inlined by `slider build`) */
export function rendererPath(): string {
  return require.resolve("@slider/renderer");
}

/** The built GUI editor (`@slider/app`), served at `/@app/` by `slider dev` */
export function appDir(): string {
  return path.join(path.dirname(require.resolve("@slider/app/package.json")), "dist");
}

/** Templates of `slider init` and the AI writing skill */
export function templatesDir(): string {
  return path.join(cliRoot, "templates");
}

let cached: { name: string; version: string } | undefined;

/**
 * Name and version of the CLI. The version lives in `packages/cli/package.json` (the published
 * package gets it from there, see scripts/pack.mjs); the name is the published one when packed.
 */
export function packageInfo(): { name: string; version: string } {
  if (!cached) {
    const pkg = JSON.parse(readFileSync(path.join(cliRoot, "package.json"), "utf8")) as { name: string; version: string };
    cached = { name: pkg.name, version: pkg.version };
  }
  return cached;
}
