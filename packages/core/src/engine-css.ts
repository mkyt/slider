import { ENGINE_TOKEN_DEFAULTS } from "./theme.js";

/**
 * Engine defaults (lowest cascade layer). Themes override everything here.
 * Structural rules the renderer relies on (stage, slide box, slot overflow)
 * also live here; themes should not need to touch them.
 */
export function engineCss(size: { width: number; height: number }, grid: { cols: number; rows: number }): string {
  return `
  :root {
    --slide-width: ${size.width}px;
    --slide-height: ${size.height}px;
    --grid-cols: ${grid.cols};
    --grid-rows: ${grid.rows};
    --grid-gap: 24px;
    --margin-top: 80px;
    --margin-right: 96px;
    --margin-bottom: 80px;
    --margin-left: 96px;
${Object.entries(ENGINE_TOKEN_DEFAULTS).map(([k, v]) => `    --${k}: ${v};\n`).join("")}  }
  html, body {
    margin: 0;
    padding: 0;
    background: #222;
  }
  body {
    overflow: hidden;
    font-synthesis: none;
    text-rendering: geometricPrecision;
    -webkit-font-smoothing: antialiased;
    -webkit-text-size-adjust: none;
    text-size-adjust: none;
  }
  *, *::before, *::after { box-sizing: border-box; }
  /* sub / superscripts (H~2~O, 10^-3^) must not push lines apart */
  sub, sup { font-size: 0.7em; line-height: 0; position: relative; vertical-align: baseline; }
  sup { top: -0.5em; }
  sub { top: 0.25em; }

  .slider-stage {
    position: absolute;
    top: 0;
    left: 0;
    width: var(--slide-width);
    height: var(--slide-height);
    transform-origin: 0 0;
  }
  .slide {
    position: absolute;
    inset: 0;
    width: var(--slide-width);
    height: var(--slide-height);
    overflow: hidden;
    isolation: isolate;
    visibility: hidden;
    background: var(--color-bg);
    color: var(--color-fg);
    font-family: var(--font-sans);
    font-size: var(--size-base);
    line-height: 1.5;
    word-break: auto-phrase;
    line-break: strict;
    overflow-wrap: anywhere;
    hanging-punctuation: allow-end;
  }
  .slide.is-current { visibility: visible; }
  /* bg-dim (language §7.2): a color laid over the slide background, under everything else (text
     on a photo). Negative-z boxes are under it too */
  .slide::before { content: ""; position: absolute; inset: 0; background: var(--bg-dim); pointer-events: none; }

  /* "all" view: every slide in normal flow, one per page (PDF export) */
  .view-all body { overflow: visible; background: none; }
  .view-all .slider-stage { position: static; transform: none !important; height: auto; }
  .view-all .slide { position: relative; visibility: visible; break-after: page; break-inside: avoid; }
  .view-all .slide.is-hidden { display: none; }
  .view-all .slide.is-excluded { display: none; }

  /* handout (export --handout): A4 pages, each slide scaled to the page width with its notes below */
  .view-handout, .view-handout body { background: #fff; }
  .view-handout .slider-stage { width: auto; }
  /* zoom, not transform: a transformed slide keeps its full-size layout box, and Chromium then
     shrinks the whole printed page to fit it */
  .view-handout .slide {
    zoom: var(--handout-k, 0.35);
    outline: calc(1px / var(--handout-k, 0.35)) solid #c8c8c8;
    outline-offset: calc(-1px / var(--handout-k, 0.35));
    break-before: page;
    break-after: auto;
  }
  .view-handout .slider-stage > .slide:first-child { break-before: auto; }
  .handout-notes {
    margin-top: 6mm;
    font-family: var(--font-sans);
    font-size: 11pt;
    line-height: 1.6;
    color: #222;
    word-break: auto-phrase;
    line-break: strict;
    overflow-wrap: anywhere;
  }
  .handout-label { color: #888; font-size: 9pt; margin-bottom: 2mm; }
  .handout-body > :first-child { margin-top: 0; }
  .handout-body p, .handout-body ul, .handout-body ol { margin: 0 0 0.6em; }

  .slide-content {
    position: absolute;
    top: var(--margin-top);
    right: var(--margin-right);
    bottom: var(--margin-bottom);
    left: var(--margin-left);
    display: grid;
    grid-template-columns: repeat(var(--grid-cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--grid-rows), minmax(0, 1fr));
    gap: var(--grid-gap);
  }
  .slot {
    --fit-scale: 1;
    position: relative;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    font-size: calc(var(--size-base) * var(--fit-scale));
  }
  .slot[data-valign="center"] { justify-content: center; }
  .slot[data-valign="bottom"] { justify-content: flex-end; }
  .slot-inner {
    flex: none;
    display: flow-root;
    min-width: 0;
  }
  .slot-inner > :first-child { margin-top: 0; }
  .slot-inner > :last-child { margin-bottom: 0; }

  /* figures in the flow (design §2.4): a paragraph of one image ([data-figure]) takes the height
     left in the slot before fit shrinks the text, down to --figure-min-height (or its own height,
     measured by the renderer as --figure-natural). Every container on the way from the slot to
     the figure (steps, in-flow boxes, flow containers and their cells) can shrink; the other
     blocks keep their size. Not in slots with a wrap box (floats). :where() keeps the
     specificity low, so themes can override */
  :where(.slot-inner:not(:has(.box-wrap))):has([data-figure]) { flex: 0 1 auto; }
  :where(.slot-inner:not(:has(.box-wrap))):has([data-figure]),
  :where(.slot-inner:not(:has(.box-wrap)) :is(.box:not(.box-placed, [data-h]), .box-inner, .cell, .step[data-step])):has([data-figure]) {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  :where(.slot-inner:not(:has(.box-wrap))):has([data-figure]) > :where(:not([data-figure], :has([data-figure]))),
  :where(.slot-inner:not(:has(.box-wrap)) :is(.box:not(.box-placed, [data-h]), .box-inner, .cell, .step[data-step])):has([data-figure]) > :where(:not([data-figure], :has([data-figure]))) {
    flex: none;
  }
  :where(.slot-inner:not(:has(.box-wrap)) :is(.box:not(.box-placed, [data-h]), .box-inner, .cell, .step[data-step], .flow)):has([data-figure]) {
    flex: 0 1 auto;
    min-height: 0;
  }
  :where(.slot-inner:not(:has(.box-wrap)) .flow[data-valign] > .cell):has([data-figure]) { max-height: 100%; }
  :where(.slot-inner:not(:has(.box-wrap)) [data-figure]) {
    flex: 0 1 auto;
    min-height: min(var(--figure-min-height), var(--figure-natural, 4em));
    display: flex;
    flex-direction: column;
  }
  :where(.slot-inner:not(:has(.box-wrap)) [data-figure] > img) {
    flex: 0 1 auto;
    min-height: 0;
    object-fit: contain;
    object-position: left top;
    align-self: flex-start;
  }
  .slot-inner .figure-measure { flex: none !important; min-height: 0 !important; }
  :where([data-figure] > figcaption) { flex: none; }

  /* An opt-in figure takes the remaining height after the other blocks. Its image starts from
     the slot width, can shrink vertically, and keeps its own height when width is the limit. */
  :where(.slot-inner):has(> [data-figure-upscale]) { flex-grow: 1; }
  :where(.slot-inner > [data-figure-upscale]) { flex: 1 1 0; max-height: max-content; }
  :where(.slot-inner > [data-figure-upscale]:not(.figure-measure) > img) { width: 100%; }

  /* a bleeding slot (slot spec bleed: true, design §3.3) reaches the slide's edge through negative
     margins (set inline); painted first, so slots over it stay on top (side=full), and dimmed with
     bg-dim like the background. A lone image in it covers the slot (fit=contain on the image: shown whole) */
  .slot[data-bleed] { order: -1; }
  .slot[data-bleed]::after { content: ""; position: absolute; inset: 0; background: var(--bg-dim); pointer-events: none; }
  .slot[data-bleed] > .slot-inner:has(> :is([data-figure], .box[data-media]):only-child) { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
  .slot[data-bleed] > .slot-inner > :is([data-figure], .box[data-media]):only-child,
  .slot[data-bleed] > .slot-inner > .box[data-media]:only-child > .box-inner,
  .slot[data-bleed] > .slot-inner > .box[data-media]:only-child > .box-inner > [data-figure]:only-child {
    flex: 1 1 0; min-height: 0; margin: 0; display: flex; flex-direction: column;
  }
  .slot[data-bleed] > .slot-inner > :is([data-figure], .box[data-media]):only-child img {
    flex: 1 1 0; min-height: 0; width: 100%; max-width: none; align-self: stretch;
    object-fit: var(--box-object-fit, cover); object-position: center;
  }

  /* footnotes (language §2.1): the notes of the slide's references, in a reserving box at the
     bottom of the content area. Themes restyle .slide-footnotes and sup.footnote-ref */
  .slide-footnotes { font-size: calc(var(--size-base) * 0.55); line-height: 1.35; color: var(--color-muted); }
  .slide-footnotes ol { margin: 0; padding-left: 1.8em; }
  .slide-footnotes li, .slide-footnotes p { margin: 0; }

  /* a figure with a caption (language §5.9): numbered with the counter "figure" across the deck;
     themes show it with figcaption::before { content: "Fig. " counter(figure) ". " } */
  figure { margin: 0 0 0.6em; }
  figcaption { margin-top: 0.3em; }
  .slider-stage { counter-reset: figure; }
  figure[data-figure] { counter-increment: figure; }

  /* where figures sit across (language §5.9): the token --figure-align (deck, slide), a flow
     container's align, or align= on the figure / in-flow box. Style queries read the inherited
     token at the figure's parent */
  .flow[data-align="center"] { --figure-align: center; }
  .flow[data-align="right"] { --figure-align: right; }
  .flow[data-align="left"] { --figure-align: left; }
  [data-figure][align="center"], .box:not(.box-placed)[data-align="center"] { --figure-align: center; }
  [data-figure][align="right"], .box:not(.box-placed)[data-align="right"] { --figure-align: right; }
  [data-figure][align="left"], .box:not(.box-placed)[data-align="left"] { --figure-align: left; }
  .box:not(.box-placed, .box-wrap)[data-align="center"] { margin-inline: auto; }
  .box:not(.box-placed, .box-wrap)[data-align="right"] { margin-inline: auto 0; }
  .box:not(.box-placed, .box-wrap)[data-align="left"] { margin-inline: 0 auto; }
  [data-figure][align] { text-align: var(--figure-align); }
  @container style(--figure-align: center) {
    :where([data-figure]) { text-align: center; }
    :where([data-figure] > img) { align-self: center; object-position: center top; }
    .box[data-media][data-w]:not(.box-placed, .box-wrap, [data-align]) { margin-inline: auto; }
  }
  @container style(--figure-align: right) {
    :where([data-figure]) { text-align: right; }
    :where([data-figure] > img) { align-self: flex-end; object-position: right top; }
    .box[data-media][data-w]:not(.box-placed, .box-wrap, [data-align]) { margin-inline: auto 0; }
  }

  .master { position: absolute; inset: 0; pointer-events: none; }

  /* boxes (design §2.4 / §6.2). Placed boxes are positioned in the content grid (or the slide);
     grid placement uses the abspos grid-area containing block. */
  .box { position: relative; }
  .box:not(.box-placed, .box-wrap) { margin: 0 0 0.6em; }
  .box-placed { position: absolute; min-width: 0; }
  .slide-boxes { position: absolute; inset: 0; pointer-events: none; }
  .slide-boxes > .box { pointer-events: auto; }
  /* frame=#id: the renderer puts the box in a frame over that element (logical px) */
  .box-frame { position: absolute; pointer-events: none; }
  .box-frame > .box { pointer-events: auto; }
  .box-inner { display: flow-root; min-width: 0; }
  /* a box's label (:::block[Title]): its title; themes style .bs-<name> .box-title */
  .box-title { font-weight: 700; margin: 0 0 0.3em; }
  .box-inner > :first-child { margin-top: 0; }
  .box-inner > :last-child { margin-bottom: 0; }
  .box[data-fit="shrink"] { --fit-scale: 1; overflow: hidden; }
  .box[data-fit="shrink"] > .box-inner { font-size: calc(1em * var(--fit-scale)); }
  .box[data-media] img { display: block; width: 100%; height: auto; max-width: none; }
  .box[data-media] > .box-inner > :is(p, figure) { margin: 0; }
  .box[data-media][data-h] > .box-inner,
  .box[data-media][data-h] > .box-inner > :is(p, figure) { height: 100%; }
  .box[data-media][data-h] img { height: 100%; object-fit: var(--box-object-fit, contain); }
  .box[data-media][data-h]:not([data-w]) img { width: auto; }
  .box[data-media][data-h]:not([data-w]) > .box-inner,
  .box[data-media][data-h]:not([data-w]) > .box-inner > :is(p, figure) { width: max-content; }
  .box-wrap { position: relative; }

  /* flow containers (design §2.4): CSS grids inside the flow. Cells stretch to the row height
     (equal frames); valign aligns their content instead. A swap puts every layer in one cell, so it
     is as large as its largest layer and fit does not change with the step (§2.6). */
  .flow { display: grid; gap: var(--flow-gap, var(--space-m)); margin: 0 0 0.6em; min-width: 0; }
  .flow > .cell { min-width: 0; margin: 0; }
  .flow > .cell > :first-child { margin-top: 0; }
  .flow > .cell > :last-child { margin-bottom: 0; }
  .flow[data-valign="top"] { align-items: start; }
  .flow[data-valign="center"] { align-items: center; }
  .flow[data-valign="bottom"] { align-items: end; }
  .flow[data-align="center"] { text-align: center; }
  .flow[data-align="right"] { text-align: right; }
  .flow-swap { grid-template-columns: minmax(0, 1fr); }
  .flow-swap > .cell { grid-area: 1 / 1; }
  .master-content { position: absolute; top: var(--margin-top); right: var(--margin-right); bottom: var(--margin-bottom); left: var(--margin-left); }
  .master-el { position: absolute; white-space: nowrap; }
  .master-sized { box-sizing: border-box; overflow: hidden; text-overflow: ellipsis; }

  h1, h2, h3, h4, h5, h6 { font-size: inherit; font-weight: 700; margin: 0 0 0.4em; line-height: 1.25; text-wrap: balance; }
  .slot-inner h2 { font-size: 1.2em; }
  .slot-inner h3 { font-size: 1.1em; }
  p { margin: 0 0 0.6em; }
  ul, ol { margin: 0 0 0.6em; padding-left: 1.4em; }
  li { margin: 0.15em 0; }
  li > ul, li > ol { margin: 0.1em 0; font-size: 0.9em; }
  img, svg, video { max-width: 100%; height: auto; }
  p:has(> img:only-child) { margin: 0; }
  code { font-family: var(--font-mono); font-size: 0.9em; }
  pre { font-family: var(--font-mono); font-size: 0.7em; margin: 0 0 0.6em; white-space: pre-wrap; }
  table { border-collapse: collapse; font-size: 0.8em; margin: 0 0 0.6em; }
  th, td { border-bottom: 1px solid color-mix(in srgb, currentColor 25%, transparent); padding: 0.2em 0.6em; }
  /* GFM column alignment (|--:|) is an align attribute, which any CSS text-align would override */
  th:not([align]), td:not([align]) { text-align: left; }
  blockquote { margin: 0 0 0.6em; padding-left: 0.8em; border-left: 0.15em solid var(--color-accent); }
  .notes { display: none; }
  /* ::agenda{depth=n}: sections deeper than n are left out (0: all levels) */
  li[data-depth="1"]:not([data-level="1"]),
  li[data-depth="2"]:not([data-level="1"], [data-level="2"]),
  li[data-depth="3"]:not([data-level="1"], [data-level="2"], [data-level="3"]) { display: none; }

  /* steps (design §2.6): not-yet-revealed elements keep their box, so fit does not change per step.
     The renderer sets .step-future / .step-past / .step-current / .step-gone (until=); themes
     style past / current through step-styles (never set visibility: visible — it would show
     through non-current slides). */
  .step-future, .step-gone { visibility: hidden; }

  :root:not(.mode-export) .box.is-overlapping,
  :root:not(.mode-export) .box.is-overflowing { outline: 6px dashed rgba(255, 0, 0, 0.6); outline-offset: -3px; }
  :root:not(.mode-export) .slot.is-overflowing { outline: 6px solid rgba(255, 0, 0, 0.6); outline-offset: -6px; }
`;
}
