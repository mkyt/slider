import os from "node:os";
import path from "node:path";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { compileDeck } from "@slider/core";
import { baseCompileOptions } from "./server.js";
import { initProject } from "./init.js";

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const tmp = () => (dir = mkdtempSync(path.join(os.tmpdir(), "slider-init-")));

describe("init", () => {
  it("scaffolds a deck that compiles cleanly", async () => {
    const d = path.join(tmp(), "talk");
    const res = initProject({ dir: d, title: "Talk: part 1", author: "me", date: "2026-12-01" });
    const rels = res.created.map((f) => path.relative(d, f));
    expect(rels).toEqual(
      expect.arrayContaining(["slides.md", "Makefile", ".gitignore", "components/quote.md", "images/.gitkeep", ".agents/skills/slider-deck/SKILL.md", ".agents/skills/slider-deck/reference.md", "AGENTS.md", "CLAUDE.md", ".claude/skills/slider-deck", ".mcp.json"]),
    );
    expect(JSON.parse(readFileSync(path.join(d, ".mcp.json"), "utf8"))).toEqual({ mcpServers: { slider: { command: "slider", args: ["mcp"] } } });
    expect(readFileSync(path.join(d, "AGENTS.md"), "utf8")).toContain("`slider doctor slides.md`");
    expect(readFileSync(path.join(d, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
    // Claude Code's skill directory is a link to the agent-neutral one
    expect(readFileSync(path.join(d, ".claude/skills/slider-deck/SKILL.md"), "utf8")).toContain("name: slider-deck");
    expect(lstatSync(path.join(d, ".claude/skills/slider-deck")).isSymbolicLink()).toBe(true);
    const md = readFileSync(res.deck, "utf8");
    expect(md).toMatch(/^---\ntheme: minimal\ntitle: "Talk: part 1"\nauthor: me\ndate: 2026-12-01\n/);
    expect(md).not.toContain("%%");
    expect(readFileSync(path.join(d, "Makefile"), "utf8")).toContain("DECK   ?= slides.md");
    const deck = await compileDeck({ ...baseCompileOptions(), file: res.deck });
    expect(deck.diagnostics.filter((x) => x.severity !== "info")).toEqual([]);
    expect(deck.slides.length).toBeGreaterThan(5);
  });

  it("creates a local theme extending minimal (fonts still resolve) and adds the example plugin", async () => {
    const d = tmp();
    const res = initProject({ dir: d, theme: "mine", plugin: true, ai: false, date: "2026-12-01" });
    expect(readFileSync(path.join(d, "themes/mine/theme.yaml"), "utf8")).toMatch(/^name: mine\nextends: minimal$/m);
    for (const f of [".claude", ".agents", "AGENTS.md", "CLAUDE.md", ".mcp.json"]) expect(existsSync(path.join(d, f))).toBe(false);
    const deck = await compileDeck({ ...baseCompileOptions(), file: res.deck });
    expect(deck.diagnostics.filter((x) => x.severity !== "info")).toEqual([]);
    expect(deck.html).toContain('class="badge badge-warn"');
    expect(deck.css).toContain("@font-face");
    expect(deck.css).toContain(".badge");
  });

  it("adds slider to an existing .mcp.json and keeps the other servers", () => {
    const d = tmp();
    const file = path.join(d, ".mcp.json");
    writeFileSync(file, JSON.stringify({ mcpServers: { other: { command: "x" } } }));
    expect(initProject({ dir: d }).updated).toContain(file);
    expect(JSON.parse(readFileSync(file, "utf8")).mcpServers).toEqual({ other: { command: "x" }, slider: { command: "slider", args: ["mcp"] } });
    writeFileSync(file, JSON.stringify({ mcpServers: { slider: { command: "mine" } } }));
    expect(initProject({ dir: d }).skipped).toContain(file);
    expect(JSON.parse(readFileSync(file, "utf8")).mcpServers.slider).toEqual({ command: "mine" });
    initProject({ dir: d, force: true });
    expect(JSON.parse(readFileSync(file, "utf8")).mcpServers.slider).toEqual({ command: "slider", args: ["mcp"] });
    writeFileSync(file, "{ not json");
    expect(initProject({ dir: d, force: true }).skipped).toContain(file);
    expect(readFileSync(file, "utf8")).toBe("{ not json");
  });

  it("keeps existing files unless forced", () => {
    const d = tmp();
    writeFileSync(path.join(d, "Makefile"), "mine\n");
    const res = initProject({ dir: d });
    expect(res.skipped).toEqual([path.join(d, "Makefile")]);
    expect(readFileSync(path.join(d, "Makefile"), "utf8")).toBe("mine\n");
    initProject({ dir: d, force: true });
    expect(readFileSync(path.join(d, "Makefile"), "utf8")).not.toBe("mine\n");
  });

  it("appends to an existing AGENTS.md once and keeps an existing CLAUDE.md", () => {
    const d = tmp();
    writeFileSync(path.join(d, "AGENTS.md"), "# mine\n");
    writeFileSync(path.join(d, "CLAUDE.md"), "mine\n");
    expect(initProject({ dir: d }).updated).toEqual([path.join(d, "AGENTS.md")]);
    const once = readFileSync(path.join(d, "AGENTS.md"), "utf8");
    expect(once).toMatch(/^# mine\n\n<!-- slider-deck:/);
    expect(readFileSync(path.join(d, "CLAUDE.md"), "utf8")).toBe("mine\n");
    expect(initProject({ dir: d }).updated).toEqual([]);
    expect(readFileSync(path.join(d, "AGENTS.md"), "utf8")).toBe(once);
  });

  it("rejects theme names that are paths", () => {
    expect(() => initProject({ dir: tmp(), theme: "../x" })).toThrow(/invalid theme name/);
  });
});
