/**
 * Presenter view (`?mode=presenter`, opened with `p`): current slide, next position, notes,
 * timer and clock. It is the same page and the same renderer as the audience window — the
 * stage is moved into a box, and the "next" preview is a clone of an already rendered (fitted)
 * slide. Navigation is synced with the audience window over the BroadcastChannel in index.ts.
 */
import type { ReadyResult, RendererConfig } from "./index.js";
import { applyNoteStep, applyStep } from "./steps.js";

export interface PresenterHost {
  config: RendererConfig;
  stage: HTMLElement;
  list: HTMLElement[];
  ready: Promise<ReadyResult>;
  position(): { index: number; step: number };
  stepsAt(index: number): number;
  /** Fit the main stage into a box instead of the window */
  setViewport(f: () => { width: number; height: number }): void;
}

const TIMER_KEY = "slider-presenter-timer";
const NOTES_SIZE_KEY = "slider-presenter-notes-size";

const CSS = `
.mode-presenter, .mode-presenter body { background: #111114; color: #d8d8de; }
.sp-root {
  position: fixed; inset: 0; display: grid; gap: 14px; padding: 14px;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  grid-template-rows: minmax(0, 1fr) auto;
  font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, "Hiragino Sans", sans-serif;
}
.sp-current, .sp-next { position: relative; overflow: hidden; background: #000; border-radius: 6px; }
.sp-side { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.sp-next { flex: none; width: 100%; }
.sp-label { color: #8b8b93; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; display: flex; justify-content: space-between; }
.sp-end { position: absolute; inset: 0; display: grid; place-items: center; color: #6b6b73; }
.sp-notes {
  flex: 1; min-height: 0; overflow: auto; padding: 12px 16px; border-radius: 6px; background: #1b1b20;
  font-size: var(--sp-notes-size, 24px); line-height: 1.55; color: #ececf1;
}
/* step markers in notes ([step], design §2.6): the part for the current step stands out */
.sp-notes .note-past { opacity: 0.4; }
.sp-notes .note-future { opacity: 0.7; }
.sp-notes .note-step { border-left: 4px solid transparent; padding-left: 10px; margin-left: -14px; }
.sp-notes .note-step.note-current { border-left-color: #f5b942; }
.sp-notes li.note-current::marker { color: #f5b942; }
.sp-notes.empty { color: #6b6b73; font-style: italic; }
.sp-notes p, .sp-notes ul, .sp-notes ol { margin: 0 0 0.6em; }
.sp-bar { grid-column: 1 / -1; display: flex; gap: 28px; align-items: baseline; font-variant-numeric: tabular-nums; }
.sp-pos { font-size: 22px; font-weight: 600; color: #fff; }
.sp-step { color: #a8a8b3; }
.sp-timer { font-size: 28px; font-weight: 600; color: #fff; cursor: pointer; user-select: none; }
.sp-timer.paused { color: #e3b341; }
.sp-clock { color: #a8a8b3; font-size: 20px; }
.sp-blank { display: none; padding: 1px 8px; border-radius: 4px; background: #e5484d; color: #fff; font-size: 13px; font-weight: 600; }
.is-blank .sp-blank { display: inline; }
.sp-help { margin-left: auto; color: #6b6b73; font-size: 12px; }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function readJson<T>(storage: Storage, key: string): T | undefined {
  try {
    const v = storage.getItem(key);
    return v ? (JSON.parse(v) as T) : undefined;
  } catch {
    return undefined;
  }
}
function writeJson(storage: Storage, key: string, v: unknown) {
  try {
    storage.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

function hms(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(t / 3600))}:${p(Math.floor(t / 60) % 60)}:${p(t % 60)}`;
}

/** Fit a stage (logical size) into a box element. */
function fitStage(stage: HTMLElement, box: HTMLElement, size: { width: number; height: number }) {
  const s = Math.min(box.clientWidth / size.width, box.clientHeight / size.height);
  const x = (box.clientWidth - size.width * s) / 2;
  const y = (box.clientHeight - size.height * s) / 2;
  stage.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
}

