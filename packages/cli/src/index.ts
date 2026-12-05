import path from "node:path";
import { spawn } from "node:child_process";
import { Command } from "commander";
import { buildDeck } from "./build.js";
import { doctorDeck } from "./doctor.js";
import { initProject } from "./init.js";
import { BrowserMissingError, installChromium, playwrightVersion } from "./browser.js";
import { packageInfo } from "./paths.js";
import { styleguideMarkdown, STYLEGUIDE_MARK, STYLEGUIDE_MARK_LEGACY } from "./styleguide.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { exportDeck, ExportOptionError, type ReadyResult } from "./export.js";
import { formatDiagnostic, formatRenderWarning } from "./format.js";
import { serveDeck, type BuildEvent } from "./server.js";
import { formatSteps, stepsReport } from "./steps.js";
import { serveMcp } from "./mcp.js";

const program = new Command();
program
  .name("slider")
  .description("text-based slide tool")
  .version(packageInfo().version, "-V, --version");

program
  .command("setup")
  .description("download the Chromium that export / doctor / build --bake-fit use (once per Playwright version)")
  .option("--with-deps", "also install the system libraries Chromium needs (Linux, needs root)")
  .action(async (o: { withDeps?: boolean }) => {
    console.error(`installing Chromium for Playwright ${playwrightVersion()}…`);
    process.exitCode = await installChromium({ withDeps: o.withDeps });
  });

program
  .command("export")
  .argument("<deck>", "deck markdown file")
  .option("--pdf", "export PDF")
  .option("--png", "export PNG (one file per slide)")
  .option("--pptx", "export PPTX (one full-slide image per page, with speaker notes)")
  .option("--handout", "export an A4 PDF with each slide and its speaker notes (<deck>-handout.pdf)")
  .option("--notes", "export the speaker notes as Markdown (<deck>-notes.md)")
  .option("--range <slides>", "only these slides, e.g. 1,6-8 or 10- (numbers as presented)")
  .option("--no-outline", "PDF without bookmarks (by default they follow the sections and slide titles)")
  .option("-o, --out <dir>", "output directory", "out")
  .option("--scale <n>", "device scale factor for PNG / PPTX images", "1")
  .option("--browser <channel>", 'use an installed browser channel, e.g. "chrome"')
  .option("--steps <mode>", "final: one page per slide (all steps shown); all: one page per step", "final")
  .option("-v, --verbose", "show info diagnostics")
  .action(async (deck: string, o: { pdf?: boolean; png?: boolean; pptx?: boolean; handout?: boolean; notes?: boolean; range?: string; outline: boolean; out: string; scale: string; browser?: string; steps: string; verbose?: boolean }) => {
    const cwd = process.cwd();
    const pdf = o.pdf ?? !(o.png || o.pptx || o.handout || o.notes);
    if (o.steps !== "final" && o.steps !== "all") {
      console.error(`--steps must be "final" or "all" (got "${o.steps}")`);
      process.exitCode = 1;
      return;
    }
    let res;
    try {
      res = await exportDeck({
        file: path.resolve(deck),
        outDir: path.resolve(o.out),
        pdf,
        png: !!o.png,
        pptx: !!o.pptx,
        handout: !!o.handout,
        notes: !!o.notes,
        range: o.range,
        outline: o.outline,
        scale: Number(o.scale) || 1,
        browser: o.browser,
        steps: o.steps,
        log: (m) => console.error(m),
      });
    } catch (e) {
      if (!(e instanceof ExportOptionError)) throw e;
      console.error(e.message);
      process.exitCode = 1;
      return;
    }
    for (const d of res.diagnostics) {
      if (d.severity === "info" && !o.verbose) continue;
      console.error(formatDiagnostic(d, cwd));
    }
    printReady(res.ready);
    if (!res.ok) {
      console.error("export failed (see errors above)");
      process.exitCode = 1;
      return;
    }
    for (const f of res.files) console.log(path.relative(cwd, f));
  });

program
  .command("build")
  .description("static HTML (open index.html directly or host the directory)")
  .argument("<deck>", "deck markdown file")
  .option("-o, --out <dir>", "output directory", "dist")
  .option("--bake-fit", "measure fit in headless Chromium and embed the scales (no re-fit where the page is opened)")
  .option("--browser <channel>", "browser channel for --bake-fit")
  .option("-v, --verbose", "show info diagnostics")
  .action(async (deck: string, o: { out: string; bakeFit?: boolean; browser?: string; verbose?: boolean }) => {
    const cwd = process.cwd();
    const res = await buildDeck({ file: path.resolve(deck), outDir: path.resolve(o.out), bakeFit: o.bakeFit, browser: o.browser, log: (m) => console.error(m) });
    for (const d of res.diagnostics) {
      if (d.severity === "info" && !o.verbose) continue;
      console.error(formatDiagnostic(d, cwd));
    }
    if (res.ready) printReady(res.ready);
    if (!res.ok) {
      console.error("build failed (see errors above)");
      process.exitCode = 1;
      return;
    }
    console.log(`${path.relative(cwd, res.files[0]!)} (+${res.files.length - 1} files)`);
  });

