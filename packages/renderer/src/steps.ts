/** Step state of slides (design §2.6, §2.9). */

/**
 * Number of steps of a slide: the largest data-step inside it (plugins may add some at mount),
 * or the largest step of a state sequence (`data-step-seq`).
 */
export function stepsOf(slide: HTMLElement): number {
  let max = 0;
  for (const el of slide.querySelectorAll<HTMLElement>("[data-step]")) {
    const n = Number(el.dataset.step);
    if (Number.isInteger(n) && n > max) max = n;
    const u = Number(el.dataset.stepUntil);
    if (el.dataset.stepUntil && Number.isInteger(u) && u > max) max = u;
  }
  for (const el of slide.querySelectorAll<HTMLElement>("[data-step-seq]")) {
    for (const n of seqOf(el)) if (n > max) max = n;
  }
  return max;
}

function seqOf(el: HTMLElement): number[] {
  return (el.dataset.stepSeq ?? "").split(/\s+/).map(Number).filter((n) => Number.isInteger(n));
}

/**
 * The state of a sequence at `step`: the index of the last entry of `seq` (step numbers where
 * each state begins, ascending) that has been reached; 0 before the first.
 */
export function seqState(seq: number[], step: number): number {
  let k = 0;
  seq.forEach((n, i) => {
    if (n <= step) k = i;
  });
  return k;
}

/**
 * Show a slide at `step`. Each element with `data-step=n` (and optionally `data-step-until=u`)
 * gets one state class: .step-future (n > step) or .step-gone (step >= u) — both
 * visibility:hidden in the engine CSS, so the layout (and fit) does not change — else
 * .step-current (n == step) or .step-past (n < step), which themes style (step-styles).
 *
 * `summary`: the slide as a whole rather than a moment of the talk (non-current slides, the
 * overview, one page per slide in export): visibility as at `step`, but no past / current, so
 * a step style does not dim the page.
 */
export function applyStep(slide: HTMLElement, step: number, opts: { summary?: boolean } = {}): void {
  for (const el of slide.querySelectorAll<HTMLElement>("[data-step]")) {
    if (el.closest(".notes")) continue;
    const n = Number(el.dataset.step);
    const u = el.dataset.stepUntil ? Number(el.dataset.stepUntil) : Infinity;
    const future = n > step;
    const gone = !future && step >= u;
    // a swap layer is the swap's content, not a revealed step: no past / current (design §2.6)
    const shown = !future && !gone && !opts.summary && !el.classList.contains("swap-layer");
    el.classList.toggle("step-future", future);
    el.classList.toggle("step-gone", gone);
    el.classList.toggle("step-current", shown && n === step);
    el.classList.toggle("step-past", shown && n < step);
  }
  // state sequences (code line highlights): an element with data-step-seq="0 3 4" is in state
  // 0, 1 or 2; its descendants with data-seq-on="0 2" get .seq-on in the states they list
  for (const el of slide.querySelectorAll<HTMLElement>("[data-step-seq]")) {
    const k = String(seqState(seqOf(el), step));
    el.dataset.seqState = k;
    for (const d of el.querySelectorAll<HTMLElement>("[data-seq-on]")) {
      d.classList.toggle("seq-on", (d.dataset.seqOn ?? "").split(/\s+/).includes(k));
    }
  }
  slide.dataset.currentStep = String(step);
}

/**
 * Notes with step markers (`[step]`, design §2.6): parts of `notes` with data-note-step < step get
 * .note-past, == step .note-current, > step .note-future (styled by the presenter view).
 */
export function applyNoteStep(notes: HTMLElement, step: number): void {
  for (const el of notes.querySelectorAll<HTMLElement>("[data-note-step]")) {
    const n = Number(el.dataset.noteStep);
    el.classList.toggle("note-past", n < step);
    el.classList.toggle("note-current", n === step);
    el.classList.toggle("note-future", n > step);
  }
}

/** `#3` → slide 2 step 0, `#3.2` → slide 2 step 2 (slides are 1-based in the hash). */
export function parsePosition(hash: string): { index: number; step: number } | undefined {
  const m = /^#?(\d+)(?:\.(\d+))?$/.exec(hash);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (n < 1) return undefined;
  return { index: n - 1, step: m[2] ? Number(m[2]) : 0 };
}

export function formatPosition(index: number, step: number): string {
  return `#${index + 1}${step > 0 ? `.${step}` : ""}`;
}
