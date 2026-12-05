import path from "node:path";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { builtinThemes, templatesDir } from "./paths.js";

/**
 * `slider init`: scaffold a deck project (design §8.4).
 *
 *   slides.md            template deck (frontmatter, title / section / content / two-col / steps / diagram)
 *   Makefile             dev / show / pdf / png / pptx / html / doctor / clean
 *   .gitignore           out/, dist/
 *   components/quote.md  example component
 *   images/              place for images
 *   AI agents (unless `ai: false`), not tied to one agent:
 *     .agents/skills/slider-deck/   the skill (SKILL.md + reference.md, Agent Skills format)
 *     AGENTS.md                     points every agent at the skill (appended to an existing one)
 *     CLAUDE.md                     `@AGENTS.md` (Claude Code reads CLAUDE.md, not AGENTS.md)
 *     .claude/skills/slider-deck    symlink to .agents/skills/slider-deck (Claude Code skill discovery)
 *     .mcp.json                     registers `slider mcp` (no deck: it serves every deck in the folder);
 *                                   an existing file gets the `slider` server added
 *   themes/<name>/       a theme that extends minimal (when `theme` is not a built-in name)
 *   plugins/badge.mjs     example deck-local plugin (when `plugin`)
 *
 * Existing files are never overwritten unless `force`.
 */
export interface InitOptions {
  dir: string;
  /** Deck file name (relative to `dir`) */
  deck?: string;
  title?: string;
  author?: string;
  /** Built-in theme name, or a new local theme (`themes/<name>/`, extending minimal) */
  theme?: string;
  /** Add the example plugin */
  plugin?: boolean;
  /** Add the AI writing skill (default true) */
  ai?: boolean;
  force?: boolean;
  /** For tests */
  date?: string;
}

export interface InitResult {
  created: string[];
  /** Existing files that got slider's part added (AGENTS.md, .mcp.json) */
  updated: string[];
  /** Existing files left untouched */
  skipped: string[];
  deck: string;
}

export function initProject(opts: InitOptions): InitResult {
  const dir = path.resolve(opts.dir);
  const tpl = templatesDir();
  const deckName = opts.deck ?? "slides.md";
  const theme = opts.theme ?? "minimal";
  if (!/^[\w-][\w.-]*$/.test(theme)) throw new Error(`invalid theme name "${theme}" (use letters, digits, ".", "_" or "-")`);
  const builtin = builtinThemes();
  const vars: Record<string, string> = {
    TITLE: yamlString(opts.title ?? titleFromDir(dir)),
    AUTHOR: yamlString(opts.author ?? gitUserName() ?? ""),
    DATE: opts.date ?? new Date().toISOString().slice(0, 10),
    THEME: theme,
    DECK: deckName,
    PLUGINS: opts.plugin ? "plugins: [./plugins/badge.mjs]\n" : "",
  };
  const fill = (s: string) => s.replace(/%%(\w+)%%/g, (m, k: string) => vars[k] ?? m);

  const res: InitResult = { created: [], updated: [], skipped: [], deck: path.join(dir, deckName) };
  const write = (rel: string, content: string | Buffer) => {
    const out = path.join(dir, rel);
    if (existsSync(out) && !opts.force) {
      res.skipped.push(out);
      return;
    }
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, content);
    res.created.push(out);
  };
  const copyTree = (from: string, to: string, transform?: (rel: string, text: string) => string) => {
    for (const rel of walk(from)) {
      const src = path.join(from, rel);
      if (transform && /\.(md|ya?ml|css|js)$/.test(rel)) write(path.join(to, rel), transform(rel, readFileSync(src, "utf8")));
      else if (!existsSync(path.join(dir, to, rel)) || opts.force) {
        mkdirSync(path.dirname(path.join(dir, to, rel)), { recursive: true });
        copyFileSync(src, path.join(dir, to, rel));
        res.created.push(path.join(dir, to, rel));
      } else res.skipped.push(path.join(dir, to, rel));
    }
  };

  let deck = fill(readFileSync(path.join(tpl, "init/slides.md"), "utf8"));
  if (opts.plugin) deck = deck.replace("- Math works too: $E = mc^2$\n", "$&- A plugin example: :badge[new] :badge[beta]{tone=warn} (`plugins/badge.mjs`)\n");
  write(deckName, deck);
  write("Makefile", fill(readFileSync(path.join(tpl, "init/Makefile"), "utf8")));
  // stored without the dot (npm drops `.gitignore` from published packages)
  write(".gitignore", readFileSync(path.join(tpl, "init/gitignore"), "utf8"));
  copyTree(path.join(tpl, "init/components"), "components");
  write("images/.gitkeep", "");

  if (opts.ai !== false) {
    copyTree(path.join(tpl, "skills"), SKILLS_DIR);
    const agents = fill(readFileSync(path.join(tpl, "init/AGENTS.md"), "utf8"));
    const agentsFile = path.join(dir, "AGENTS.md");
    if (existsSync(agentsFile) && !opts.force) {
      // keep the user's instructions; add ours once
      const text = readFileSync(agentsFile, "utf8");
      if (text.includes(AGENTS_MARK)) res.skipped.push(agentsFile);
      else {
        writeFileSync(agentsFile, `${text.replace(/\n*$/, "")}\n\n${agents}`);
        res.updated.push(agentsFile);
      }
    } else write("AGENTS.md", agents);
    write("CLAUDE.md", "@AGENTS.md\n");
    linkDir(path.join(dir, ".claude/skills/slider-deck"), path.join(dir, SKILLS_DIR, "slider-deck"), res);
    addMcpServer(path.join(dir, ".mcp.json"), !!opts.force, res);
  }
  if (opts.plugin) copyTree(path.join(tpl, "plugin"), "plugins");

  if (!builtin[theme]) {
    // a new local theme built on minimal (design §3.3): only what differs is written here
    write(path.join("themes", theme, "theme.yaml"), localThemeYaml(theme));
    write(path.join("themes", theme, "extra.css"), `/* ${theme}: CSS that does not fit theme.yaml. minimal's extra.css is loaded before this file */\n`);
  }
  return res;
}

