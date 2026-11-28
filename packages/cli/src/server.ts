import http from "node:http";
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { watch, type FSWatcher } from "chokidar";
import { compileDeck, renderPage, type CompiledDeck, type CompileOptions, type SliderPlugin } from "@slider/core";
import math from "@slider/plugin-math";
import highlight from "@slider/plugin-highlight";
import diagram from "@slider/plugin-diagram";
import mermaid from "@slider/plugin-mermaid";

import { appDir, builtinThemes, rendererPath } from "./paths.js";

// asset locations live in paths.ts; re-exported for existing callers
export { appDir, builtinThemes, rendererPath };

/** Plugins shipped with slider, enabled by default (a deck disables one with `<name>: false`). */
export function builtinPlugins(): Record<string, SliderPlugin> {
  return { math, highlight, diagram, mermaid };
}

/** Compile options shared by dev, export and build. */
export function baseCompileOptions(): Pick<CompileOptions, "builtinThemes" | "plugins" | "defaultPlugins"> {
  const plugins = builtinPlugins();
  return { builtinThemes: builtinThemes(), plugins, defaultPlugins: Object.keys(plugins) };
}

/** Source files the GUI editor may read and write (and only when they are deck dependencies). */
export const EDITABLE = new Set([".md", ".markdown", ".yaml", ".yml", ".css", ".txt", ".json"]);

