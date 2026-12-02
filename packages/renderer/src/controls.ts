/**
 * Presentation controls (design §6.5): overview (`o` / Esc), go to a slide (`g`), fullscreen
 * (`f`), blackout (`b` / `.`) and swipe. The keys follow Marp (bespoke), Slidev and reveal.js.
 *
 * The overview is the same stage with the navigable slides laid out in a grid and scaled down
 * with a transform (their layout, and so their fit, does not change).
 */
import { applyStep, stepsOf } from "./steps.js";

export interface ControlsHost {
  html: HTMLElement;
  stage: HTMLElement;
  /** navigable slides */
  list: HTMLElement[];
  size: { width: number; height: number };
  position(): { index: number; step: number };
  goto(index: number, step?: number): void;
  next(): void;
  prev(): void;
  /** single view: refit the stage (after leaving the overview) */
  rescale(): void;
  /** Tell the other windows (blackout is shown on the audience window) */
  postBlank(on: boolean): void;
  /** Presenter view: no overview (its stage lives in a box), and blackout is only marked, not shown */
  presenter: boolean;
}

export interface Controls {
  /** Handle a key; true when it was used */
  key(e: KeyboardEvent): boolean;
  setBlank(on: boolean, remote?: boolean): void;
  blank(): boolean;
}

const CSS = `
.view-overview body { overflow: auto; background: #1a1a1e; }
.view-overview .slider-stage {
  position: static; transform: none !important; width: auto; height: auto;
  display: grid; grid-template-columns: repeat(var(--ov-cols), var(--ov-w));
  gap: var(--ov-gap); padding: var(--ov-gap); justify-content: center;
}
.view-overview .slider-stage > .slide { display: none; }
.view-overview .slider-stage > .slide.is-in-overview {
  display: block; position: relative; visibility: visible; cursor: pointer;
  transform: scale(var(--ov-k)); transform-origin: 0 0;
  margin-right: calc(var(--slide-width) * (var(--ov-k) - 1));
  margin-bottom: calc(var(--slide-height) * (var(--ov-k) - 1));
  outline: calc(2px / var(--ov-k)) solid rgba(255, 255, 255, 0.15);
}
.view-overview .slider-stage > .slide.is-overview-cursor { outline: calc(4px / var(--ov-k)) solid #3b82f6; }
.view-overview .slider-stage > .slide.is-current:not(.is-overview-cursor) { outline-color: rgba(255, 255, 255, 0.5); }
.slider-blank { position: fixed; inset: 0; z-index: 2147483000; background: #000; cursor: none; }
.slider-goto {
  position: fixed; top: 24px; left: 50%; transform: translateX(-50%); z-index: 2147483001;
  display: flex; gap: 8px; align-items: center; padding: 10px 14px; border-radius: 8px;
  background: #1f1f24; color: #e5e5ea; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.4);
  font: 15px/1.4 ui-sans-serif, system-ui, -apple-system, "Hiragino Sans", sans-serif;
}
.slider-goto input {
  width: 10em; padding: 4px 8px; border: 1px solid #44444c; border-radius: 4px;
  background: #111114; color: inherit; font: inherit;
}
.slider-goto .hint { color: #8b8b93; font-size: 12px; }
.slider-goto.error input { border-color: #e5484d; }
`;

/**
 * Parse what was typed in the go-to box: `12` (slide 12), `12.3` (slide 12, step 3), or a slide
 * id (`intro` / `#intro`). Slides are 1-based. Returns a 0-based index into `ids`, or undefined.
 */