export function startPresenter(host: PresenterHost) {
  const { config, stage, list } = host;
  const size = config.size;
  const style = el("style");
  style.textContent = CSS;
  document.head.append(style);
  document.title = `presenter — ${document.title}`;

  // ---- layout --------------------------------------------------------------
  const root = el("div", "sp-root");
  const current = el("div", "sp-current");
  const side = el("div", "sp-side");
  const nextLabel = el("div", "sp-label");
  const next = el("div", "sp-next");
  next.style.aspectRatio = `${size.width} / ${size.height}`;
  const nextStage = el("div", "slider-stage sp-next-stage");
  next.append(nextStage);
  const notesLabel = el("div", "sp-label");
  notesLabel.append(el("span", undefined, "notes"), el("span", undefined, "+ / − size"));
  const notes = el("div", "sp-notes");
  side.append(nextLabel, next, notesLabel, notes);

  const bar = el("div", "sp-bar");
  const pos = el("span", "sp-pos");
  const stepEl = el("span", "sp-step");
  const timerEl = el("span", "sp-timer");
  timerEl.title = "click: pause / resume, r: reset";
  const clock = el("span", "sp-clock");
  const blank = el("span", "sp-blank", "screen blacked out (b)");
  const help = el("span", "sp-help", "→ / ← step · ↓ / ↑ slide · g go to · b blackout · f fullscreen · r reset timer");
  bar.append(pos, stepEl, timerEl, clock, blank, help);
  root.append(current, side, bar);
  document.body.append(root);
  current.append(stage);

  host.setViewport(() => ({ width: current.clientWidth, height: current.clientHeight }));
  const relayout = () => {
    host.setViewport(() => ({ width: current.clientWidth, height: current.clientHeight }));
    fitStage(nextStage, next, size);
  };
  new ResizeObserver(relayout).observe(root);

  // ---- notes size ----------------------------------------------------------
  let notesSize = readJson<number>(localStorage, NOTES_SIZE_KEY) ?? 24;
  const applyNotesSize = () => notes.style.setProperty("--sp-notes-size", `${notesSize}px`);
  applyNotesSize();

  // ---- timer ---------------------------------------------------------------
  // kept in sessionStorage so a live reload (dev) does not reset it
  let timer = readJson<{ start: number; paused?: number }>(sessionStorage, TIMER_KEY) ?? { start: Date.now() };
  const saveTimer = () => writeJson(sessionStorage, TIMER_KEY, timer);
  saveTimer();
  const tick = () => {
    const now = Date.now();
    timerEl.textContent = hms((timer.paused ?? now) - timer.start);
    timerEl.classList.toggle("paused", timer.paused !== undefined);
    clock.textContent = new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  setInterval(tick, 250);
  tick();
  timerEl.addEventListener("click", () => {
    if (timer.paused !== undefined) timer = { start: Date.now() - (timer.paused - timer.start) };
    else timer = { ...timer, paused: Date.now() };
    saveTimer();
    tick();
  });

  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "r") {
      timer = timer.paused !== undefined ? { start: Date.now(), paused: Date.now() } : { start: Date.now() };
      saveTimer();
      tick();
    } else if (e.key === "+" || e.key === "=") {
      notesSize = Math.min(64, notesSize + 2);
      writeJson(localStorage, NOTES_SIZE_KEY, notesSize);
      applyNotesSize();
    } else if (e.key === "-") {
      notesSize = Math.max(12, notesSize - 2);
      writeJson(localStorage, NOTES_SIZE_KEY, notesSize);
      applyNotesSize();
    }
  });

  // ---- position ------------------------------------------------------------
  const render = () => {
    const { index, step } = host.position();
    const slide = list[index];
    if (!slide) return;
    const steps = host.stepsAt(index);
    pos.textContent = `${index + 1} / ${list.length}`;
    stepEl.textContent = steps ? `step ${step} / ${steps}` : "";

    const html = slide.querySelector(":scope > .notes")?.innerHTML.trim() ?? "";
    notes.classList.toggle("empty", !html);
    if (html) notes.innerHTML = html;
    else notes.textContent = "no notes";
    applyNoteStep(notes, step);
    notes.querySelector(".note-current")?.scrollIntoView({ block: "nearest" });

    // next position: the next step of this slide, or the next slide at step 0
    let target: { el: HTMLElement; step: number } | undefined;
    if (step < steps) target = { el: slide, step: step + 1 };
    else if (index + 1 < list.length) target = { el: list[index + 1]!, step: 0 };
    nextLabel.replaceChildren(
      el("span", undefined, "next"),
      el("span", undefined, !target ? "" : target.el === slide ? `step ${target.step} / ${steps}` : `slide ${index + 2}`),
    );
    nextStage.replaceChildren();
    next.querySelector(".sp-end")?.remove();
    if (target) {
      const c = target.el.cloneNode(true) as HTMLElement;
      c.removeAttribute("id");
      for (const x of c.querySelectorAll("[id]")) x.removeAttribute("id");
      c.classList.add("is-current");
      applyStep(c, target.step);
      nextStage.append(c);
    } else {
      next.append(el("div", "sp-end", "end of deck"));
    }
    fitStage(nextStage, next, size);
  };
  window.addEventListener("slider:slidechange", render);
  render();
  // the preview clones rendered slides: refresh once fit (and plugin mounts) are done
  host.ready.then(render);
}
