#!/usr/bin/env node
// Set the release version (docs/releasing.md). The version lives only in packages/cli/package.json;
// this also turns the "## [Unreleased]" section of CHANGELOG.md into "## [x.y.z] - YYYY-MM-DD"
// and opens a new empty Unreleased section.
//
//   node scripts/version.mjs 0.2.0
//   node scripts/version.mjs patch|minor|major
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cliFile = path.join(root, "packages/cli/package.json");
const changelogFile = path.join(root, "CHANGELOG.md");
const fail = (m) => {
  console.error(`version: ${m}`);
  process.exit(1);
};

const pkg = JSON.parse(readFileSync(cliFile, "utf8"));
const arg = process.argv[2] ?? fail("usage: node scripts/version.mjs <x.y.z | patch | minor | major>");
const [maj, min, pat] = pkg.version.split(".").map(Number);
const next =
  arg === "major" ? `${maj + 1}.0.0` : arg === "minor" ? `${maj}.${min + 1}.0` : arg === "patch" ? `${maj}.${min}.${pat + 1}` : arg;
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(next)) fail(`not a version: ${next}`);

const changelog = readFileSync(changelogFile, "utf8");
const m = /^## \[Unreleased\]\n([\s\S]*?)(?=^## \[|(?![\s\S]))/m.exec(changelog);
if (!m) fail("CHANGELOG.md has no `## [Unreleased]` section");
if (!m[1].trim()) fail("the Unreleased section of CHANGELOG.md is empty; write the changes first");
if (changelog.includes(`## [${next}]`)) fail(`CHANGELOG.md already has ${next}`);

const now = new Date();
const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; // local date, not UTC
writeFileSync(changelogFile, changelog.replace("## [Unreleased]\n", `## [Unreleased]\n\n## [${next}] - ${date}\n`));
pkg.version = next;
writeFileSync(cliFile, JSON.stringify(pkg, null, 2) + "\n");
console.log(`${pkg.version}: packages/cli/package.json, CHANGELOG.md\nnext: pnpm release:pack && pnpm release:smoke, then commit and tag v${next}`);