/** theme.yaml of a new local theme: extends minimal, with the usual places to change commented */
function localThemeYaml(name: string): string {
  return `# ${name} — built on minimal: anything not written here comes from minimal.
# A token or style of the same name replaces minimal's; layouts merge slot by slot.
# See slider's docs/themes.md; \`slider styleguide ${name} -o styleguide.md\` shows every name.
name: ${name}
extends: minimal
tokens:
  color-accent: "#2563eb"
  # font-sans: "'Noto Sans JP Variable', sans-serif"
  # size-base: 40px
  # figure-align: center
# paragraph-styles:
#   lead: { font-size: 1.2em, color: var(--color-accent), font-weight: 700 }
# box-styles:
#   note: { background: "#f1f5f9", padding: 0.5em 0.8em }
# master:
#   elements:
#     - { type: page-number, frame: slide, anchor: bottom-right, x: -48, y: -28, style: caption }
# layouts:
#   content:
#     slots:
#       title: { col: 1..12, row: 1, style: title, valign: bottom, fit: shrink, min-scale: 0.6, fit-group: true }
css: ./extra.css
`;
}

/** The project's MCP server entry (Claude Code's `.mcp.json`; the same format as Cursor's and Claude Desktop's) */
export const MCP_SERVER = { command: "slider", args: ["mcp"] };

/**
 * Register `slider mcp` in `.mcp.json`. An existing file keeps its other servers; an existing
 * `slider` entry is kept unless `force`. A file that is not a JSON object is left alone.
 */
function addMcpServer(file: string, force: boolean, res: InitResult): void {
  if (!existsSync(file)) {
    writeFileSync(file, `${JSON.stringify({ mcpServers: { slider: MCP_SERVER } }, null, 2)}\n`);
    res.created.push(file);
    return;
  }
  let config: unknown;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    config = undefined;
  }
  const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (!isObject(config) || (config.mcpServers !== undefined && !isObject(config.mcpServers))) {
    res.skipped.push(file);
    return;
  }
  const servers = (config.mcpServers ?? {}) as Record<string, unknown>;
  if (servers.slider !== undefined && !force) {
    res.skipped.push(file);
    return;
  }
  config.mcpServers = { ...servers, slider: MCP_SERVER };
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  res.updated.push(file);
}

/** Agent-neutral skill location (the Agent Skills layout, read by several agents) */
export const SKILLS_DIR = ".agents/skills";
/** Marker of the section `init` writes into AGENTS.md */
const AGENTS_MARK = "<!-- slider-deck:";

/** Relative symlink `link` → `target`; a copy where symlinks are not allowed (Windows without privileges). */
function linkDir(link: string, target: string, res: InitResult) {
  if (existsSync(link) || lstatExists(link)) {
    res.skipped.push(link);
    return;
  }
  mkdirSync(path.dirname(link), { recursive: true });
  try {
    symlinkSync(path.relative(path.dirname(link), target), link, "dir");
  } catch {
    cpSync(target, link, { recursive: true });
  }
  res.created.push(link);
}

function lstatExists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** Files under `dir` (relative), skipping node_modules and package.json (theme packages). */
function walk(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules" || name === "package.json") continue;
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(path.join(dir, name)).isDirectory()) out.push(...walk(path.join(dir, name), rel));
    else out.push(rel);
  }
  return out;
}

function titleFromDir(dir: string): string {
  return path.basename(dir) || "New deck";
}

function gitUserName(): string | undefined {
  try {
    return execFileSync("git", ["config", "user.name"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** A YAML scalar: plain when safe, otherwise double-quoted. */
function yamlString(s: string): string {
  if (s === "") return '""';
  return /^[^\s#:'"{}[\],&*!|>%@`-][^#:]*$/.test(s) && !/\s$/.test(s) ? s : JSON.stringify(s);
}