export function parseGoto(input: string, ids: string[]): { index: number; step: number } | undefined {
  const s = input.trim().replace(/^#/, "");
  if (!s) return undefined;
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (m) {
    const n = Number(m[1]);
    if (n < 1 || n > ids.length) return undefined;
    return { index: n - 1, step: m[2] ? Number(m[2]) : 0 };
  }
  const i = ids.indexOf(s);
  return i >= 0 ? { index: i, step: 0 } : undefined;
}

/** Overview grid: column count and scale for a window width. */
export function overviewGrid(viewport: number, slideWidth: number, count: number, gap = 24, thumb = 320): { cols: number; k: number } {
  const cols = Math.max(1, Math.min(count || 1, Math.floor((viewport - gap) / (thumb + gap)) || 1));
  const w = (viewport - gap * (cols + 1)) / cols;
  return { cols, k: Math.max(0.05, w / slideWidth) };
}

export function startControls(host: ControlsHost): Controls {
  const { html, stage, list, size } = host;
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.append(style);

  // ---- overview --------------------------------------------------------------
  let overview = false;
  let cursor = 0;
  let cols = 1;
  const GAP = 24;

  const layoutOverview = () => {
    // the scrollbar takes width: measure the body without it
    const g = overviewGrid(document.documentElement.clientWidth, size.width, list.length, GAP);
    cols = g.cols;
    stage.style.setProperty("--ov-cols", String(cols));
    stage.style.setProperty("--ov-k", String(g.k));
    stage.style.setProperty("--ov-w", `${size.width * g.k}px`);
    stage.style.setProperty("--ov-gap", `${GAP}px`);
  };
  const showCursor = () => {
    list.forEach((s, i) => s.classList.toggle("is-overview-cursor", i === cursor));
    list[cursor]?.scrollIntoView({ block: "nearest" });
  };
  const openOverview = () => {
    overview = true;
    cursor = host.position().index;
    for (const s of list) {
      s.classList.add("is-in-overview");
      applyStep(s, stepsOf(s), { summary: true }); // every slide fully revealed
    }
    html.classList.add("view-overview");
    layoutOverview();
    showCursor();
  };
  const closeOverview = (go?: number) => {
    overview = false;
    html.classList.remove("view-overview");
    for (const s of list) s.classList.remove("is-in-overview", "is-overview-cursor");
    window.scrollTo(0, 0);
    const { index, step } = host.position();
    if (go !== undefined && go !== index) host.goto(go, 0);
    else host.goto(index, step); // restores the current slide's step state
    host.rescale();
  };
  const moveCursor = (d: number) => {
    cursor = Math.max(0, Math.min(list.length - 1, cursor + d));
    showCursor();
  };
  window.addEventListener("resize", () => {
    if (overview) layoutOverview();
  });
  stage.addEventListener("click", (e) => {
    if (!overview) return;
    const slide = (e.target as HTMLElement).closest<HTMLElement>(".slide");
    const i = slide ? list.indexOf(slide) : -1;
    if (i >= 0) closeOverview(i);
  });

  // ---- blackout --------------------------------------------------------------
  let blankEl: HTMLElement | undefined;
  let blanked = false;
  const setBlank = (on: boolean, remote = false) => {
    if (on === blanked) return;
    blanked = on;
    if (on && !host.presenter) {
      blankEl = document.createElement("div");
      blankEl.className = "slider-blank";
      blankEl.addEventListener("click", () => setBlank(false));
      document.body.append(blankEl);
    } else {
      blankEl?.remove();
      blankEl = undefined;
    }
    html.classList.toggle("is-blank", on);
    if (!remote) host.postBlank(on);
    window.dispatchEvent(new CustomEvent("slider:blank", { detail: { on } }));
  };

  // ---- go to -----------------------------------------------------------------
  let gotoEl: HTMLElement | undefined;
  const closeGoto = () => {
    gotoEl?.remove();
    gotoEl = undefined;
  };
  const openGoto = () => {
    if (gotoEl) return;
    const box = document.createElement("form");
    box.className = "slider-goto";
    const input = document.createElement("input");
    input.placeholder = `1–${list.length}, 3.2 or id`;
    input.setAttribute("aria-label", "go to slide");
    const hint = document.createElement("span");
    hint.className = "hint";
    hint.textContent = "Enter / Esc";
    box.append("Go to", input, hint);
    box.addEventListener("submit", (e) => {
      e.preventDefault();
      const p = parseGoto(input.value, list.map((s) => s.id));
      if (!p) {
        box.classList.add("error");
        return;
      }
      closeGoto();
      if (overview) closeOverview(p.index);
      host.goto(p.index, p.step);
    });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation(); // the deck keys must not act while typing
      if (e.key === "Escape") closeGoto();
      else box.classList.remove("error");
    });
    input.addEventListener("blur", () => setTimeout(closeGoto, 0));
    document.body.append(box);
    gotoEl = box;
    input.focus();
  };

  // ---- fullscreen ------------------------------------------------------------
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  // ---- swipe -----------------------------------------------------------------
  let touch: { x: number; y: number; t: number } | undefined;
  window.addEventListener(
    "touchstart",
    (e) => {
      const t = e.touches[0];
      touch = e.touches.length === 1 && t && !overview ? { x: t.clientX, y: t.clientY, t: Date.now() } : undefined;
    },
    { passive: true },
  );
  window.addEventListener(
    "touchend",
    (e) => {
      const t = e.changedTouches[0];
      if (!touch || !t) return;
      const dx = t.clientX - touch.x;
      const dy = t.clientY - touch.y;
      const quick = Date.now() - touch.t < 800;
      touch = undefined;
      if (!quick || Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (blanked) setBlank(false);
      if (dx < 0) host.next();
      else host.prev();
    },
    { passive: true },
  );

  const key = (e: KeyboardEvent): boolean => {
    if (overview) {
      switch (e.key) {
        case "ArrowRight":
          moveCursor(1);
          return true;
        case "ArrowLeft":
          moveCursor(-1);
          return true;
        case "ArrowDown":
          moveCursor(cols);
          return true;
        case "ArrowUp":
          moveCursor(-cols);
          return true;
        case "Home":
          moveCursor(-Infinity);
          return true;
        case "End":
          moveCursor(Infinity);
          return true;
        case "Enter":
        case " ":
        case "o":
          closeOverview(cursor);
          return true;
        case "Escape":
          closeOverview();
          return true;
        case "g":
          openGoto();
          return true;
        case "f":
          toggleFullscreen();
          return true;
        default:
          return true; // swallow the deck keys while the overview is open
      }
    }
    switch (e.key) {
      case "o":
      case "Escape":
        if (e.key === "Escape" && blanked) setBlank(false);
        else if (!host.presenter) openOverview();
        else return false;
        return true;
      case "g":
        openGoto();
        return true;
      case "f":
        toggleFullscreen();
        return true;
      case "b":
      case "B":
      case ".":
        setBlank(!blanked);
        return true;
      default:
        return false;
    }
  };

  return { key, setBlank, blank: () => blanked };
}
