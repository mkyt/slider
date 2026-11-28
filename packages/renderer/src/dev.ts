/**
 * Dev preview client: live reload over SSE + warning overlay.
 * Only started when the page config carries `dev` (i.e. served by `slider dev`).
 * The overlay lives in a shadow root outside the stage, so it is neither scaled nor styled
 * by the theme, and never appears in exports.
 */
import type { ReadyResult, RenderWarning } from "./index.js";

export interface DevDiagnostic {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  slide?: number;
  source?: { file: string; line?: number; column?: number };
}

export interface DevConfig {
  events: string;
  diagnostics: DevDiagnostic[];
}

export interface DevHost {
  ready: Promise<ReadyResult>;
  current(): number;
  /** Go to the slide with this data-index */
  gotoIndex(index: number): void;
  slides: HTMLElement[];
  /** Show the warning overlay (default true; off in the presenter window) */
  overlay?: boolean;
  /** Reload on `reload` events (default true; off when embedded in the GUI editor, which reloads the preview itself) */
  liveReload?: boolean;
}

/** Render warnings that make an export fail are shown as errors. */
const RENDER_ERRORS = new Set(["font-not-loaded"]);
const STORE_KEY = "slider-dev-overlay";

interface Item {
  severity: DevDiagnostic["severity"];
  origin: "compile" | "render";
  code: string;
  message: string;
  slide?: number;
  where?: string;
}

const CSS = `
:host { all: initial; }
.root {
  position: fixed; left: 12px; bottom: 12px; z-index: 2147483647;
  font: 12px/1.45 ui-sans-serif, system-ui, -apple-system, "Hiragino Sans", sans-serif;
  color: #e9e9ee; max-width: min(720px, calc(100vw - 24px));
  display: flex; flex-direction: column; align-items: flex-start; gap: 6px;
}
.pill {
  display: flex; align-items: center; gap: 10px; padding: 5px 10px; border-radius: 999px;
  background: rgba(24, 24, 28, 0.86); backdrop-filter: blur(6px); cursor: pointer; user-select: none;
  border: 1px solid rgba(255,255,255,0.08); opacity: 0.55; transition: opacity .15s;
}
.root:hover .pill, .root.has-problems .pill, .root.open .pill { opacity: 1; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #3fb950; }
.dot.off { background: #8b8b93; }
.dot.building { background: #d29922; }
.count { font-weight: 600; }
.count.error { color: #ff7b72; }
.count.warning { color: #e3b341; }
.tag { padding: 0 6px; border-radius: 4px; background: #6e40c9; color: #fff; font-weight: 600; }
.panel {
  display: none; width: 100%; max-height: 45vh; overflow: auto; border-radius: 8px;
  background: rgba(24, 24, 28, 0.94); border: 1px solid rgba(255,255,255,0.08);
  box-shadow: 0 8px 24px rgba(0,0,0,0.35);
}
.root.open .panel { display: block; }
.head { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; border-bottom: 1px solid rgba(255,255,255,0.08); color: #a8a8b3; }
.head label { cursor: pointer; }
.empty { padding: 10px; color: #a8a8b3; }
ul { list-style: none; margin: 0; padding: 0; }
li { display: grid; grid-template-columns: 52px 56px 1fr; gap: 8px; padding: 5px 10px; border-top: 1px solid rgba(255,255,255,0.04); }
li[data-slide] { cursor: pointer; }
li[data-slide]:hover { background: rgba(255,255,255,0.06); }
li.current { background: rgba(110, 64, 201, 0.22); }
.sev { font-weight: 700; text-transform: uppercase; font-size: 10px; padding-top: 2px; }
.sev.error { color: #ff7b72; }
.sev.warning { color: #e3b341; }
.sev.info { color: #79c0ff; }
.slide { color: #a8a8b3; }
.code { color: #c9c9d1; font-family: ui-monospace, monospace; margin-right: 6px; }
.where { color: #8b8b93; font-family: ui-monospace, monospace; display: block; }
`;

