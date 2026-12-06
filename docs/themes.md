# Writing themes

A theme decides **everything about how slides look**: margins and grid gap, fonts, tokens such as colors, paragraph and character styles, master elements (page number, footer), slot placement for each layout, and how plugin output looks. The deck only refers to names, so swapping the theme gives the same deck a different look.

The specification is [design.md §3](design.md#3-theme-model); the implementation is `packages/core/src/theme.ts` (schema `ThemeSchema`).

## Getting started

```sh
slider init my-talk --theme mytheme     # a deck with themes/mytheme/ built on minimal (extends: minimal)
cd my-talk
slider styleguide mytheme -o styleguide.md && slider dev styleguide.md --open
```

The style guide is a deck showing every layout and slot, paragraph and character styles, tokens, Markdown elements, diagrams, code and math. `slider dev` re-renders whenever you save `theme.yaml` or the CSS, so edit while looking at it. When done, export it (`slider export styleguide.md --png`) and compare with the previous export to catch unintended changes.

To add a theme to an existing deck, put `themes/<name>/theme.yaml` next to it and write `theme: <name>` in the frontmatter.

## Building on another theme (`extends`)

A theme can build on another one and write only what differs:

```yaml
name: mytheme
extends: minimal          # a theme name (themes/<name>/ next to the deck, then built-in) or a path relative to this theme
tokens:
  color-accent: "#e11d48"
paragraph-styles:
  lead: { font-size: 1.3em, color: var(--color-accent) }
layouts:
  content:
    slots:
      title: { col: 1..12, row: 1, style: title, valign: bottom }
css: ./extra.css
```

| Section | How it merges with the base |
|---|---|
| `tokens`, `paragraph-styles`, `char-styles`, `box-styles`, `step-styles`, `slide-styles` | by name: a name in this theme replaces the base entry as a whole (`lead` above loses minimal's `font-weight`); other base names stay |
| `layouts` | by layout, and inside a layout by slot name (a slot spec replaces the base one; the other slots stay). `params` / `css` of a layout replace the base ones |
| `fonts` | added after the base fonts |
| `grid`, `master` | by key (`master.elements` replaces the whole list) |
| `css` | both are loaded, the base stylesheet first |
| `components/` | this theme's first, then the base theme's |
| plugin sections (`diagram`, `highlight`, `mermaid`) | by key |

The base may extend another theme; a cycle or a missing base gives `theme-extends`. Paths in each theme.yaml stay relative to its own directory.

### Adding a base to an existing theme

Adding `extends: minimal` also inherits omitted slots and their content templates, as well as the base stylesheet. For example, an omitted `title.meta` slot can start rendering `{{author}}` and `{{date}}`. Set that slot's `content: ""` to keep it empty when those fields are absent. The base stylesheet can also change the appearance of existing slots, such as title text on a dark band. Export a title slide and a representative content slide before and after adding the base. Use `slider doctor` to find missing variables and compare the PNGs to catch changes in appearance.

## How themes are found

The frontmatter `theme:`:

| Value | Looked up in |
|---|---|
| `theme: mytheme` (a name) | `themes/mytheme/` next to the deck → built-in (`minimal`) |
| `theme: ./path/to/dir` / `../x` / an absolute path | that directory (containing `theme.yaml`) |

If nothing is found, slider warns and renders with minimal. A theme directory:

```
themes/mytheme/
  theme.yaml        required
  extra.css         optional (referenced by css: in theme.yaml)
  fonts/            optional (bundled fonts)
  components/       optional (components provided by the theme; the deck's components/ take precedence)
```

## theme.yaml

```yaml
name: mytheme

# Margins and gap (logical px). The grid's columns and rows (default 12×6) and the logical size
# (1920×1080) are decided by the deck
grid: { gap: 24, margin: [72, 96] }            # margin: all / [vertical, horizontal] / [top, right, bottom, left]

fonts:
  # CSS containing @font-face (fontsource etc.). Package names are resolved from the theme directory,
  # then from slider's built-in themes (so minimal's fonts are available as is)
  - { css: "@fontsource-variable/noto-sans-jp/wght.css" }
  # or font files directly
  - { family: "My Sans", src: ./fonts/MySans-Regular.woff2, weight: 400 }
  - { family: "My Sans", src: ./fonts/MySans-Bold.woff2, weight: 700 }
  # `style` and `unicode-range` as in @font-face; a face can be added to another family for some characters
  - { family: "My Sans", src: ./fonts/Latin-Italic.woff2, style: italic, unicode-range: "U+0000-00FF" }
  # or a font installed on the machine, by family name (not bundled; see Fonts below)
  - { system: "Hiragino Sans" }

tokens:                 # become CSS custom properties (--color-accent etc.)
  font-sans: "'Noto Sans JP Variable', sans-serif"
  font-mono: "'JetBrains Mono Variable', 'Noto Sans JP Variable', monospace"
  color-fg: "#1a1a1a"
  color-bg: "#ffffff"
  color-accent: "#2563eb"
  color-muted: "#6b7280"
  size-base: 40px       # base text size. Write styles in em (they shrink with fit)
  space-s: 12px
  space-m: 24px
  space-l: 48px

paragraph-styles:       # .ps-<name>; used by {.lead} and a slot's style:
  title: { font-size: 1.6em, font-weight: 700, line-height: 1.25 }
  body: { font-size: 1em, line-height: 1.5 }
  lead: { font-size: 1.2em, color: var(--color-accent) }
  caption: { font-size: 0.6em, color: var(--color-muted) }

char-styles:            # .cs-<name>; used by :accent[...]
  accent: { color: var(--color-accent), font-weight: 700 }

box-styles:             # .bs-<name>; used by :::block{style=callout} and :::box{style=…}
  callout: { background: "color-mix(in srgb, var(--color-accent) 8%, transparent)", padding: 0.6em 0.9em }

slide-styles:           # .slide.sls-<name>; used by ::slide{style=inverse}
  # a key that is a token name (the theme's or the engine's: color-bg, bg-dim, …) sets that token
  # for the slide; other keys are CSS declarations on the slide element
  inverse: { color-bg: "#111827", color-fg: "#f9fafb", color-accent: "#93c5fd" }
  on-photo: { bg-dim: "rgb(0 0 0 / 0.5)", color-fg: "#ffffff" }   # with bg=photo.jpg

master:                 # on every slide
  background: var(--color-bg)
  elements:
    - { type: page-number, frame: slide, anchor: bottom-right, x: -48, y: -28, style: caption }
    - { type: text, frame: slide, anchor: bottom-left, x: 48, y: -28, style: caption, content: "{{section.title}}" }

layouts:
  content:
    slots:
      title: { col: 1..12, row: 1, style: title, valign: center, fit: shrink, min-scale: 0.6, fit-group: true }
      body: { col: 1..12, row: 2..6, style: body, fit: shrink, min-scale: 0.5 }
  two-col:
    params: { ratio: { default: "1:1" } }
    slots:
      left: { row: 2..6, style: body, fit: shrink }    # columns are computed from ratio
      right: { row: 2..6, style: body, fit: shrink }
  title:
    slots:
      meta: { col: 1..12, row: 6, style: caption, content: "{{author}}  {{date}}" }
    css: { --size-base: 48px }                         # declarations on .slide.layout-title

css: ./extra.css        # rules that YAML cannot express

# plugin sections (below)
diagram: { color: var(--color-accent), palette: [var(--color-accent), "#0d9488", "#d97706"] }
highlight: { tokens: { keyword: var(--color-accent) } }
mermaid: { theme: base, scale: 0.7, variables: { primaryColor: "#dbeafe" } }
```

### Missing pieces do not break

- Layouts and slots the theme does not define get the **engine's default placement** (no need to define `compare` / `media` / `statement` / `blank` and so on)
- Referring to a paragraph style that does not exist gives an info diagnostic and the engine's default look
- A schema violation gives a `theme-schema` error and renders with an empty theme. `slider doctor` shows it

### Layouts and slots (the engine contract)

Layout kinds and slot names are fixed by the engine; a theme cannot add them (it only decides their look). An unknown layout or slot under `layouts:` gives a `theme-layout` warning when the theme is loaded and is ignored.

| layout | slots | params |
|---|---|---|
| `title` | title, subtitle, meta | — |
| `section` | title, subtitle | `number` |
| `content` | title, body | — |
| `two-col` | title, left, right | `ratio` |
| `compare` | title, left-head, left, right-head, right | `ratio` |
| `media` | title, media, caption, body | `side` |
| `statement` | body | `align` |
| `agenda` | title, body | — |
| `blank` | — | — |

Slot specification (`SlotSpecSchema`):

| Key | Meaning |
|---|---|
| `col` / `row` | grid cells (1-based, `a..b` inclusive). The grid divides the area inside the margins into 12×6 (the deck can change this) |
| `style` | paragraph style (default: `title` for the title slot, `body` otherwise) |
| `fit` | `shrink` scales the slot down when it overflows (default `none`) |
| `min-scale` | lower bound of shrinking (default 0.5); an `overflow` warning below it |
| `fit-group` | `true` aligns the same slot of the same layout across the deck to the smallest scale (e.g. equal title sizes) |
| `valign` | `top` / `center` / `bottom` |
| `bleed` | `true` extends the slot through the margins to the slide's edge on each side where its cells meet the grid's edge (a photo to the paper's edge). A lone image in it covers the slot (`fit=contain` on the image: whole); it is drawn under the other slots and dimmed by the `bg-dim` token. Grid slots only. Layout parameters are on the slide as `data-param-<name>` (minimal widens the gap beside the photo with `.layout-media[data-param-side="right"]`) |
| `content` | template used when the slot is empty (`"{{author}}"` etc.) |
| `x` / `y` / `w` / `h` | place the slot in logical px instead of by cells alone (see below) |
| `anchor` | reference point that `x y` offset from (same names as boxes and master elements; default `top-left`) |
| `frame` | `content` (default: the grid area of `col` / `row`, else the area inside the margins) / `slide` (the whole slide) |

A slot with any of `x y w h anchor frame` is **placed**: absolutely positioned in its frame, `w` / `h` defaulting to the frame's size. Use it for things the grid cannot express, such as a title inside a header band of fixed height that spans the whole width:

```yaml
grid: { gap: 24, margin: [150, 84, 94, 84] }    # the body starts below the band
layouts:
  content:
    slots:
      title: { frame: slide, x: 0, y: 0, h: 120, style: title, valign: center, fit: shrink }
      body: { col: 1..12, row: 1..6, style: body, fit: shrink }
```

```css
.slide.layout-content .slot-title { background: var(--color-accent); border-radius: 0 0 32px 32px; padding: 0 32px; }
```

A placed slot still fits (`fit: shrink`) and still counts for `reserve` and box overlap checks.

The left and right columns of `two-col` / `compare` are always computed from `ratio` (left = round(columns × a/(a+b)), at least one column on each side).

### Master elements

| Key | Meaning |
|---|---|
| `type` | `page-number` / `text` / `image` (a logo: `{ type: image, src: logo.svg, anchor: top-right, x: -40, y: 28, h: 56 }`; `src` is relative to theme.yaml and served with the deck; give `w` or `h`, the other follows the image. A missing file gives `master-image`) |
| `frame` | `slide` (relative to the whole slide) / `content` (relative to the area inside the margins) |
| `anchor` | `top-left` / `top` / `top-right` / `left` / `center` / `right` / `bottom-left` / `bottom` / `bottom-right` (`bottom-center` etc. are aliases). An unknown value gives a `theme-anchor` warning when the theme is loaded and uses `top-left` |
| `x` / `y` | offset from the anchor (logical px; negative values move inward from the right / bottom) |
| `w` / `h` | fixed size (logical px). `h` also sets the line height, so the text is centered vertically and `text-align` works; overflowing text ends with an ellipsis. An element with a size is drawn **even when its text is empty** (a band: a footer segment that stays on slides without a section); without a size, an empty element is left out |
| `style` | paragraph style |
| `content` | a template: the contents of a `text` element (`{{section.title}}`, `{{title}}` etc.; `{{#if footer}}{{footer}}{{else}}{{section.title}}{{/if}}` for a deck-chosen text with a fallback); for `page-number` the format (default `{{slide.label}}`: the number, `A1` … in the appendix; e.g. `"{{slide.label}} / {{slide.total}}"`) |
| `class` | extra class names (space-separated) to style one element: `.master-el.foot-course { … }` |

They are hidden on `title` / `section` layouts by default (a slide can set `footer=true|false`).

A footer of colored segments (three bands with rounded right ends, as in Marp's neobeam) needs only colors in CSS:

```yaml
master:
  elements:
    - { type: text, anchor: bottom-left, x: 0, w: 655, h: 63, class: "foot foot-1", content: "{{title}}" }
    - { type: text, anchor: bottom-left, x: 600, w: 695, h: 63, class: "foot foot-2", content: "{{course}}" }
    - { type: text, anchor: bottom-left, x: 1240, w: 680, h: 63, class: "foot foot-3", content: "{{section.title}}" }
    - { type: page-number, anchor: bottom-right, w: 150, h: 63, class: foot, content: "{{slide.label}} / {{slide.total}}" }
```

```css
.master-el.foot { font-size: 27px; color: white; }
.master-el.foot-1 { padding-left: 14px; background: var(--color-accent-darkest); border-radius: 0 32px 32px 0; z-index: 3; }
.master-el.foot-2 { padding-left: 55px; text-align: center; background: var(--color-accent-dark); border-radius: 0 32px 32px 0; z-index: 2; }
.master-el.foot-3 { padding: 0 180px 0 55px; text-align: right; background: var(--color-accent); }
```

## Writing CSS

The `css:` file goes into the `theme` layer. The cascade:

```
@layer engine, plugin, theme, deck, slide;
```

| Layer | Contents |
|---|---|
| engine | engine defaults (slide box, slot grid, defaults for headings and paragraphs) |
| plugin | plugin default CSS (KaTeX, highlight colors, diagram defaults) |
| theme | CSS generated from theme.yaml + the theme's css + plugins' `themeCss` |
| deck | the frontmatter `tokens:` |
| slide | token overrides in `::slide{color-accent=...}` |

A later layer wins regardless of specificity, so a theme can override plugin styles with plain selectors, and token overrides in the deck or a slide beat the theme. **Write colors and sizes with tokens (`var(--color-accent)`)** so deck and slide overrides take effect.

### The DOM contract

```html
<section class="slide layout-two-col [is-hidden] [user classes]" data-index="3" data-layout="two-col" data-param-ratio="2:1">
  <div class="slide-content">                          <!-- the grid inside the margins -->
    <div class="slot slot-title" data-slot="title" data-valign="center">
      <div class="slot-inner ps-title"><h1>…</h1></div>
    </div>
    <div class="slot slot-left" data-slot="left">
      <div class="slot-inner ps-body">
        <p class="ps-lead">…</p> <span class="cs-accent">…</span>
        <li data-step="1" class="step-future|step-current|step-past|step-gone">…</li>
        <div class="box bs-callout block">               <!-- :::block[Definition 1]{style=callout} -->
          <div class="box-inner">
            <div class="box-title">Definition 1</div>     <!-- the label, when there is one -->
            <p>…</p>
          </div>
        </div>
      </div>
    </div>
  </div>
  <div class="master">…<div class="master-el master-page-number ps-caption">4</div></div>
</section>
```

- Shrinking sets `--fit-scale` on `.slot` → `font-size: calc(var(--size-base) * var(--fit-scale))`. **Write sizes and spacing inside slots in em** (anything in px does not shrink; see [Sizes that shrink and sizes that stay](#sizes-that-shrink-and-sizes-that-stay))
- Boxes: a box style's declarations go on `.box.bs-<name>`; style its title and content with `.bs-<name> > .box-inner > .box-title` and `.bs-<name> > .box-inner > p`. A placed box adds `.box-placed`, an image box `[data-media]`
- Do not touch `.slot`'s `overflow: hidden`, the grid placement or the size of `.slide` (measurement would break)
- Steps: the default is `.step-future, .step-gone { visibility: hidden }`. Never set `visibility: visible` (it would show through hidden slides). Style past and current steps with `step-styles` in theme.yaml (`dim: { past: { opacity: 0.35 } }` → `.ss-dim`), which decks pick with `:::steps{style=dim}` or `step-style: dim`. They apply only while presenting (and in `--steps=all` export), not to the one-page-per-slide view
- Table of contents: `::agenda` emits `<li data-state="done|current|ancestor|upcoming" data-level="1|2|…">` (`ancestor` = the chapter that encloses the current section; `data-level` from `::slide{level=2}`). Highlight the current section and indent the levels in the theme CSS; CSS counters can number the chapters:

```css
.slide.layout-agenda .slot-body li[data-state="current"] { color: var(--color-accent); font-weight: 700; }
.slide.layout-agenda .slot-body li[data-level="2"] { padding-left: 1.7em; font-size: 0.85em; }
.slide.layout-agenda .slot-body ul { counter-reset: chapter; }
.slide.layout-agenda .slot-body li[data-level="1"] { counter-increment: chapter; }
.slide.layout-agenda .slot-body li[data-level="1"]::before { content: counter(chapter) ". "; }
```

### Sizes that shrink and sizes that stay

`fit: shrink` changes only one thing: the font size of the slot (`--fit-scale`, in 0.05 steps down to `min-scale`). A length follows the shrink only if it is relative to that font size, so the unit you pick decides how the length behaves:

| Unit | On `.slot` and inside it | Use for |
|---|---|---|
| `em` | shrinks with the text | text sizes, margins and padding around content, images and icons that sit in the text flow |
| `px` (and tokens such as `var(--space-m)`) | stays the same | rules, border widths, corner radii, anything sized to the slide (bands, the footer) |
| `rem`, `%`, `vw` / `vh` | stays the same (not relative to the slot's font) | avoid for spacing inside slots; `width: 100%` for "full width" is fine |
| unitless `line-height` | shrinks (it multiplies the font size) | line spacing |

A length that does not shrink takes up the same room at every scale, so the text has to shrink further to make up for it. With the same twelve-item list and an image below it, the body shrank to 70% with the image at `width: 240px` and only to 75% at `width: 6em` (the same size at a 40px base). When you port a theme whose CSS was written in px, decide for each length which column it belongs to; most lengths inside slots should become em (px ÷ `size-base`, e.g. 24px at a 40px base = 0.6em).

An example that ports a theme with a title band, a body with figures, and a footer:

```css
/* Title band, drawn on the title slot: the radius and the rule stay put;
   the padding is in em so it tightens with the title. */
.slide.layout-content .slot-title {
  background: var(--color-accent);
  border-radius: 12px;                  /* stays */
  border-bottom: 4px solid var(--color-fg); /* stays */
  padding: 0 0.6em;                     /* shrinks with the title (fit-group keeps titles equal) */
}

/* Body: spacing and figures in em, so a long list and its figure shrink as one unit */
.slot-body p:has(> img:only-child) { margin: 0.4em 0; }      /* gap shrinks */
.slot-body p:has(> img:only-child) img { width: 12em; }      /* a figure on its own line shrinks with the text */
.slot-body li img { height: 1.2em; vertical-align: -0.2em; } /* an icon inside a line of text */
.slot-body hr { border: 0; border-top: 2px solid var(--color-muted); margin: 0.6em 0; } /* line stays, gap shrinks */

/* Footer: master elements are outside the slots and never shrink. Write them in px */
.master-el.master-page-number { min-width: 64px; text-align: right; }
```

Notes:

- `em` on `.slot` itself is already the scaled size (the slot sets its own font size), so padding on `.slot` shrinks too. If a band must keep the same height at every scale, give it a fixed height in px, or draw it as a background on `.slide` instead of on the slot
- An image that should keep its size whatever the text does (a logo, a photo with a fixed spot) does not belong in a shrinking slot: put it in a placed box (`![](logo.png){x=… y=… w=…}`, sized in logical px) or in the master
- A figure (a paragraph of one image, also in blocks and flow cells) takes the height left in the slot before the text shrinks, down to the token `figure-min-height` (engine default `4em`; set it in `tokens:` to keep figures larger). Its width otherwise comes from the image or the slot, not from the font. The token `figure-align` (`left` / `center` / `right`) sets where figures sit across; a theme whose figures are centered sets `figure-align: center`. A figure's caption (`figcaption`, from the image's alt text) takes the paragraph style `caption`; captioned figures are counted with the CSS counter `figure`, shown only if the theme asks: `figcaption::before { content: "図 " counter(figure) " "; }`
- In a box with `fit=shrink` the scale is on `.box-inner`, so a box style's own `padding` / `border` (on `.box`) stays; lengths inside the box content shrink
- Check the result with `slider doctor --fit-below 1`, which lists every slot that shrank and by how much; a px length that should have been em usually shows up as a slot that shrinks more than its text suggests

### Fonts

- To keep exports consistent, **bundle every glyph you use** (`local()` is stripped). Characters drawn with system fonts are reported by `slider doctor` (`font-glyph-missing`) and the render warning `font-not-bundled`
- To use a font installed on the machine instead (a theme ported from Marp that names an OS font), declare it by family name and use the name in the tokens:

  ```yaml
  fonts:
    - { system: "Hiragino UD Sans Rd StdN" }
  tokens:
    font-sans: "'Hiragino UD Sans Rd StdN', 'Noto Sans JP Variable', sans-serif"
  ```

  Nothing is bundled and the OS picks the weights. On a machine without the font, the preview, `slider doctor` and export report `font-system-missing`. Exports then depend on the machine: PDF and PNG keep what was drawn, but a `slider build` page needs the font on the viewer's machine, and `font-glyph-missing` cannot check installed fonts
- Bundle bold / italic weights (`font-synthesis: none`). Japanese fonts have no italics: minimal adds Source Sans 3 Italic (the design its Latin letters come from) to the `Noto Sans JP Variable` family with a `unicode-range` for Latin and Greek, so `*emphasis*` is slanted in Latin text and stays upright in Japanese
- For Japanese (and other CJK) text, list a bundled CJK font after the Latin font (see `font-mono` above)

## Plugin sections

| Section | Contents |
|---|---|
| `diagram:` | `color` (main color), `palette` (node colors, `--dg-palette-N`). DOM and CSS variables: design.md §7.2 |
| `highlight:` | `tokens: { keyword, string, comment, function, constant, parameter, punctuation, … }` (Shiki's `--shiki-token-*`). Defaults are derived from the tokens |
| `mermaid:` | `theme` (`base` recommended), `scale` (text size in diagrams relative to body text), `variables` (Mermaid themeVariables; `var()` allowed) |

A custom plugin's section name is its `themeSchema.key` ([plugins.md](plugins.md)).

## Sharing themes

A theme is a directory: copy it or share it as a git submodule. To make it a package, see `themes/minimal/package.json` (fonts as `dependencies`). To make it built-in, add it to `builtinThemes()` in `packages/cli/src/paths.ts`.