program
  .command("doctor")
  .description("check a deck: compile and render problems, missing glyphs, remote images, unused files")
  .argument("<deck>", "deck markdown file")
  .option("--no-render", "skip the checks that need headless Chromium")
  .option("--fit-below <scale>", "list every slot / box that fit shrank below this scale (0.9 or 90%)")
  .option("--browser <channel>", 'use an installed browser channel, e.g. "chrome"')
  .action(async (deck: string, o: { render: boolean; fitBelow?: string; browser?: string }) => {
    const cwd = process.cwd();
    let fitBelow: number | undefined;
    if (o.fitBelow !== undefined) {
      const m = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(%?)\s*$/.exec(o.fitBelow);
      fitBelow = m ? Number(m[1]) / (m[2] ? 100 : 1) : NaN;
      if (!(fitBelow > 0 && fitBelow <= 1)) {
        console.error(`--fit-below: expected a scale in (0, 1] such as 0.9 or 90%, got "${o.fitBelow}"`);
        process.exitCode = 1;
        return;
      }
      if (!o.render) console.error("--fit-below needs the render (ignored with --no-render)");
    }
    const res = await doctorDeck({ file: path.resolve(deck), render: o.render, browser: o.browser, fitBelow, log: (m) => console.error(m) });
    const order = { error: 0, warning: 1, info: 2 } as const;
    const findings = [...res.findings].sort((a, b) => order[a.severity] - order[b.severity]);
    for (const f of findings) console.log(`${f.origin === "render" ? "render " : ""}${formatDiagnostic(f, cwd)}`);
    const count = (s: string) => findings.filter((f) => f.severity === s).length;
    console.log(findings.length ? `\n${count("error")} errors, ${count("warning")} warnings, ${count("info")} notes` : "no problems found");
    // shrinking is not a problem, but say that it happened (doctor's "no problems" hid it)
    const shrunk = res.fitScales.filter((f) => f.scale < 1 && !f.overflow);
    if (shrunk.length && fitBelow === undefined) {
      const pct = (x: number) => `${Math.round(x * 100)}%`;
      const lo = Math.min(...shrunk.map((f) => f.scale));
      const hi = Math.max(...shrunk.map((f) => f.scale));
      const slides = new Set(shrunk.map((f) => f.slide)).size;
      console.log(`fit: ${shrunk.length} slot(s) on ${slides} slide(s) shrunk to ${lo === hi ? pct(lo) : `${pct(lo)}–${pct(hi)}`} (--fit-below 1 lists them)`);
    }
    if (!res.ok) process.exitCode = 1;
  });

program
  .command("steps")
  .description("list what happens at each step of each slide (with source lines; no browser)")
  .argument("<deck>", "deck markdown file")
  .option("--range <slides>", "only these slides, e.g. 1,6-8 or 10- (numbers as presented)")
  .option("--all", "also list the slides without steps")
  .option("--json", "print JSON (slides, events, diagnostics)")
  .action(async (deck: string, o: { range?: string; all?: boolean; json?: boolean }) => {
    const cwd = process.cwd();
    let report;
    try {
      report = await stepsReport({ file: path.resolve(deck), range: o.range, all: o.all });
    } catch (e) {
      if (!(e instanceof Error) || !e.message.startsWith("--range")) throw e;
      console.error(e.message);
      process.exitCode = 1;
      return;
    }
    for (const d of report.errors) console.error(formatDiagnostic(d, cwd));
    console.log(o.json ? JSON.stringify(report, null, 2) : formatSteps(report, cwd));
    if (report.errors.length) process.exitCode = 1;
  });

program
  .command("mcp")
  .description("Model Context Protocol server on stdio, for AI agents: outline, read, check and render slides")
  .argument("[deck]", "deck used when a tool call names none")
  .option("--root <dir>", "directory deck paths are resolved against; the server reads only inside it (default: the working directory)")
  .option("--browser <channel>", 'use an installed browser channel for rendering, e.g. "chrome"')
  .action(async (deck: string | undefined, o: { root?: string; browser?: string }) => {
    const root = path.resolve(o.root ?? process.cwd());
    await serveMcp({ root, deck: deck ? path.resolve(deck) : undefined, browser: o.browser, log: (m) => console.error(m) });
  });

program
  .command("styleguide")
  .description("write a deck showing every layout, style and element of a theme (preview / export it like any deck)")
  .argument("[theme]", "theme name or directory", "minimal")
  .option("-o, --out <file>", "output markdown file", "styleguide.md")
  .option("-f, --force", "overwrite a file that was not generated by this command")
  .action(async (theme: string, o: { out: string; force?: boolean }) => {
    const out = path.resolve(o.out);
    if (existsSync(out) && !o.force && ![STYLEGUIDE_MARK, STYLEGUIDE_MARK_LEGACY].some((m) => readFileSync(out, "utf8").includes(m))) {
      console.error(`${o.out} exists and is not a generated style guide (use --force to overwrite)`);
      process.exitCode = 1;
      return;
    }
    let res;
    try {
      res = styleguideMarkdown({ theme, outFile: out });
    } catch (e) {
      console.error((e as Error).message);
      process.exitCode = 1;
      return;
    }
    for (const d of res.diagnostics) console.error(formatDiagnostic(d, process.cwd()));
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, res.markdown);
    console.log(`${path.relative(process.cwd(), out)}\n  preview: slider dev ${path.relative(process.cwd(), out)} --open\n  export:  slider export ${path.relative(process.cwd(), out)} --png --steps=all`);
  });

