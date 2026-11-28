/** Step state of slides (design §2.6). */

/** Number of steps of a slide: the largest data-step inside it (plugins may add some at mount). */
export function stepsOf(slide: HTMLElement): number {
  let max = 0;
  for (const el of slide.querySelectorAll<HTMLElement>("[data-step]")) {
    const n = Number(el.dataset.step);
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max;
}

/**
 * Show a slide at `step`: elements with data-step > step get .step-future (visibility:hidden in
 * the engine CSS, so the layout — and fit — does not change), the ones revealed at this very
 * step get .step-current.
 */
export function applyStep(slide: HTMLElement, step: number): void {
  for (const el of slide.querySelectorAll<HTMLElement>("[data-step]")) {
    const n = Number(el.dataset.step);
    el.classList.toggle("step-future", n > step);
    el.classList.toggle("step-current", n === step);
  }
  slide.dataset.currentStep = String(step);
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
