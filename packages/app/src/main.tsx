/**
 * slider GUI editor (design §9), served by `slider dev` at /@app/.
 *
 * Left: CodeMirror (one state per open file, tabs). Right: the deck page in an iframe.
 * Bottom: problems (compile diagnostics + render warnings), the same list as the lint markers.
 */
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { EditorSelection, type EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { Preview } from "./preview.js";
import type { BuildMessage } from "./protocol.js";
import { slideAt, formatPosition, type SrcRef } from "./source.js";
import { findBoxAttrs, updateAttrBlock } from "./boxedit.js";
import { loadPref, savePref, Store, type Doc, type Problem } from "./store.js";
import "./style.css";

// ---- wiring (outside the component tree) ---------------------------------------

let syncFromPreview = false;
let cursorTimer: ReturnType<typeof setTimeout> | undefined;

/** Editor cursor → preview slide */
function followCursor(state: EditorState) {
  if (syncFromPreview) return;
  clearTimeout(cursorTimer);
  cursorTimer = setTimeout(() => {
    const doc = store.doc;
    if (!doc || !preview) return;
    const line = state.doc.lineAt(state.selection.main.head).number;
    const slide = slideAt(preview.anchors(), doc.rel, line);
    if (slide !== undefined) preview.goto(slide);
    syncPosition();
    store.emit();
  }, 80);
}

const store = new Store({ onCursor: followCursor, onStep: (slide, step, action) => stepAction(slide, step, action) });
let preview: Preview | undefined;
const currentSlide: { value: number | undefined } = { value: undefined };
const currentStep: { value: number } = { value: 0 };

// ---- steps (design §9): step bar and step gutter --------------------------------------

/** Position to go back to when the pointer leaves a step (hover shows it without moving) */
let scrubFrom: { slide: number; step: number } | undefined;

function syncPosition() {
  const pos = preview?.position();
  currentSlide.value = pos?.slide;
  currentStep.value = pos?.step ?? 0;
}

/** Hover (`enter` / `leave`) previews a step with its elements outlined; click goes there. */
function stepAction(slide: number, step: number, action: "click" | "enter" | "leave") {
  if (!preview) return;
  if (action === "leave") {
    preview.highlightStep(0, undefined);
    if (scrubFrom) preview.show(scrubFrom.slide, scrubFrom.step);
    scrubFrom = undefined;
  } else {
    if (action === "enter") scrubFrom ??= preview.position();
    else scrubFrom = undefined; // click: stay
    preview.show(slide, step);
    preview.highlightStep(slide, step);
  }
  syncPosition();
  store.emit();
}

/** Put the cursor on `line` of the active doc and scroll it into view. */
function revealLine(line: number, focus: boolean) {
  const view = store.view;
  if (!view) return;
  const l = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, line)));
  syncFromPreview = true;
  try {
    view.dispatch({ selection: EditorSelection.cursor(l.from), effects: EditorView.scrollIntoView(l.from, { y: "center" }) });
  } finally {
    syncFromPreview = false;
  }
  if (focus) view.focus();
}

async function jumpTo(file: string, line: number | undefined, focus = true) {
  const doc = await store.open(file);
  if (doc && line !== undefined) revealLine(line, focus);
}

function connectEvents() {
  const es = new EventSource("/@events");
  let first: string | undefined;
  es.addEventListener("hello", (e) => {
    store.connected = true;
    const id = (e as MessageEvent<string>).data;
    if (first !== undefined && id !== first) {
      // server restarted (or rebuilt while we were away): resync everything
      void store.onBuild({ id, changed: [...store.docs.keys()] });
      preview?.reload();
    }
    first = id;
    store.emit();
  });
  es.addEventListener("build", (e) => {
    const msg = JSON.parse((e as MessageEvent<string>).data) as BuildMessage;
    first = msg.id;
    void store.onBuild(msg);
    preview?.reload();
  });
  es.addEventListener("error", () => {
    store.connected = false;
    store.emit();
  });
}