program
  .command("init")
  .description("scaffold a deck project: slides.md, Makefile, .gitignore, components/, AGENTS.md + AI writing skill")
  .argument("[dir]", "project directory (created if missing)", ".")
  .option("--deck <file>", "deck file name", "slides.md")
  .option("-t, --title <title>", "deck title (default: directory name)")
  .option("-a, --author <name>", "author (default: git user.name)")
  .option("--theme <name>", "built-in theme, or a new local theme in themes/<name>/ that extends minimal", "minimal")
  .option("--plugin", "add an example deck-local plugin (plugins/badge.mjs)")
  .option("--no-ai", "do not add the AI agent files (AGENTS.md, .agents/skills/slider-deck, CLAUDE.md, .mcp.json)")
  .option("-f, --force", "overwrite existing files")
  .action((dir: string, o: { deck: string; title?: string; author?: string; theme: string; plugin?: boolean; ai: boolean; force?: boolean }) => {
    const cwd = process.cwd();
    let res;
    try {
      res = initProject({ dir, deck: o.deck, title: o.title, author: o.author, theme: o.theme, plugin: o.plugin, ai: o.ai, force: o.force });
    } catch (e) {
      console.error((e as Error).message);
      process.exitCode = 1;
      return;
    }
    const root = path.resolve(dir);
    const rel = (f: string) => path.relative(root, f);
    console.log(`slider init: ${root}`);
    for (const f of res.created) console.log(`  create  ${rel(f)}`);
    for (const f of res.updated) console.log(`  update  ${rel(f)} (slider's part added, the rest kept)`);
    for (const f of res.skipped) console.log(`  exists  ${rel(f)} (kept; --force to overwrite)`);
    const at = path.relative(cwd, root);
    console.log(`\nnext:\n${at ? `  cd ${at}\n` : ""}  make dev      # GUI editor (or: slider dev ${o.deck} --edit)\n  make show     # slideshow (or: slider dev ${o.deck} --open)\n  make pdf      # export to out/\n  make help     # all targets`);
  });

program
  .command("dev")
  .description("preview server with live reload, a warning overlay and the GUI editor (/@app/)")
  .argument("<deck>", "deck markdown file")
  .option("-p, --port <n>", "port", "3030")
  .option("--host <host>", "host to bind", "127.0.0.1")
  .option("--open", "open the preview in the default browser")
  .option("-e, --edit", "open the GUI editor (implies --open)")
  .option("-v, --verbose", "show info diagnostics")
  .action(async (deck: string, o: { port: string; host: string; open?: boolean; edit?: boolean; verbose?: boolean }) => {
    const cwd = process.cwd();
    const time = () => new Date().toLocaleTimeString("en-GB");
    const onBuild = (e: BuildEvent) => {
      const what = e.changed.length ? e.changed.map((f) => path.relative(cwd, f)).join(", ") : "initial build";
      if (e.error) {
        console.error(`[${time()}] build failed (${what})\n${e.error.stack ?? e.error}`);
        return;
      }
      const ds = e.deck!.diagnostics.filter((d) => o.verbose || d.severity !== "info");
      console.error(`[${time()}] built in ${Math.round(e.ms)}ms (${what})${ds.length ? `, ${ds.length} problem${ds.length > 1 ? "s" : ""}` : ""}`);
      for (const d of ds) console.error("  " + formatDiagnostic(d, cwd));
    };
    let s;
    try {
      s = await serveDeck({ file: path.resolve(deck), port: Number(o.port), host: o.host, dev: true, onBuild });
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      console.error(err.code === "EADDRINUSE" ? `port ${o.port} is in use (try --port)` : String(err.stack ?? err));
      process.exitCode = 1;
      return;
    }
    const editor = new URL("/@app/", s.url).href;
    console.log(`slider dev: ${s.url}\n    editor: ${editor}`);
    if (o.edit) openBrowser(editor);
    else if (o.open) openBrowser(s.url);
    const stop = async () => {
      await s.close();
      process.exit(0);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });

function printReady(ready: ReadyResult) {
  for (const w of ready.warnings) console.error(formatRenderWarning(w));
  for (const f of ready.fitScales.filter((x) => x.scale < 1)) console.error(`fit [slide ${f.slide + 1}] ${f.slot}: scale ${f.scale}`);
}

function openBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

try {
  await program.parseAsync();
} catch (e) {
  if (!(e instanceof BrowserMissingError)) throw e;
  console.error(e.message);
  process.exitCode = 1;
}
