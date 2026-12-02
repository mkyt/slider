/**
 * Print-only page structure (design §8): the handout view (each slide with its speaker notes,
 * A4 portrait), choosing a subset of slides, and heading marks for the PDF outline (bookmarks).
 * Everything here is undone by the returned cleanup, so the page goes back to the single view.
 */

export interface OutlineEntry {
  /** data-index of the slide that starts the section */
  slide: number;
  /** 1 = chapter */
  level: number;
}

/** A4 portrait, in CSS px */
const MM = 96 / 25.4;
export const HANDOUT_PAGE = { width: 210, height: 297, marginX: 16, marginY: 14 };

/** Scale of a slide on a handout page (the content width over the slide width). */
export function handoutScale(slideWidth: number): number {
  return ((HANDOUT_PAGE.width - 2 * HANDOUT_PAGE.marginX) * MM) / slideWidth;
}

/**
 * Bookmark levels: a section slide gets its section's level, other slides the level of the
 * section they are in + 1 (1 before the first section).
 */
export function outlineLevels(indices: number[], sections: OutlineEntry[]): Map<number, number> {
  const out = new Map<number, number>();
  let level = 0;
  for (const i of indices) {
    const sec = sections.find((s) => s.slide === i);
    if (sec) {
      level = sec.level;
      out.set(i, sec.level);
    } else out.set(i, level + 1);
  }
  return out;
}

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/**
 * Mark headings for Chromium's PDF outline (`page.pdf({ outline: true })` builds it from the
 * accessibility tree): the title of the first page of each slide gets `aria-level`, every other
 * heading `role=none`. Visual output does not change.
 */
export function markOutline(pages: HTMLElement[], sections: OutlineEntry[]): () => void {
  const undo: (() => void)[] = [];
  const set = (el: Element, name: string, value: string) => {
    const old = el.getAttribute(name);
    el.setAttribute(name, value);
    undo.push(() => (old === null ? el.removeAttribute(name) : el.setAttribute(name, old)));
  };
  const indices = [...new Set(pages.map((p) => Number(p.dataset.index)))];
  const levels = outlineLevels(indices, sections);
  const seen = new Set<number>();
  for (const page of pages) {
    const index = Number(page.dataset.index);
    const headings = [...page.querySelectorAll(HEADINGS)].filter((h) => !h.closest(".notes, .handout-notes"));
    const title = seen.has(index) ? undefined : (page.querySelector(`[data-slot="title"] :is(${HEADINGS})`) ?? headings[0]);
    seen.add(index);
    for (const h of headings) {
      if (h === title) set(h, "aria-level", String(levels.get(index) ?? 1));
      else set(h, "role", "none");
    }
  }
  return () => undo.forEach((f) => f());
}

/** The handout: notes after each slide, the slide scaled to the page width. */
export function startHandout(stage: HTMLElement, slides: { el: HTMLElement; number: number }[], total: number, size: { width: number; height: number }): () => void {
  const k = handoutScale(size.width);
  const style = document.createElement("style");
  // unlayered, after the deck CSS: wins over the theme's @page (slide size, no margin)
  style.textContent = `@page { size: ${HANDOUT_PAGE.width}mm ${HANDOUT_PAGE.height}mm; margin: ${HANDOUT_PAGE.marginY}mm ${HANDOUT_PAGE.marginX}mm; }`;
  document.head.append(style);
  stage.style.setProperty("--handout-k", String(k));
  const added: HTMLElement[] = [];
  slides.forEach(({ el: slide, number }) => {
    const notes = document.createElement("div");
    notes.className = "handout-notes";
    const label = document.createElement("div");
    label.className = "handout-label";
    label.textContent = `${number} / ${total}`;
    notes.append(label);
    const src = slide.querySelector<HTMLElement>(":scope > .notes");
    if (src?.innerHTML.trim()) {
      const body = document.createElement("div");
      body.className = "handout-body";
      body.innerHTML = src.innerHTML;
      for (const x of body.querySelectorAll("[id]")) x.removeAttribute("id");
      notes.append(body);
    }
    slide.after(notes);
    added.push(notes);
  });
  return () => {
    for (const n of added) n.remove();
    style.remove();
    stage.style.removeProperty("--handout-k");
  };
}