/** Dims hidden slides (kept only in preview). Lives in the document, outside the overlay. */
const DOC_CSS = `
.slide.is-hidden > .slide-content, .slide.is-hidden > .master { opacity: 0.5; }
.slide.is-hidden::after {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: repeating-linear-gradient(-45deg, rgba(110, 64, 201, 0.10) 0 32px, transparent 32px 64px);
}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function shortPath(file: string): string {
  const parts = file.split("/");
  return parts.slice(-2).join("/");
}

function load(): { open?: boolean; info?: boolean } {
  try {
    return JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function save(v: { open: boolean; info: boolean }) {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

export function startDev(config: DevConfig, host: DevHost) {
  const docStyle = document.createElement("style");
  docStyle.textContent = DOC_CSS;
  document.head.append(docStyle);

  // ---- live reload ---------------------------------------------------------
  if (host.liveReload === false) return; // the GUI editor shows diagnostics and reloads us
  let connected = false;
  let building = false;
  let firstBuild: string | undefined;
  const es = new EventSource(config.events);
  es.addEventListener("hello", (e) => {
    connected = true;
    const id = (e as MessageEvent<string>).data;
    // a different build id after reconnecting means the server restarted or rebuilt meanwhile
    if (firstBuild !== undefined && id !== firstBuild) location.reload();
    firstBuild ??= id;
    render();
  });
  es.addEventListener("reload", () => {
    building = true;
    render();
    location.reload(); // the hash (#n) keeps the current slide
  });
  es.addEventListener("error", () => {
    connected = false;
    render();
  });

  // ---- overlay -------------------------------------------------------------
  const hostEl = document.createElement("slider-dev-overlay");
  const shadow = hostEl.attachShadow({ mode: "open" });
  const style = el("style");
  style.textContent = CSS;
  const root = el("div", "root");
  const panel = el("div", "panel");
  const pill = el("div", "pill");
  root.append(panel, pill);
  shadow.append(style, root);
  const overlayOn = host.overlay !== false;
  if (overlayOn) document.body.append(hostEl);

  const state = { open: false, info: false, ...load() };
  const items: Item[] = config.diagnostics.map((d) => ({
    severity: d.severity,
    origin: "compile",
    code: d.code,
    message: d.message,
    slide: d.slide,
    where: d.source ? `${shortPath(d.source.file)}${d.source.line ? `:${d.source.line}` : ""}` : undefined,
  }));
  let rendered = false;
  if (items.some((i) => i.severity === "error")) state.open = true;

  host.ready.then((r) => {
    for (const w of r.warnings as RenderWarning[]) {
      items.push({
        severity: RENDER_ERRORS.has(w.code) ? "error" : "warning",
        origin: "render",
        code: w.code,
        message: w.message,
        slide: w.slide !== undefined && w.slide >= 0 ? w.slide : undefined,
      });
    }
    rendered = true;
    if (items.some((i) => i.severity === "error")) state.open = true;
    render();
  });

  pill.addEventListener("click", () => {
    state.open = !state.open;
    save(state);
    render();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "w" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      state.open = !state.open;
      save(state);
      render();
    }
  });
  window.addEventListener("slider:slidechange", () => render());

  function render() {
    if (!overlayOn) return;
    const cur = host.slides[host.current()];
    const curIndex = Number(cur?.dataset.index ?? -1);
    const errors = items.filter((i) => i.severity === "error").length;
    const warnings = items.filter((i) => i.severity === "warning").length;
    const infos = items.filter((i) => i.severity === "info").length;
    root.classList.toggle("open", state.open);
    root.classList.toggle("has-problems", errors + warnings > 0);

    pill.replaceChildren();
    const dot = el("span", `dot${building ? " building" : connected ? "" : " off"}`);
    dot.title = building ? "rebuilding" : connected ? "live reload connected" : "disconnected";
    pill.append(dot, el("span", undefined, `${host.current() + 1} / ${host.slides.length}`));
    if (cur?.classList.contains("is-hidden")) pill.append(el("span", "tag", "hidden"));
    if (errors) pill.append(el("span", "count error", `${errors} error${errors > 1 ? "s" : ""}`));
    if (warnings) pill.append(el("span", "count warning", `${warnings} warning${warnings > 1 ? "s" : ""}`));
    if (!errors && !warnings) pill.append(el("span", undefined, rendered ? "no problems" : "rendering…"));

    panel.replaceChildren();
    const head = el("div", "head");
    head.append(el("span", undefined, "problems (w)"));
    if (infos) {
      const label = el("label");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = state.info;
      cb.addEventListener("change", () => {
        state.info = cb.checked;
        save(state);
        render();
      });
      label.append(cb, ` info (${infos})`);
      head.append(label);
    }
    panel.append(head);
    const shown = items.filter((i) => state.info || i.severity !== "info");
    if (!shown.length) {
      panel.append(el("div", "empty", rendered ? "no problems" : "rendering…"));
      return;
    }
    const order = { error: 0, warning: 1, info: 2 };
    shown.sort((a, b) => order[a.severity] - order[b.severity] || (a.slide ?? -1) - (b.slide ?? -1));
    const ul = el("ul");
    for (const i of shown) {
      const li = el("li");
      if (i.slide !== undefined) {
        li.dataset.slide = String(i.slide);
        if (i.slide === curIndex) li.className = "current";
        li.addEventListener("click", () => host.gotoIndex(i.slide!));
      }
      const body = el("span");
      body.append(el("span", "code", i.code), i.message);
      if (i.where) body.append(el("span", "where", i.where));
      li.append(el("span", `sev ${i.severity}`, i.severity), el("span", "slide", i.slide !== undefined ? `slide ${i.slide + 1}` : i.origin), body);
      ul.append(li);
    }
    panel.append(ul);
  }

  render();
}
