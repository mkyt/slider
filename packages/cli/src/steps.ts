import path from "node:path";
import { compileDeck, type CompiledDeck, type Diagnostic, type StepEvent } from "@slider/core";
import { baseCompileOptions } from "./server.js";
import { htmlText } from "./notes-text.js";
import { parseRange } from "./range.js";

/**
 * `slider steps` (design §2.6): for every slide with steps, what happens at each step, with
 * source lines. Built from the compile result alone (`SlideOutput.stepEvents`), so no browser.
 */
export interface StepsOptions {
  file: string;
  /** `--range 1,6-8` (numbers as presented) */
  range?: string;
  /** Also list the slides without steps */
  all?: boolean;
}

export interface StepsSlide {
  /** As presented (1-based, hidden slides not counted) */
  number: number;
  /** data-index */
  index: number;
  title: string;
  steps: number;
  /** `"<path relative to the deck dir>:<line>"` of the slide */
  src: string;
  events: StepEvent[];
  /** Diagnostics about the slide's steps (step-empty, note-step, swap-follow, step-at, …) */
  diagnostics: Diagnostic[];
}

export interface StepsReport {
  deck: string;
  slides: StepsSlide[];
  /** compile errors (the report may be incomplete) */
  errors: Diagnostic[];
}

/** Diagnostic codes shown with the step list */
export const STEP_CODES = new Set(["step-empty", "note-step", "swap-follow", "step-at", "step-until", "swap-order", "swap-layers", "unknown-step-style"]);

export async function stepsReport(opts: StepsOptions): Promise<StepsReport> {
  const file = path.resolve(opts.file);
  const deck = await compileDeck({ ...baseCompileOptions(), file, sourceLines: true });
  return reportOf(deck, file, opts);
}

export function reportOf(deck: Pick<CompiledDeck, "slides" | "diagnostics">, file: string, opts: Pick<StepsOptions, "range" | "all"> = {}): StepsReport {
  const deckDir = path.dirname(file);
  const slides = deck.slides.filter((s) => !s.hidden);
  const pick = opts.range ? new Set(parseRange(opts.range, slides.length)) : undefined;
  const out: StepsSlide[] = [];
  slides.forEach((s, i) => {
    if (pick && !pick.has(i)) return;
    if (!opts.all && !s.steps && !s.stepEvents.length) return;
    const t = s.slots.find((x) => x.name === "title");
    out.push({
      number: i + 1,
      index: s.index,
      title: t ? htmlText(t.html) : "",
      steps: s.steps,
      src: `${path.relative(deckDir, s.source.file).split(path.sep).join("/")}:${s.source.line ?? 1}`,
      events: s.stepEvents,
      diagnostics: deck.diagnostics.filter((d) => d.slide === s.index && STEP_CODES.has(d.code)),
    });
  });
  return { deck: file, slides: out, errors: deck.diagnostics.filter((d) => d.severity === "error") };
}

export const MARKS: Record<StepEvent["kind"], string> = { show: "+", hide: "-", swap: "→", code: "*", note: "✎" };

/** Text form: one block per slide, one line per event, the step number on its first line. */
export function formatSteps(r: StepsReport, cwd: string): string {
  // relative to the working directory, or to the deck's directory when that is outside it
  const rel = (src: string | undefined) => {
    if (!src) return "";
    const f = path.relative(cwd, path.resolve(path.dirname(r.deck), src.replace(/:\d+$/, "")));
    return f.startsWith("..") ? src : f + src.slice(src.lastIndexOf(":"));
  };
  const lines: string[] = [];
  for (const s of r.slides) {
    lines.push(`${s.number}. ${s.title || "(untitled)"}  ${s.steps} step${s.steps === 1 ? "" : "s"}  ${rel(s.src)}`);
    const width = Math.max(0, ...s.events.map((e) => e.label.length));
    let last = -1;
    for (const e of s.events) {
      const num = e.step === last ? "" : String(e.step);
      last = e.step;
      lines.push(`  ${num.padStart(3)}  ${MARKS[e.kind]} ${e.label.padEnd(width)}  ${rel(e.src)}`.trimEnd());
    }
    for (const d of s.diagnostics) lines.push(`       ! ${d.severity} ${d.code}: ${d.message}`);
    lines.push("");
  }
  if (!r.slides.length) lines.push("no slides with steps", "");
  lines.push(`+ appears  - hidden again (until)  → swap layer  * code highlight  ✎ notes part`);
  return lines.join("\n");
}
