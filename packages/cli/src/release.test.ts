import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { appDir, builtinThemes, packageInfo, rendererPath, templatesDir } from "./paths.js";

const root = path.resolve(import.meta.dirname, "../../..");
const readJson = (f: string) => JSON.parse(readFileSync(f, "utf8"));

describe("release readiness", () => {
  it("reports the CLI version", () => {
    expect(packageInfo().version).toBe(readJson(path.join(root, "packages/cli/package.json")).version);
    expect(packageInfo().version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("finds every run-time asset through paths.ts", () => {
    expect(existsSync(rendererPath())).toBe(true);
    expect(existsSync(path.join(appDir(), "index.html"))).toBe(true);
    expect(existsSync(path.join(builtinThemes().minimal!, "theme.yaml"))).toBe(true);
    expect(existsSync(path.join(templatesDir(), "init/slides.md"))).toBe(true);
  });

  it("assembles a package whose contents exist (scripts/pack.mjs --no-tgz)", () => {
    const out = execFileSync("node", [path.join(root, "scripts/pack.mjs"), "--no-tgz"], { encoding: "utf8" });
    const cli = readJson(path.join(root, "packages/cli/package.json"));
    const dir = path.join(root, "release", cli.release.name.replace(/^@/, "").replace("/", "-"));
    expect(out).toContain(`${cli.release.name}@${cli.version}`);
    const pkg = readJson(path.join(dir, "package.json"));
    expect(JSON.stringify(pkg)).not.toContain("workspace:");
    for (const n of pkg.bundleDependencies as string[]) {
      expect(pkg.dependencies[n]).toBe(cli.version);
      expect(existsSync(path.join(dir, "node_modules", n, "package.json"))).toBe(true);
    }
    expect(existsSync(path.join(dir, "node_modules/@slider/plugin-mermaid/vendor/mermaid.min.js"))).toBe(true);
    expect(existsSync(path.join(dir, "bin/slider.js"))).toBe(true);
  });
});