function openWindow(mode?: "presenter") {
  const pos = preview?.position();
  const hash = pos ? formatPosition(pos.slide, pos.step) : "";
  if (mode === "presenter") window.open(`/?mode=presenter${hash}`, "slider-presenter", "popup=yes,width=1400,height=860");
  else window.open(`/${hash}`, "slider-deck");
}

// ---- boxes in the preview (design §9) ---------------------------------------------

const absPath = (rel: string) => (store.files ? `${store.files.dir}/${rel}` : rel);

/** The source of a box: its file (opened if needed) and its attribute block. */
async function boxSource(src: SrcRef) {
  const doc = store.findDoc(absPath(src.rel)) ?? store.findDoc(src.rel) ?? (await store.open(absPath(src.rel)));
  if (!doc) return undefined;
  const text = store.stateOf(doc).doc.toString();
  const block = findBoxAttrs(text, src.line);
  return block && { doc, text, block };
}

const boxHooks = {
  attrs: async (src: SrcRef) => (await boxSource(src))?.block.attrs,
  edit: (src: SrcRef, changes: Record<string, string | null>) => {
    void boxSource(src).then((s) => {
      if (!s) return;
      const insert = updateAttrBlock(s.text.slice(s.block.from, s.block.to), changes);
      store.edit(s.doc, { from: s.block.from, to: s.block.to, insert });
    });
  },
};

// ---- components ------------------------------------------------------------------

function useStore() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const off = store.subscribe(() => setTick((x) => x + 1));
    return () => void off();
  }, []);
  return store;
}

function Tabs() {
  const s = useStore();
  const [picking, setPicking] = useState(false);
  const open = new Set(s.tabs.map((t) => s.docs.get(t)?.rel));
  const others = (s.files?.files ?? []).filter((f) => !open.has(f.rel));
  return (
    <div class="tabs">
      {s.tabs.map((p) => {
        const d = s.docs.get(p)!;
        return (
          <div
            key={p}
            class={`tab${p === s.active ? " active" : ""}${d.conflict ? " conflict" : ""}`}
            title={d.path}
            onMouseDown={(e) => {
              if (e.button === 1) s.close(p);
              else s.activate(p);
            }}
          >
            <span class="name">{d.rel.split("/").pop()}</span>
            <span class="state">{d.conflict ? "!" : d.saving ? "…" : d.dirty ? "●" : ""}</span>
            {s.tabs.length > 1 && (
              <button
                class="close"
                title="close"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  s.close(p);
                }}
              >
                ×
              </button>
            )}
          </div>
        );
      })}
      <div class="picker">
        <button class="add" title="open a deck file" onClick={() => setPicking(!picking)} disabled={!others.length}>
          +
        </button>
        {picking && (
          <ul class="menu" onMouseLeave={() => setPicking(false)}>
            {others.map((f) => (
              <li
                key={f.path}
                onClick={() => {
                  setPicking(false);
                  void s.open(f.path);
                }}
              >
                {f.rel}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ConflictBar({ doc }: { doc: Doc }) {
  const s = useStore();
  if (doc.error) return <div class="banner error">{doc.error}</div>;
  if (!doc.conflict) return null;
  return (
    <div class="banner conflict">
      <span>
        <b>{doc.rel}</b>  was changed outside the editor (you have unsaved edits).
      </span>
      <button onClick={() => s.takeDisk(doc.path)}>Load from disk</button>
      <button onClick={() => void s.keepMine(doc.path)}>Overwrite with editor</button>
    </div>
  );
}

function EditorPane() {
  const s = useStore();
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const doc = s.doc;
    if (!host.current || s.view || !doc) return;
    s.view = new EditorView({ state: doc.state, parent: host.current });
    s.view.focus();
  });
  const doc = s.doc;
  return (
    <div class="editor-pane">
      <Tabs />
      {doc && <ConflictBar doc={doc} />}
      <div class="editor" ref={host} />
    </div>
  );
}

function PreviewPane() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current || preview) return;
    preview = new Preview(host.current, {
      onJump: (src) => {
        const abs = store.files ? `${store.files.dir}/${src.rel}` : src.rel;
        void jumpTo(abs, src.line);
      },
      onNavigate: (slide, step) => {
        currentSlide.value = slide;
        currentStep.value = step;
        const src = store.deck?.slides[slide]?.source;
        if (src && src.file === store.active && src.line) revealLine(src.line, false);
        store.emit();
      },
      onReady: (warnings, ok) => {
        scrubFrom = undefined;
        syncPosition();
        store.setRenderWarnings(ok ? warnings : []);
        // the cursor may point elsewhere after a rebuild (e.g. a new slide was typed)
        if (store.view) followCursor(store.view.state);
      },
      onKey: (e) => handleGlobalKey(e),
      boxes: boxHooks,
    });
    preview.reload();
  }, []);
  return (
    <div class="preview-pane">
      <div class="preview" ref={host} />
      <StepBar />
    </div>
  );
}