/** Content version used for optimistic concurrency of `/@file` (`x-slider-base`). */
export function contentVersion(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".map": "application/json",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

export interface DeckServer {
  url: string;
  close(): Promise<void>;
  /** Latest compiled deck (rejects when the last build threw) */
  deck(): Promise<CompiledDeck>;
}

export interface BuildEvent {
  deck?: CompiledDeck;
  error?: Error;
  /** Files whose change triggered this build (empty for the initial build) */
  changed: string[];
  ms: number;
}

export interface ServeOptions {
  file: string;
  port?: number;
  host?: string;
  /**
   * Dev preview: watch the deck's source files, rebuild on change, push `reload` over
   * SSE (`/@events`), keep hidden slides (shown dimmed) and enable the warning overlay.
   */
  dev?: boolean;
  /** Called after every build (dev) */
  onBuild?: (e: BuildEvent) => void;
}

/** SSE `build` event (dev): sent after each rebuild, before `reload`. */
export interface BuildMessage {
  id: string;
  /** Absolute paths whose change triggered the build */
  changed: string[];
  /** Set when compilation threw */
  error?: string;
  /** Compile time */
  ms: number;
}

const EVENTS_PATH = "/@events";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const DEBOUNCE_MS = 60;

/**
 * The one serving path used by dev preview and export (design §8: export opens the
 * same page with ?mode=export).
 */
export async function serveDeck(opts: ServeOptions): Promise<DeckServer> {
  const file = path.resolve(opts.file);
  const deckDir = path.dirname(file);
  const base = baseCompileOptions();
  const renderer = rendererPath();
  const dev = !!opts.dev;

  // ---- build ---------------------------------------------------------------
  /** Where the GUI editor may write: the deck directory, and a local (non built-in) theme */
  const builtinThemeDirs = new Set(Object.values(base.builtinThemes ?? {}).map((d) => path.resolve(d)));
  let editRoots = [deckDir];
  let buildId = `${Date.now().toString(36)}-0`;
  let buildCount = 0;
  let current!: Promise<CompiledDeck>; // assigned by build([]) below
  const build = (changed: string[]) => {
    const t0 = performance.now();
    current = compileDeck({ ...base, file, includeHidden: dev, sourceLines: dev });
    buildId = `${Date.now().toString(36)}-${buildCount++}`;
    current.then(
      (deck) => {
        const themeDir = deck.theme.dir && path.resolve(deck.theme.dir);
        editRoots = themeDir && !builtinThemeDirs.has(themeDir) ? [deckDir, themeDir] : [deckDir];
        opts.onBuild?.({ deck, changed, ms: performance.now() - t0 });
        if (dev) syncWatch(deck.files);
      },
      (error: Error) => {
        opts.onBuild?.({ error, changed, ms: performance.now() - t0 });
        if (dev) syncWatch([...deps]); // keep watching what we had
      },
    );
    return current;
  };

  // ---- live reload (SSE) ---------------------------------------------------
  const clients = new Set<http.ServerResponse>();
  const broadcast = (event: string, data: string) => {
    for (const res of clients) res.write(`event: ${event}\ndata: ${data}\n\n`);
  };

  // ---- watch ---------------------------------------------------------------
  // Watch the *directories* of dependencies (depth 0) and filter by path: survives editors
  // that save by rename, and notices a missing file (e.g. an image) once it is created.
  let watcher: FSWatcher | undefined;
  let deps = new Set<string>([file]);
  const watchedDirs = new Set<string>();
  let pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;

  const syncWatch = (files: string[]) => {
    if (!watcher) return;
    deps = new Set([file, ...files]);
    const dirs = new Set([...deps].map((f) => path.dirname(f)).filter((d) => existsSync(d)));
    const add = [...dirs].filter((d) => !watchedDirs.has(d));
    const remove = [...watchedDirs].filter((d) => !dirs.has(d));
    if (add.length) watcher.add(add);
    if (remove.length) watcher.unwatch(remove);
    for (const d of add) watchedDirs.add(d);
    for (const d of remove) watchedDirs.delete(d);
  };

  const onFsEvent = (_event: string, p: string) => {
    const abs = path.resolve(p);
    if (!deps.has(abs)) return;
    pending.add(abs);
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const changed = [...pending];
      pending = new Set();
      let error: string | undefined;
      const t0 = performance.now();
      await build(changed).catch((e: Error) => (error = e.message));
      const msg: BuildMessage = { id: buildId, changed, error, ms: Math.round(performance.now() - t0) };
      broadcast("build", JSON.stringify(msg));
      broadcast("reload", buildId);
    }, DEBOUNCE_MS);
  };

  let ping: NodeJS.Timeout | undefined;
  build([]);

  // ---- source files for the GUI editor (dev) -------------------------------
  /** Resolve `?path=` (relative to the deck dir, or absolute) to an editable dependency. */
  const editable = (q: string | null): string | undefined => {
    if (!q) return undefined;
    const abs = path.resolve(deckDir, q);
    if (!EDITABLE.has(path.extname(abs).toLowerCase())) return undefined;
    if (abs !== file && !deps.has(abs)) return undefined;
    // the deck's own files and a local theme; never built-in themes, components or plugins
    return editRoots.some((r) => abs.startsWith(r + path.sep)) ? abs : undefined;
  };

  const fileApi = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    // only from a page served by us (DNS rebinding); cross-origin PUTs already fail the CORS preflight
    const hostname = (req.headers.host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    if (!LOCAL_HOSTS.has(hostname) && hostname !== (opts.host ?? "127.0.0.1")) return send(res, 403, "text/plain; charset=utf-8", "forbidden host");
    await current.catch(() => {}); // deps are up to date once the build settled
    const abs = editable(url.searchParams.get("path"));
    if (!abs) return send(res, 403, "text/plain; charset=utf-8", "not an editable deck file");
    const rel = path.relative(deckDir, abs).split(path.sep).join("/");
    const read = () => (existsSync(abs) ? readFileSync(abs, "utf8") : undefined);
    if (req.method === "GET") {
      const text = read();
      if (text === undefined) return notFound(res);
      return send(res, 200, MIME[".json"]!, JSON.stringify({ path: abs, rel, text, version: contentVersion(text) }));
    }
    if (req.method === "PUT") {
      const body = await readBody(req);
      const disk = read();
      const base = req.headers["x-slider-base"];
      // optimistic concurrency: refuse to overwrite a version the editor has not seen
      if (disk !== undefined && typeof base === "string" && base !== contentVersion(disk)) {
        return send(res, 409, MIME[".json"]!, JSON.stringify({ path: abs, rel, text: disk, version: contentVersion(disk) }));
      }
      if (disk !== body) writeFileSync(abs, body);
      return send(res, 200, MIME[".json"]!, JSON.stringify({ path: abs, rel, version: contentVersion(body) }));
    }
    res.writeHead(405, { allow: "GET, PUT" });
    res.end();
  };

  // ---- http ----------------------------------------------------------------
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const p = decodeURIComponent(url.pathname);
      if (p === "/" || p === "/index.html") {
        let deck: CompiledDeck;
        try {
          deck = await current;
        } catch (e) {
          if (!dev) throw e;
          return send(res, 500, MIME[".html"]!, errorPage(e as Error));
        }
        return send(
          res,
          200,
          MIME[".html"]!,
          renderPage(deck, { rendererUrl: "/@renderer/renderer.js", cssUrl: "/@deck.css", devEvents: dev ? EVENTS_PATH : undefined }),
        );
      }
      if (dev && p === EVENTS_PATH) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(`retry: 500\nevent: hello\ndata: ${buildId}\n\n`);
        clients.add(res);
        req.on("close", () => clients.delete(res));
        return;
      }
      if (dev && (p === "/@app" || p.startsWith("/@app/"))) {
        const dist = appDir();
        const rel = p.slice("/@app".length).replace(/^\/+/, "") || "index.html";
        const target = path.resolve(dist, rel);
        if (target !== dist && !target.startsWith(dist + path.sep)) return notFound(res);
        if (!existsSync(target)) return send(res, 404, "text/plain; charset=utf-8", "GUI not built (pnpm --filter @slider/app build)");
        return sendFile(res, target);
      }
      if (dev && p === "/@file") return await fileApi(req, res, url);
      if (dev && p === "/@files") {
        await current.catch(() => {});
        const list = [...deps]
          .filter((f) => editable(f) && existsSync(f) && statSync(f).isFile())
          .map((f) => ({ path: f, rel: path.relative(deckDir, f).split(path.sep).join("/") }));
        return send(res, 200, MIME[".json"]!, JSON.stringify({ deck: file, dir: deckDir, files: list }));
      }
      if (p === "/@deck.css") return send(res, 200, MIME[".css"]!, (await current).css);
      if (p === "/@deck.json") {
        const { html: _html, css: _css, ...rest } = await current;
        return send(res, 200, MIME[".json"]!, JSON.stringify(rest, null, 2));
      }
      if (p.startsWith("/@renderer/")) {
        const target = path.join(path.dirname(renderer), path.basename(p));
        return sendFile(res, target);
      }
      const plugin = /^\/@plugin\/([^/]+)\/client\.js$/.exec(p);
      if (plugin) {
        const client = (await current).plugins.find((x) => x.name === plugin[1])?.client;
        return client ? sendFile(res, client) : notFound(res);
      }
      if (p.startsWith("/@asset/")) {
        const { assets } = await current;
        const target = assets[url.pathname] ?? assets[p];
        return target ? sendFile(res, target) : notFound(res);
      }
      if (p.startsWith("/@deck/")) {
        const target = path.resolve(deckDir, p.slice("/@deck/".length));
        if (!target.startsWith(deckDir + path.sep)) return notFound(res);
        return sendFile(res, target);
      }
      return notFound(res);
    } catch (e) {
      send(res, 500, "text/plain; charset=utf-8", String((e as Error).stack ?? e));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, opts.host ?? "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  // Start watching only once listening, so a failed listen (EADDRINUSE) leaves nothing running.
  if (dev) {
    watcher = watch([], { ignoreInitial: true, depth: 0 });
    watcher.on("all", onFsEvent);
    syncWatch([...deps]);
    current.then((d) => syncWatch(d.files), () => {});
    ping = setInterval(() => {
      for (const res of clients) res.write(": ping\n\n");
    }, 30_000);
  }
  const addr = server.address() as AddressInfo;
  return {
    url: `http://${opts.host ?? "127.0.0.1"}:${addr.port}/`,
    deck: () => current,
    close: async () => {
      clearTimeout(timer);
      clearInterval(ping);
      await watcher?.close();
      for (const res of clients) res.end();
      clients.clear();
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    },
  };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Shown in dev when compilation throws; keeps listening for the next rebuild. */
function errorPage(e: Error): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>slider: build error</title>
<style>body{margin:0;padding:32px;background:#1b1b1f;color:#f3f3f3;font:14px/1.5 ui-monospace,monospace}h1{color:#ff6b6b;font-size:18px}pre{white-space:pre-wrap}</style>
</head><body><h1>build failed</h1><pre>${escapeHtml(String(e.stack ?? e))}</pre>
<script>new EventSource(${JSON.stringify(EVENTS_PATH)}).addEventListener("reload", () => location.reload());</script>
</body></html>`;
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: http.ServerResponse, status: number, type: string, body: string) {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function notFound(res: http.ServerResponse) {
  send(res, 404, "text/plain", "not found");
}

function sendFile(res: http.ServerResponse, file: string) {
  if (!existsSync(file) || !statSync(file).isFile()) return notFound(res);
  res.writeHead(200, {
    "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "cache-control": "no-cache",
  });
  createReadStream(file).pipe(res);
}
