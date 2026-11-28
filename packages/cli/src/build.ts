import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { compileDeck, renderPage, type Diagnostic } from "@slider/core";
import { baseCompileOptions, rendererPath } from "./server.js";
import { FATAL_RENDER, openDeckPage, type ReadyResult } from "./export.js";

export interface BuildOptions {
  file: string;
  outDir: string;
  /**
   * Measure fit in headless Chromium now and embed the scales, so the page does not search
   * again where it is opened (other fonts / engines would otherwise give other scales).
   */
  bakeFit?: boolean;
  /** Playwright browser channel for --bake-fit */
  browser?: string;
  log?: (msg: string) => void;
}

export interface BuildResult {
  files: string[];
  diagnostics: Diagnostic[];
  ok: boolean;
  /** --bake-fit: the measurement (fit scales and render warnings) */
  ready?: ReadyResult;
}

const ASSET_DIR = "assets";
const DECK_DIR = "deck";

/**
 * Static HTML (design §8 `slider build`): the same page as dev/export, with CSS and the
 * renderer inlined (module scripts cannot be loaded from file://) and every referenced
 * file copied next to it under relative URLs. No Chromium needed; fit runs in the viewer.
 */
export async function buildDeck(opts: BuildOptions): Promise<BuildResult> {
  const deck = await compileDeck({
    ...baseCompileOptions(),
    file: opts.file,
    assetUrlPrefix: `${ASSET_DIR}/`,
    deckUrlPrefix: `${DECK_DIR}/`,
  });
  const ok = !deck.diagnostics.some((d) => d.severity === "error");
  if (!ok) return { files: [], diagnostics: deck.diagnostics, ok };

  const outDir = path.resolve(opts.outDir);
  await mkdir(outDir, { recursive: true });
  // only clear what this command owns
  await rm(path.join(outDir, ASSET_DIR), { recursive: true, force: true });
  await rm(path.join(outDir, DECK_DIR), { recursive: true, force: true });

  const files: string[] = [];
  for (const [url, src] of Object.entries(deck.assets)) {
    const rel = url.split("/").map(decodeURIComponent);
    if (rel[0] !== ASSET_DIR && rel[0] !== DECK_DIR) continue;
    const dest = path.join(outDir, ...rel);
    if (!dest.startsWith(outDir + path.sep)) continue;
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(src, dest);
    files.push(dest);
  }

  let fit: Record<string, number> | undefined;
  let ready: ReadyResult | undefined;
  if (opts.bakeFit) {
    // the same page as export (same compile, same renderer); slide indices match the build
    const dp = await openDeckPage({ file: opts.file, browser: opts.browser, log: opts.log });
    try {
      ready = dp.ready;
    } finally {
      await dp.close();
    }
    fit = Object.fromEntries(ready.fitScales.map((f) => [`${f.slide}/${f.slot}`, f.scale]));
    if (ready.warnings.some((w) => FATAL_RENDER.has(w.code))) return { files, diagnostics: deck.diagnostics, ok: false, ready };
  }

  const stripMap = (src: string) => src.replace(/\n\/\/# sourceMappingURL=.*$/m, "");
  const rendererSource = stripMap(await readFile(rendererPath(), "utf8"));
  const pluginSources: Record<string, string> = {};
  for (const p of deck.plugins) if (p.client) pluginSources[p.name] = stripMap(await readFile(p.client, "utf8"));
  const index = path.join(outDir, "index.html");
  await writeFile(index, renderPage(deck, { rendererUrl: "", rendererSource, pluginSources, fit }));
  files.unshift(index);
  return { files, diagnostics: deck.diagnostics, ok, ready };
}