const KIND_MARK: Record<string, string> = { show: "+", hide: "−", swap: "→", code: "*", note: "✎" };

/** `"<rel path>:<line>"` → open it in the editor without moving the focus */
function jumpToSrc(src: string | undefined) {
  const m = src ? /^(.*):(\d+)$/.exec(src) : null;
  if (m) void jumpTo(absPath(m[1]!), Number(m[2]), false);
}

let stepListOpen = loadPref("stepList", false);

/**
 * The steps of the current slide (design §9): one tick per position, and (toggled) the event
 * list — what happens at each step with its source line, as `slider steps` prints it. Hovering
 * a tick or a step of the list shows that step with what changes outlined; clicking goes there
 * (and to the source line). Rebuilt from every build.
 */
function StepBar() {
  const s = useStore();
  const list = useRef<HTMLDivElement>(null);
  const slide = currentSlide.value;
  const out = slide !== undefined ? s.deck?.slides[slide] : undefined;
  const steps = out?.steps ?? 0;
  useEffect(() => {
    list.current?.querySelector(".current")?.scrollIntoView({ block: "nearest" });
  });
  if (!out || (!steps && !out.stepEvents?.length)) return <div class="stepbar empty">no steps</div>;
  const events = out.stepEvents ?? [];
  const last = Math.max(steps, ...events.map((e) => e.step));
  const positions = Array.from({ length: last + 1 }, (_, i) => i);
  const ticks = positions.slice(0, steps + 1);
  const rel = (src?: string) => (src ? ` (${src})` : "");
  const toggle = () => {
    stepListOpen = !stepListOpen;
    savePref("stepList", stepListOpen);
    s.emit();
  };
  return (
    <div class="steps" onMouseLeave={() => stepAction(slide!, 0, "leave")}>
      {stepListOpen && (
        <div class="step-list" ref={list}>
          {positions.map((n) => {
            const evs = events.filter((e) => e.step === n);
            const visual = evs.filter((e) => e.kind !== "note");
            if (n === 0 && !evs.length) return null;
            const go = (src?: string) => {
              stepAction(slide!, Math.min(n, steps), "click");
              jumpToSrc(src ?? evs.find((e) => e.src)?.src);
            };
            return (
              <div key={n} class={`group${n === currentStep.value ? " current" : ""}`} onMouseEnter={() => stepAction(slide!, Math.min(n, steps), "enter")}>
                <span class="num" onClick={() => go()}>
                  {n}
                </span>
                <ul>
                  {evs.map((e, i) => (
                    <li key={i} class={`k-${e.kind}`} onClick={() => go(e.src)} title={e.src ? `go to ${e.src}` : undefined}>
                      <span class="mark">{KIND_MARK[e.kind]}</span>
                      <span class="lbl">{e.label}</span>
                      {e.src && <span class="src">{e.src}</span>}
                    </li>
                  ))}
                  {n > 0 && !visual.length && <li class="warn">{n > steps ? "past the last step" : "nothing changes on the slide"}</li>}
                </ul>
              </div>
            );
          })}
        </div>
      )}
      <div class="stepbar">
        <span class="label">step</span>
        {ticks.map((n) => {
          const evs = events.filter((e) => e.step === n);
          const visual = evs.filter((e) => e.kind !== "note");
          const title = evs.length ? evs.map((e) => `${KIND_MARK[e.kind]} ${e.label}${rel(e.src)}`).join("\n") : n === 0 ? "entering the slide" : "nothing changes";
          return (
            <button
              key={n}
              class={`tick${n === currentStep.value ? " current" : ""}${n > 0 && !visual.length ? " empty" : ""}`}
              title={`step ${n}\n${title}`}
              onMouseEnter={() => stepAction(slide!, n, "enter")}
              onClick={() => {
                stepAction(slide!, n, "click");
                jumpToSrc(evs.find((e) => e.src)?.src);
              }}
            >
              {n}
              {evs.some((e) => e.kind === "note") && <span class="note">✎</span>}
            </button>
          );
        })}
        <span class="events">
          {!stepListOpen &&
            events
              .filter((e) => e.step === currentStep.value && e.kind !== "note")
              .map((e) => `${KIND_MARK[e.kind]} ${e.label}`)
              .join("  ")}
        </span>
        <button class={`list-toggle${stepListOpen ? " on" : ""}`} title="what happens at each step (as slider steps prints it)" onClick={toggle}>
          {stepListOpen ? "▾" : "▴"} events
        </button>
      </div>
    </div>
  );
}

