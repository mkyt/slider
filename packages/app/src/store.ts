/**
 * Editor state outside the UI framework: open files, saving, external changes, diagnostics.
 *
 * Saving goes through the dev server (`PUT /@file`), which writes the file; the watcher then
 * rebuilds and sends `build` + `reload` over SSE — the same path as an external editor.
 *
 * Conflicts: every file remembers the disk version it is based on. A save sends it
 * (`x-slider-base`) and the server refuses (409) when the file changed meanwhile. An external
 * change to a file without unsaved edits is applied to the buffer; with unsaved edits the file
 * is marked as conflicting and autosave stops until the user picks a side.
 */
import type { EditorState, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { createState, languageOf, withDiagnostics, withStepMarks, type EditorHooks, type LineDiagnostic, type StepMark } from "./editor.js";
import type { BuildMessage, DeckJson, Diagnostic, FileJson, FilesJson, RenderWarning } from "./protocol.js";
import { diffText } from "./source.js";

export interface Doc {
  path: string;
  rel: string;
  state: EditorState;
  /** Disk content the buffer is based on */
  base: { text: string; version: string };
  /** Disk content that changed under unsaved edits (or refused a save) */
  conflict?: { text: string; version: string };
  saving: boolean;
  dirty: boolean;
  error?: string;
}

export interface Problem {
  severity: "error" | "warning" | "info";
  origin: "compile" | "render";
  code: string;
  message: string;
  slide?: number;
  file?: string;
  line?: number;
  column?: number;
}

const AUTOSAVE_MS = 350;

export class Store {
  docs = new Map<string, Doc>();
  tabs: string[] = [];
  active: string | undefined;
  deck: DeckJson | undefined;
  files: FilesJson | undefined;
  renderWarnings: RenderWarning[] = [];
  buildError: string | undefined;
  lastBuildMs: number | undefined;
  connected = false;
  autosave = loadPref("autosave", true);
  view: EditorView | undefined;
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private hooks: EditorHooks;

  constructor(extra: { onCursor: (state: EditorState) => void; onStep?: EditorHooks["onStep"] }) {
    this.hooks = {
      onStep: (...a) => extra.onStep?.(...a),
      completion: () => ({
        vocabulary: this.deck?.vocabulary,
        markdownFiles: this.files?.files.filter((f) => /\.md$/i.test(f.rel) && f.path !== this.files?.deck).map((f) => f.rel),
      }),
      onChange: (state) => this.changed(state),
      onCursor: (state) => extra.onCursor(state),
      save: () => {
        if (this.active) void this.save(this.active);
      },
    };
  }

  subscribe(f: () => void) {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  emit() {
    for (const f of this.listeners) f();
  }

  get doc(): Doc | undefined {
    return this.active ? this.docs.get(this.active) : undefined;
  }

  // ---- loading ---------------------------------------------------------------

  async refreshDeck() {
    const [deck, files] = await Promise.all([getJson<DeckJson>("/@deck.json").catch(() => undefined), getJson<FilesJson>("/@files")]);
    if (deck) this.deck = deck;
    this.files = files;
    this.applyDiagnostics();
    this.applyStepMarks();
    this.emit();
  }

  /** Open a file (deck-relative or absolute path) and make it the active tab. */
  async open(p: string): Promise<Doc | undefined> {
    const existing = this.findDoc(p);
    if (existing) {
      this.activate(existing.path);
      return existing;
    }
    let f: FileJson;
    try {
      f = await getJson<FileJson>(`/@file?path=${encodeURIComponent(p)}`);
    } catch (e) {
      console.warn(`[slider] cannot open ${p}: ${String(e)}`);
      return undefined;
    }
    const again = this.docs.get(f.path); // opened meanwhile
    if (again) {
      this.activate(again.path);
      return again;
    }
    const doc: Doc = {
      path: f.path,
      rel: f.rel,
      state: createState(f.text, this.hooks, languageOf(f.path)),
      base: { text: f.text, version: f.version },
      saving: false,
      dirty: false,
    };
    this.docs.set(doc.path, doc);
    this.tabs.push(doc.path);
    this.applyDiagnostics(doc);
    this.applyStepMarks(doc);
    this.activate(doc.path);
    return doc;
  }

  findDoc(p: string): Doc | undefined {
    return this.docs.get(p) ?? [...this.docs.values()].find((d) => d.rel === p);
  }

  activate(p: string) {
    if (this.active === p) return;
    this.stash();
    this.active = p;
    const doc = this.docs.get(p);
    if (doc && this.view) this.view.setState(doc.state);
    savePref("tabs", { tabs: this.tabs.map((t) => this.docs.get(t)?.rel), active: doc?.rel });
    this.emit();
  }

  close(p: string) {
    const doc = this.docs.get(p);
    if (!doc) return;
    if (doc.dirty && !confirm(`${doc.rel} has unsaved changes. Close anyway?`)) return;
    const i = this.tabs.indexOf(p);
    this.tabs.splice(i, 1);
    this.docs.delete(p);
    if (this.active === p) {
      this.active = undefined;
      const next = this.tabs[Math.min(i, this.tabs.length - 1)];
      if (next) this.activate(next);
    }
    savePref("tabs", { tabs: this.tabs.map((t) => this.docs.get(t)?.rel), active: this.doc?.rel });
    this.emit();
  }

  /** Keep the view's state for the active doc (the view owns it while active). */
  private stash() {
    const doc = this.doc;
    if (doc && this.view) doc.state = this.view.state;
  }

  stateOf(doc: Doc): EditorState {
    return doc.path === this.active && this.view ? this.view.state : doc.state;
  }

  /** Replace a doc's state (works for the active one too). */
  private update(doc: Doc, spec: TransactionSpec) {
    if (doc.path === this.active && this.view) {
      this.view.dispatch(spec);
      doc.state = this.view.state;
    } else {
      doc.state = doc.state.update(spec).state;
    }
  }

  // ---- editing & saving --------------------------------------------------------

  /** A change made outside the editor view (e.g. dragging a box in the preview); undoable. */
  edit(doc: Doc, change: { from: number; to: number; insert: string }) {
    this.update(doc, { changes: change, userEvent: "input.preview" });
    if (doc.path === this.active && this.view) return; // the view's change listener did the rest
    doc.dirty = doc.state.doc.toString() !== doc.base.text;
    if (doc.dirty && this.autosave && !doc.conflict) this.schedule(doc.path);
    this.emit();
  }

  private changed(state: EditorState) {
    const doc = this.doc;
    if (!doc) return;
    doc.state = state;
    const dirty = state.doc.toString() !== doc.base.text;
    if (dirty !== doc.dirty) {
      doc.dirty = dirty;
      this.emit();
    }
    if (dirty && this.autosave && !doc.conflict) this.schedule(doc.path);
  }

  private schedule(p: string) {
    clearTimeout(this.timers.get(p));
    this.timers.set(p, setTimeout(() => void this.save(p), AUTOSAVE_MS));
  }

  setAutosave(on: boolean) {
    this.autosave = on;
    savePref("autosave", on);
    if (on) for (const d of this.docs.values()) if (d.dirty && !d.conflict) this.schedule(d.path);
    this.emit();
  }

  async save(p: string, force = false): Promise<void> {
    const doc = this.docs.get(p);
    if (!doc) return;
    clearTimeout(this.timers.get(p));
    if (doc.saving) {
      this.schedule(p); // one save at a time; retry after it
      return;
    }
    if (doc.conflict && !force) return;
    const text = this.stateOf(doc).doc.toString();
    if (text === doc.base.text && !force) return;
    doc.saving = true;
    doc.error = undefined;
    this.emit();
    try {
      const res = await fetch(`/@file?path=${encodeURIComponent(doc.path)}`, {
        method: "PUT",
        headers: { "content-type": "text/plain; charset=utf-8", "x-slider-base": doc.base.version },
        body: text,
      });
      if (res.status === 409) {
        const disk = (await res.json()) as FileJson;
        if (disk.text === text) doc.base = { text, version: disk.version };
        else doc.conflict = { text: disk.text, version: disk.version };
      } else if (!res.ok) {
        doc.error = `save failed: ${res.status} ${await res.text()}`;
      } else {
        const { version } = (await res.json()) as { version: string };
        doc.base = { text, version };
        doc.conflict = undefined;
      }
    } catch (e) {
      doc.error = `save failed: ${String(e)}`;
    } finally {
      doc.saving = false;
      doc.dirty = this.stateOf(doc).doc.toString() !== doc.base.text;
      this.emit();
    }
  }

  /** Conflict: take the disk version (drops unsaved edits). */
  takeDisk(p: string) {
    const doc = this.docs.get(p);
    if (!doc?.conflict) return;
    doc.base = doc.conflict;
    doc.conflict = undefined;
    this.replaceText(doc, doc.base.text);
    doc.dirty = false;
    this.emit();
  }

  /** Conflict: keep the buffer and overwrite the file. */
  async keepMine(p: string) {
    const doc = this.docs.get(p);
    if (!doc?.conflict) return;
    doc.base = doc.conflict;
    doc.conflict = undefined;
    await this.save(p, true);
  }

  private replaceText(doc: Doc, text: string) {
    const change = diffText(this.stateOf(doc).doc.toString(), text);
    if (change) this.update(doc, { changes: change });
  }

  // ---- server events -------------------------------------------------------------

  /** After a rebuild: pick up external changes of open files, then refresh the deck. */
  async onBuild(msg: BuildMessage) {
    this.buildError = msg.error;
    this.lastBuildMs = msg.ms;
    await Promise.all(
      msg.changed.map(async (p) => {
        const doc = this.docs.get(p);
        if (!doc || doc.saving) return;
        let disk: FileJson;
        try {
          disk = await getJson<FileJson>(`/@file?path=${encodeURIComponent(p)}`);
        } catch {
          return; // deleted or no longer a dependency
        }
        if (disk.version === doc.base.version) return; // our own save
        const buffer = this.stateOf(doc).doc.toString();
        if (disk.text === buffer) {
          doc.base = { text: disk.text, version: disk.version };
          doc.dirty = false;
        } else if (!doc.dirty) {
          doc.base = { text: disk.text, version: disk.version }; // first: the change listener compares with it
          this.replaceText(doc, disk.text);
          doc.dirty = false;
        } else {
          doc.conflict = { text: disk.text, version: disk.version };
        }
      }),
    );
    await this.refreshDeck();
  }

  // ---- diagnostics -----------------------------------------------------------------

  problems(): Problem[] {
    const out: Problem[] = [];
    for (const d of this.deck?.diagnostics ?? []) out.push(fromDiagnostic(d));
    for (const w of this.renderWarnings) {
      const slide = w.slide !== undefined && w.slide >= 0 ? w.slide : undefined;
      const src = slide !== undefined ? this.deck?.slides.find((s) => s.index === slide)?.source : undefined;
      out.push({
        severity: w.code === "font-not-loaded" ? "error" : "warning",
        origin: "render",
        code: w.code,
        message: w.message,
        slide,
        file: src?.file,
        line: src?.line,
      });
    }
    const order = { error: 0, warning: 1, info: 2 };
    return out.sort((a, b) => order[a.severity] - order[b.severity] || (a.slide ?? -1) - (b.slide ?? -1));
  }

  setRenderWarnings(w: RenderWarning[]) {
    this.renderWarnings = w;
    this.applyDiagnostics();
    this.emit();
  }

  /** Push the step events of each open file into its editor state (step gutter). */
  applyStepMarks(only?: Doc) {
    for (const doc of only ? [only] : this.docs.values()) {
      this.update(doc, withStepMarks(stepMarksOf(this.deck, doc.rel)));
    }
  }

  /** Push problems of each open file into its editor state (lint markers). */
  applyDiagnostics(only?: Doc) {
    const problems = this.problems();
    for (const doc of only ? [only] : this.docs.values()) {
      const list: LineDiagnostic[] = problems
        .filter((p) => p.file === doc.path && p.line !== undefined)
        .map((p) => ({ line: p.line!, column: p.origin === "compile" ? p.column : undefined, severity: p.severity, message: `${p.code}: ${p.message}`, source: p.origin }));
      this.update(doc, withDiagnostics(this.stateOf(doc), list));
    }
  }
}

/** The step events of each line of a file (`src` is `<path relative to the deck dir>:<line>`). */
export function stepMarksOf(deck: Pick<DeckJson, "slides"> | undefined, rel: string): StepMark[] {
  const out = new Map<string, StepMark>();
  for (const s of deck?.slides ?? []) {
    for (const e of s.stepEvents ?? []) {
      const m = e.src ? /^(.*):(\d+)$/.exec(e.src) : null;
      if (!m || m[1] !== rel) continue;
      const line = Number(m[2]);
      const key = `${line}/${s.index}`;
      if (!out.has(key)) out.set(key, { line, slide: s.index, events: [] });
      out.get(key)!.events.push({ step: e.step, kind: e.kind, label: e.label });
    }
  }
  return [...out.values()];
}

function fromDiagnostic(d: Diagnostic): Problem {
  return { severity: d.severity, origin: "compile", code: d.code, message: d.message, slide: d.slide, file: d.source?.file, line: d.source?.line, column: d.source?.column };
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return (await res.json()) as T;
}

export function loadPref<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`slider-app:${key}`);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export function savePref(key: string, v: unknown) {
  try {
    localStorage.setItem(`slider-app:${key}`, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}
