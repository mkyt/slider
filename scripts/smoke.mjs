#!/usr/bin/env node
// Install the packed tarball (scripts/pack.mjs) into a temporary project with npm and run the CLI
// the way a user would: --version, init, doctor, build, and (unless --no-render) export --png.
// Fetches the third-party dependencies from the npm registry.
//
//   node scripts/smoke.mjs [--no-render] [--keep]
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cli = JSON.parse(readFileSync(path.join(root, "packages/cli/package.json"), "utf8"));
const name = cli.release.name;
const tgz = path.join(root, "release", `${name.replace(/^@/, "").replace("/", "-")}-${cli.version}.tgz`);
if (!existsSync(tgz)) {
  console.error(`smoke: ${path.relative(root, tgz)} not found (run \`pnpm release:pack\`)`);
  process.exit(1);
}
const render = !process.argv.includes("--no-render");
const dir = mkdtempSync(path.join(os.tmpdir(), "slider-smoke-"));
const run = (cmd, args, cwd = dir) => {
  console.log(`$ ${[cmd, ...args].join(" ")}`);
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
};
try {
  // an ESM project, as decks with local plugins are
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }) + "\n");
  run("npm", ["install", "--no-audit", "--no-fund", tgz]);
  const slider = path.join(dir, "node_modules/.bin/slider");
  const v = run(slider, ["--version"]).trim();
  if (v !== cli.version) throw new Error(`--version printed ${v}, expected ${cli.version}`);
  run(slider, ["init", "deck", "--plugin", "--theme", "mine"]);
  const deck = path.join(dir, "deck");
  // the public API resolves from the installed package
  writeFileSync(path.join(deck, "api-check.mjs"), `import { definePlugin, LAYOUTS } from "${name}";\nif (typeof definePlugin !== "function" || !LAYOUTS.content) process.exit(1);\n`);
  run("node", ["api-check.mjs"], deck);
  console.log(run(slider, ["doctor", "slides.md", ...(render ? [] : ["--no-render"])], deck).trim());
  run(slider, ["build", "slides.md", "-o", "dist"], deck);
  // the MCP server answers over stdio, and its guides (one copied from docs/) are in the package
  const rpc = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_guide", arguments: { topic: "themes" } } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "deck_outline", arguments: { deck: "slides.md" } } },
  ];
  const mcpOut = execFileSync(slider, ["mcp"], { cwd: deck, encoding: "utf8", input: rpc.map((m) => JSON.stringify(m)).join("\n") + "\n" });
  const replies = mcpOut.trim().split("\n").map((l) => JSON.parse(l));
  const textOf = (id) => replies.find((r) => r.id === id)?.result?.content?.[0]?.text ?? "";
  if (!textOf(2).startsWith("# Writing themes")) throw new Error(`mcp: get_guide themes failed: ${mcpOut.slice(0, 300)}`);
  if (!JSON.parse(textOf(3) || "{}").slides?.length) throw new Error(`mcp: deck_outline failed: ${mcpOut.slice(0, 300)}`);
  if (render) {
    run(slider, ["export", "slides.md", "--png", "--pdf", "-o", "out"], deck);
    const pngs = readdirSync(path.join(deck, "out/slides-png"));
    if (pngs.length < 5) throw new Error(`expected PNGs, got ${pngs.length}`);
  }
  console.log(`\nsmoke: ok (${name}@${cli.version})${process.argv.includes("--keep") ? `\n  kept: ${dir}` : ""}`);
} catch (e) {
  console.error(`\nsmoke: FAILED: ${e.message}\n  kept: ${dir}`);
  process.exitCode = 1;
} finally {
  if (!process.exitCode && !process.argv.includes("--keep")) rmSync(dir, { recursive: true, force: true });
}