function Problems() {
  const s = useStore();
  const [open, setOpen] = useState(() => loadPref("problems", true));
  const [info, setInfo] = useState(false);
  const all = s.problems();
  const shown = all.filter((p) => info || p.severity !== "info");
  const count = (sev: Problem["severity"]) => all.filter((p) => p.severity === sev).length;
  const toggle = () => {
    setOpen(!open);
    savePref("problems", !open);
  };
  const rel = (f: string | undefined) => (f && s.files && f.startsWith(s.files.dir + "/") ? f.slice(s.files.dir.length + 1) : f);
  return (
    <div class={`problems${open ? " open" : ""}`}>
      <div class="problems-head" onClick={toggle}>
        <span class="caret">{open ? "▾" : "▸"}</span>
        <span>Problems</span>
        {count("error") > 0 && <span class="count error">{count("error")} errors</span>}
        {count("warning") > 0 && <span class="count warning">{count("warning")} warnings</span>}
        {!count("error") && !count("warning") && <span class="count ok">no problems</span>}
        {count("info") > 0 && (
          <label onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={info} onChange={(e) => setInfo((e.target as HTMLInputElement).checked)} /> info ({count("info")})
          </label>
        )}
      </div>
      {open && (
        <ul>
          {s.buildError && (
            <li class="error">
              <span class="sev error">error</span>
              <span class="where">build</span>
              <span class="msg">{s.buildError}</span>
            </li>
          )}
          {shown.map((p, i) => (
            <li
              key={i}
              class={p.slide !== undefined && p.slide === currentSlide.value ? "current" : ""}
              onClick={() => {
                if (p.slide !== undefined) preview?.goto(p.slide, Infinity);
                // no slide (e.g. a bad ::slide attribute): let the preview follow the cursor
                if (p.file) void jumpTo(p.file, p.line).then(() => p.slide === undefined && store.view && followCursor(store.view.state));
              }}
            >
              <span class={`sev ${p.severity}`}>{p.severity}</span>
              <span class="where">
                {p.slide !== undefined ? `slide ${p.slide + 1}` : p.origin}
                {p.file && (
                  <span class="file">
                    {rel(p.file)}
                    {p.line ? `:${p.line}` : ""}
                  </span>
                )}
              </span>
              <span class="msg">
                <span class="code">{p.code}</span>
                {p.message}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Toolbar() {
  const s = useStore();
  const title = typeof s.deck?.meta.title === "string" ? s.deck.meta.title : "slider";
  const total = s.deck?.slides.length ?? 0;
  const doc = s.doc;
  const status = !doc ? "" : doc.conflict ? "conflict" : doc.saving ? "saving…" : doc.dirty ? "unsaved" : "saved";
  return (
    <header class="toolbar">
      <span class={`dot${s.connected ? "" : " off"}`} title={s.connected ? "connected" : "disconnected"} />
      <span class="title">{title}</span>
      <span class="slide-no">{currentSlide.value !== undefined ? `${currentSlide.value + 1} / ${total}` : ""}</span>
      <span class="spacer" />
      <span class="status">
        {status}
        {s.lastBuildMs !== undefined ? ` · build ${s.lastBuildMs}ms` : ""}
      </span>
      <label class="autosave" title="Saving makes the dev server recompile and refresh the preview">
        <input type="checkbox" checked={s.autosave} onChange={(e) => s.setAutosave((e.target as HTMLInputElement).checked)} /> Autosave
      </label>
      <button onClick={() => doc && void s.save(doc.path)} disabled={!doc?.dirty || !!doc.conflict} title="Save (⌘S)">
        Save
      </button>
      <button onClick={() => openWindow()} title="Open the slides in a new tab">
        Slides
      </button>
      <button onClick={() => openWindow("presenter")} title="Presenter view">
        Presenter
      </button>
    </header>
  );
}

function Split() {
  const [ratio, setRatio] = useState(() => loadPref("split", 0.45));
  const drag = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const parent = el.parentElement!;
    const move = (ev: PointerEvent) => {
      const r = parent.getBoundingClientRect();
      setRatio(Math.max(0.2, Math.min(0.8, (ev.clientX - r.left) / r.width)));
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      parent.classList.remove("dragging");
      setRatio((r) => (savePref("split", r), r));
    };
    parent.classList.add("dragging");
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  return (
    <main class="split" style={{ gridTemplateColumns: `${ratio}fr 6px ${1 - ratio}fr` }}>
      <EditorPane />
      <div class="divider" onPointerDown={drag} />
      <PreviewPane />
    </main>
  );
}

function App() {
  return (
    <>
      <Toolbar />
      <Split />
      <Problems />
    </>
  );
}

/** Shortcuts that work in the editor page and inside the preview iframe. */
function handleGlobalKey(e: KeyboardEvent): boolean {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === "s") {
    if (store.active) void store.save(store.active);
    return true;
  }
  if (e.key === "Escape" && store.view && !store.view.hasFocus) {
    store.view.focus();
    return true;
  }
  return false;
}

window.addEventListener("keydown", (e) => {
  if (handleGlobalKey(e)) e.preventDefault();
});
window.addEventListener("beforeunload", (e) => {
  if ([...store.docs.values()].some((d) => d.dirty)) e.preventDefault();
});

async function boot() {
  await store.refreshDeck();
  const prev = loadPref<{ tabs?: (string | undefined)[]; active?: string }>("tabs", {});
  const deckRel = store.files?.files.find((f) => f.path === store.files?.deck)?.rel ?? store.files?.deck ?? "";
  const wanted = [deckRel, ...(prev.tabs ?? []).filter((t): t is string => !!t && t !== deckRel)];
  for (const t of wanted) await store.open(t);
  if (prev.active) await store.open(prev.active);
  else if (deckRel) await store.open(deckRel);
  connectEvents();
  render(<App />, document.getElementById("app")!);
}

void boot();
