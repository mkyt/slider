# slider deck language (reference for deck authors)

A condensed version of `docs/language.md` in the slider repository (the full specification, with every attribute and diagnostic). Sections are ordered by **layer**: the syntax, then names fixed by the engine, then names a theme, a plugin or the deck defines.

## 1. How a deck is read

A deck is GFM Markdown + YAML frontmatter + three additions:

| | Form |
|---|---|
| directives | `:name[label]{attrs}` (text, inline) · `::name[label]{attrs}` (leaf, one line) · `:::name{attrs}` … `:::/name` (container, holds blocks) |
| attribute blocks | `Paragraph {.lead}` · `- item {data-state=done}` · `![](f.png){x=1120 w=640}` · ```` ```ts {2-3|5} ```` |
| templates | `{{title}}` (in components also `{{#each}}` `{{#if}}` `{{children}}`) |

**A directive's meaning = its kind (number of colons) + its name.** Names are looked up in this order; the first match wins:

| # | Who defines it | Names | Kind |
|---|---|---|---|
| 1 | engine: structure | `slide`, `include` / `notes` | leaf / leaf or container |
| 2 | engine: flow, placement, steps | `block`, `cols`, `grid`, `swap`, `box`, `steps`, `step` | container |
| 3 | layout: slots | `title` `subtitle` `meta` `body` `left` `right` `left-head` `right-head` `media` `caption` | container |
| 4 | components | `components/<name>.md` of the deck, then the theme, then built-in (`agenda`) | any |
| 5 | plugins | `diagram`, … | as declared |
| 6 | — | anything else: unknown, rendered as a plain block (`unknown-directive`) | |

For text directives (`:name[…]`): component → plugin → **character style of the theme** → unknown (`unknown-char-style`). A class on a character style is another character style (`:accent[x]{.mark}`) or a plain class (info).

- Written as the wrong kind (`::title[x]`, `:::slide`, `::box`), a reserved name is not that directive: `directive-kind` gives the right form
- Slots, `notes` and `::slide` work only at the **top level** of a slide, not inside another container (`directive-position`)
- Names of rows 1–3 cannot be component or plugin names

Other names: layouts (engine, §4), paragraph / character / box / step styles and tokens (theme, §5), `{{…}}` variables (deck, §7).

## 2. Syntax

CommonMark + GFM, plus subscript `H~2~O` and superscript `10^-3^` (as in Pandoc: no spaces inside, `\ ` for one; strikethrough needs two tildes `~~x~~`).

Citations and footnotes: `text[^smith]` + `[^smith]: Smith J. *Nature* 2020.` (the definition anywhere in the same file) puts a superscript number in the text and the note at the bottom of the slide; the slots above make room. Numbers run across the deck, so a source keeps its number. Do not place citation boxes by hand.

### Frontmatter

```yaml
---
theme: minimal              # a built-in name, or themes/<name>/, or ./path/to/theme
title: Talk title           # any key is a variable: {{title}}, {{author}}, …
author: Name
date: 2026-12-01
footer: JSAP 2026 · 3B-04   # minimal: on every slide (bottom left); default: the section title
size: 16:9                  # 16:9 (1920×1080) / 4:3 (1440×1080)
grid: 12x6                  # the standard grid (default)
lang: en                    # the page language (default ja)
breaks: false               # join the lines of a paragraph (CommonMark). Default: each line break is kept
plugins: [./plugins/x.mjs]  # extra plugins. The built-ins (math, highlight, diagram, mermaid) are on by default
mermaid: false              # <plugin name>: false disables a plugin
tokens:                     # deck-wide token overrides (names the theme defines)
  color-accent: "#e11d48"
step-style: dim             # step style of every slide
math:
  macros: { "\\R": "\\mathbb{R}" }
insert:                     # insert rule: a table of contents before every section
  - before: { layout: section }
    slide: { layout: agenda }
    body: "::agenda"
---
```

### Slides

- A slide break is **a line with only `---`** with blank lines around it (`***` does not break slides; text right above `---` becomes a heading: `setext-heading`)
- A line break inside a paragraph is a line break on the slide
- The first heading of a slide goes to the `title` slot

### Directives and closing

Close containers **by name**: `:::/name` closes the innermost open `name`, so blocks nest without counting colons. A bare `:::` closes the innermost open container. Warnings: `directive-close-mismatch` (a close skips an inner block), `directive-close-stray`, `directive-unclosed`.

```markdown
:::step
:::block{style=callout}
Inside the step
:::/block
:::/step
```

`:name` without `[label]` or `{attrs}` is plain text (`Note:this` is not a call).

### Attribute blocks

`{.class #id key=value}` at the **end** of a paragraph or heading, **after a space** (or alone on the next line); on a list item, at the end of its first paragraph (goes on the `<li>`). One block per paragraph. An unread `{…}` stays as text and gives `block-attrs`.

### Variables

`{{name}}` is replaced in text only — not in attribute values, URLs or code (`template-attr`). Undefined → empty + `template-missing`. `{{#each}}` / `{{#if}}` only in components (`template-block`).

## 3. Engine vocabulary

### `::slide{…}` (first block of the slide; HTML comments before it are fine)

```markdown
::slide{layout=two-col ratio=2:1 #results toc="Results" bg=color-bg footer=false hidden}
```

| Attribute | Meaning |
|---|---|
| `layout` | §4. Default `content` |
| `#id` | the slide's id (`{{slide.id}}`, section id, insert rule target) |
| `section` / `section="Title"` | start a section here whatever the layout (bare: the slide's title). The following slides get it as `{{section.title}}` |
| `level=2` | with a section start: a section inside the previous chapter |
| `toc` | the section's short name in tables of contents |
| `style` | a slide style of the theme: a whole-slide look (`minimal`: `inverse` dark, `accent`, `on-photo` with `bg=photo.jpg`) |
| `bg` | background: a token name (`color-accent`) or an image file. Text on a photo: add `style=on-photo`, or the token `bg-dim="rgb(0 0 0 / 0.5)"` |
| `footer` / `footer=false` | show / hide the master elements (page number, footer). Hidden on `title` / `section` by default |
| `hidden` | leave out of exports (hatched in dev) |
| `appendix` | backup slides from here: numbered A1, A2 …, not in `{{slide.total}}` (`::slide{appendix section="Appendix"}`) |
| `step-style` | the slide's step style (`none` turns the deck's off) |
| layout parameters | `ratio` / `side` / `align` / `number` |
| a token name | override for this slide only (`color-accent="#e11d48"`) |

Other attributes give `unknown-slide-attr`.

### `::include` and `notes`

```markdown
::include{src=sections/02-method.md}

::notes[Short speaker notes]

:::notes
Longer notes. Markdown works here.
[step] This part is highlighted at the next step
:::/notes
```

- Included files may contain `---` (several slides) but no frontmatter. `src` is the only attribute (`include-attr`): a reusable part with parameters is a component
- In notes, `[step]` / `[step:3]` at the start of a paragraph or bullet starts the part for that step

### Flow: `:::block`, `:::cols`, `:::grid`, `:::swap`

```markdown
:::cols{ratio=2:1 gap=l}
:::block
### Left column
Two blocks, so wrapped in :::block
:::/block
![](fig.svg)
:::/cols

:::grid{cols=3 steps}
- Card 1
- Card 2
- Card 3
:::/grid

:::swap
- ![](arch-1.svg)
- ![](arch-2.svg)
:::/swap
```

- A titled frame (definition, theorem): `:::block[Definition 1]{style=callout}` — the label is the box's title
- `:::block` stays in the flow: groups blocks, frames them (`style=callout`; `minimal`: `callout`, `card`, `card-accent`, `stamp`, `caption`), forms a cell. Takes `w` / `h` / `style` / `fit` / `align` only (placement attributes warn `block`)
- One panel of a figure: `![](fig2.png){crop=0,50,50,0}` (percent cut from top, right, bottom, left, as in CSS; the top-left quarter here). No need to make cut image files; step through panels with a `:::swap` of the same image with different crops
- Enlarging a standalone figure: `![](f.svg){upscale align=center}` uses the available width and height, keeping the whole image and room for its caption. Use it directly in a non-bleeding slot, without box sizing or placement.
- Centering figures: `![](f.svg){align=center}` (one figure), `align=center` on a block or a `cols` / `grid` (the figures inside), `::slide{figure-align=center}` or frontmatter `tokens: { figure-align: center }` (all figures)
- **Cells** of `cols` / `grid` / `swap`: the items of a single list, otherwise each block. **A cell of several blocks is a `:::block`**. Images side by side: as a list (`- ![](a.svg)`); images on consecutive lines are one cell (`flow-images`)
- `cols`: `ratio=2:1` / `1:2:1` (default equal; cells ≠ parts gives `cols-count`, usually a missing `:::block`)
- `grid`: `cols=n` (default: one row up to 4 cells, then even rows)
- `swap`: layers in one place, **one visible at a time**: the first from the start, each next one replaces it at the next step. `:::swap{at=2}` = the second layer at step 2 (to follow a `:::steps` list). The default export shows only the last layer
- Common: `gap=s|m|l` or px (default `m`), `valign=top|center|bottom`, `align=left|center|right`, `steps` (cols / grid: cells one by one)
- Whole slide in two columns → layout `two-col` / `compare` (per-column fit, aligned heads). Part of a slot, three columns, cards, logos → flow containers. Designed cards → `:::diagram{type=cards}`

### Placement: `:::box` and the image shorthand

```markdown
![Pipeline](images/pipeline.svg){x=1120 y=360 w=640 reserve=right}

:::box{anchor=bottom-right x=-40 y=-40 w=300 style=stamp}
DRAFT
:::/box
```

The shorthand is an image **alone in its paragraph** with all its attributes in one `{…}`. Anything else (text, a caption, several elements) uses `:::box`. A `:::box` must have a placement attribute (`x y anchor frame col row reserve wrap`); without one it gives `box-in-flow` (write `:::block`).

| Attribute | Meaning |
|---|---|
| `x y w h` | logical px (1920×1080 for 16:9) or `%` of the frame. Without `h` the height follows the content |
| `anchor` | `top-left` (default) `top` `top-right` `left` `center` `right` `bottom-left` `bottom` `bottom-right`; `x y` are offsets from it (`anchor=bottom-right x=-40 y=-40`) |
| `frame` | `content` (default, inside the margins) / `slide` (bleeds) / `slot:<name>` (full `:::box` form only: in the shorthand `:name` is read as a directive) / `#<id>` (an element of the slide: annotations on a figure, `![](f.svg){#fig}` + `:::box{frame=#fig x=62% y=20% style=stamp}`; they follow the figure when it shrinks) |
| `col=8..12 row=2..5` | grid cells instead of px (`row=2` without an end: height follows the content) |
| `reserve=left\|right\|top\|bottom` | shrink the overlapped slot on that side so text clears the box |
| `wrap=left\|right` | text flows around the box (`y` from the top of the slot; `gap`, `shape=alpha\|circle\|ellipse`, `target=<slot>`) |
| `z` | stacking; negative = behind the text |
| `fit` | `shrink` (text in a fixed `h`) / `contain` (default) `cover` `fill` (a single image with `w` and `h`) |
| `style` | a box style of the theme |
| `overlap=allow` | no `box-overlap` warning (stamps, labels) |

- Without `reserve` / `wrap` a box is drawn over the text; overlaps give `box-overlap`
- `![](fig.png){w=50%}` (no placement attribute) only sizes the image in the flow
- A box inside `:::step` appears at that step

### Steps: `:::steps`, `:::step`

```markdown
:::steps
- First (step 1)
- Second (step 2)
  - nested items come with their parent
:::/steps

:::step{at=1 until=3}
Appears with the first, gone at step 3
:::/step
```

- Step 0 = right after entering the slide. Not-yet-shown elements keep their space. For a captioned figure in a `:::step`, put the image in its own paragraph so it can shrink to fit the space left by the text
- `at=n` sets the step (default: the next); `until=n` hides again from step n; `style=dim` names a step style
- Other step sources: `steps` on `cols` / `grid` / `diagram` (cells or nodes one by one), `:::swap` layers, `{data-step=2}` on a paragraph, code highlights `{2-3|5}`
- Check with `slider steps deck.md` (`+` appears, `-` hidden again, `→` swap layer, `*` code highlight, `✎` notes part). Warnings: `step-empty` (nothing changes at a step), `note-step`; info `swap-follow` (a swap that changes only after the list: add `at=`)
- Export shows every step on one page by default; `--steps=all` gives one page per step

#### Synchronize a figure with its explanation

Set the same `at=` on the swap and the list. The swap starts with an overview at step 0. Step 1 replaces it with the first detail and reveals the first bullet. Step 2 shows the second detail and adds the second bullet.

```markdown
::slide{layout=two-col}

# How the signal changes

:::left
:::swap{at=1}
![Overview](images/overview.svg)

![Before filtering](images/before.svg)

![After filtering](images/after.svg)
:::/swap
:::/left

:::right
:::steps{at=1}
- The raw signal contains high-frequency noise.
- Filtering makes the underlying trend visible.
:::/steps
:::/right
```

Without an explicit `at=`, a container starts at the next available step in source order, across slots. Run `slider steps deck.md` or the MCP tool `list_steps` and check that steps 1 and 2 each list a swap and a bullet reveal. Use `slider export deck.md --png --steps=all` to inspect the overview and both transitions.

### Code block attributes

- ` ```ts {2,4-5} ` lights those lines (others dimmed); ` ```ts {2-3|5|all} ` moves the highlight one step per `|` (`at=3`: the step of the first change). `all` / `none`. Lines count from 1 within the block
- `lines=true` line numbers; `start=12` starts at 12 (and turns them on)

## 4. Layouts and slots (fixed by the engine)

| layout | slots (bold = default slot) | parameters |
|---|---|---|
| `title` | title, **subtitle**, meta | — |
| `section` | title, **subtitle** | `number` |
| `content` (default) | title, **body** | — |
| `two-col` | title, **left**, right | `ratio=1:1\|2:1\|1:2` |
| `compare` | title, left-head, **left**, right-head, right | `ratio` |
| `media` | title, media, caption, **body** | `side=left\|right\|full`, `ratio=left:right` (default `1:1`) |
| `statement` | **body** | `align` |
| `agenda` | title, **body** | — |
| `blank` | none | — |

- `media` in minimal: the media slot reaches the edges (`ratio=2:1` gives the left side two parts and the right one; `side=full`: the whole slide, title and body over it; add `style=on-photo`). A lone photo covers it (cropped); a page or screenshot: `![](page.png){fit=contain}`
- The first heading → `title` (unless the slide has `:::title`)
- `:::<slot>` … `:::/<slot>` at the top level → that slot (not in the layout: `unknown-slot`, default slot)
- Everything else → the default slot
- The `meta` slot of `title` shows `{{author}} {{date}}` when empty (minimal)

```markdown
::slide{layout=compare}

# A vs B

:::left-head
Option A
:::/left-head

- Fast
- Expensive

:::right-head
Option B
:::/right-head

:::right
- Slow
- Cheap
:::/right
```

## 5. Names from the theme

| Kind | Written as | minimal defines |
|---|---|---|
| paragraph styles | ` {.lead}` at the end of a paragraph | `title`, `subtitle`, `body`, `lead` (larger, accent), `caption` (small, gray), `statement`, `kpi` (a big accent number; a blank line, then a `{.caption}` label, in a `:::block` per number) |
| character styles | `:accent[text]` | `accent` (accent color, bold), `muted` (gray), `mark` (highlighter) |
| box styles | `style=callout` on `:::block` / `:::box` | `callout`, `card`, `card-accent` (the card to point at), `stamp`, `caption`; for images `![](face.jpg){style=avatar w=240}` (round, square-cropped) and `![](logo.svg){style=logo}` (same height for every logo, e.g. in a `:::grid{cols=4}`) |
| step styles | `:::steps{style=dim}`, `step-style: dim` | `dim`, `highlight`, `focus` |
| slide styles | `::slide{style=inverse}` | `inverse` (dark), `accent` (accent background), `on-photo` (dimmed photo, white text) |
| tokens | `tokens:` / `::slide{color-accent=…}` | `color-fg`, `color-bg`, `color-accent`, `color-muted`, `font-sans`, `font-mono`, `size-base`, `space-s/m/l` |

A theme with `extends: <base>` has every name of the base plus its own. For other themes, read `theme.yaml` (`paragraph-styles`, `char-styles`, `box-styles`, `step-styles`, `slide-styles`, `tokens`), or generate `slider styleguide <theme> -o styleguide.md`. Theme components live in the theme's `components/`.

## 6. Names from plugins (built-in, on by default)

**math**: `$x^2$`, `$$ … $$` (KaTeX; a paragraph of only `$$…$$` on one line is display math too). Macros in the frontmatter's `math.macros`.

**highlight**: ` ```ts ` etc. (Shiki; unknown languages uncolored). Long lines wrap (`code-wrap`): keep them to about 60 characters.

**diagram**: `:::diagram{type=…}` + a bullet list (first line = label, following lines = description; nothing but the list).

```markdown
:::diagram{type=process steps}
- Collect
  gather the logs
- Analyze
- Report
:::/diagram
```

| type | Attributes | Use |
|---|---|---|
| `process` | `dir=row\|column` | steps, flows (arrows) |
| `cards` | `cols` | parallel items |
| `matrix` | `cols`, `x="x axis →"`, `y="y axis →"` | 2×2 and the like; row-major from the top left |
| `cycle` | — | cycles (3 or more items) |
| `hierarchy` | — | trees (nested lists) |

Common: `steps`, `variant`, `#id`, `.class`.

**mermaid**: ` ```mermaid ` (flowcharts, sequence and state diagrams, …). Colors come from the theme: do not use `style` / `classDef`.

## 7. Names from the deck

### Variables (deck context)

Any frontmatter key (`{{title}}`, `{{author}}`; also `{{meta.<key>}}`), `{{slide.number}}` / `{{slide.label}}` (the page label; `A1` … in the appendix) / `{{slide.total}}` (main slides only) / `{{slide.id}}`, `{{section.title}}` / `{{section.number}}` / `{{section.tocTitle}}` / `{{section.chapter.title}}` (the level-1 section around it), and `outline.sections` (for components).

### Components

`components/<name>.md` (the deck's, then the theme's, then built-in):

```markdown
---
params:
  by: { required: true }
  role: { default: "" }
---
> {{children}}
>
> — {{by}}{{#if role}} ({{role}}){{/if}} {.caption}
```

- Calls: `:::quote{by="Alan Kay"}` … `:::/quote` (block; no label: `component-label`), `::name[label]{…}` (the label is `{{children}}`), `:name[label]{…}` (inline)
- Template syntax: `{{var}}`, `{{#each list}}…{{/each}}` (`this`, `@index`, `@number`, `@first`, `@last`), `{{#if x}}…{{else}}…{{/if}}`, `{{children}}`. No computation
- A declared param hides a frontmatter key of the same name even when unset (use `{{meta.title}}`)
- Built-in: `::agenda` (table of contents; `title` param, default "Contents": `::agenda{title=目次}`; `depth=1` for chapters only)

### Insert rules

The frontmatter's `insert:` adds slides `before:` / `after:` every slide matching `layout` / `id` (see the frontmatter example).

## 8. Porting from Marp

| Marp | slider |
|---|---|
| `<!-- _class: title -->` | `::slide{layout=title}` (slots `:::subtitle` / `:::meta`) |
| `<!-- header: Text -->` | `# Text` (the title slot; the theme draws the band) |
| `<!-- footer: … -->` switching chapters | `::slide{section="Chapter"}` on the slide where the chapter starts; the theme's master shows `{{section.title}}` |
| a hand-written table of contents | `::slide{layout=agenda section="Chapter"}` + `::agenda`; sections inside a chapter: `level=2` |
| `paginate: true` | the theme's master `page-number` |
| line breaks (Marp's `breaks: true`) | the same by default (`breaks: false` to join lines) |
| `![w:200](x.png)` / `![h:170](x.png)` | `![](x.png){w=200}` / `![](x.png){h=170}` (logical px of 1920×1080: Marp's 1280×720 sizes × 1.5) |
| `<style>` + `img[alt~=x] { position: absolute; … }` | `![](x.png){frame=slide anchor=top-right x=-30 y=105 w=645 reserve=right}`; a small figure the text flows around: `![](x.png){wrap=right w=300}` |
| an image centered on a slide of its own | `:::box{frame=slot:body anchor=center w=1500}` + the image + `:::/box` |
| `{.class}` (markdown-it-attrs) | ` {.class}` with a space before `{`; the class must be a paragraph style of the theme |
| `<table>` with inline styles | a GFM table (minimal: as wide as its slot or cell, header row shaded; align columns with `\|--:\|`). Narrower: put it in `:::block{w=900}` |
| fragmented lists (`*` bullets, `1)`) | `:::steps` + the list + `:::/steps` |
| code highlight ` ```ts {2,4-5} ` / Slidev ` ```ts {2-3\|5\|all} ` | the same (`at=` for Slidev's `{at:3}`, `lines=true start=5` for `{lines:true,startLine:5}`) |
| `<br>` for spacing | a blank line (a new paragraph) |
| a theme naming an OS font | `fonts: - { system: "Family" }` in theme.yaml |
| images in `../img/` | images must be inside the deck directory (a symlink to the folder works) |

## 9. Common warnings

| Code | Usual cause → fix |
|---|---|
| `directive-kind` | wrong number of colons (`::title`) → the form in the message |
| `directive-position` | a slot or `notes` inside another container → move it to the top level |
| `unknown-directive` / `unknown-char-style` | a name nothing defines → check components, plugins, the theme's `char-styles` |
| `directive-close-*` | a missing or misnamed `:::/name` |
| `block-attrs` | `{…}` without a space before it, two blocks, or two image shorthands on consecutive lines |
| `box-in-flow` | `:::box` without placement → `:::block` |
| `box-overlap` | a placed box over text → `reserve` / `wrap`, move it, or `overlap=allow` |
| `cols-count` | a column of several blocks without `:::block` |
| `overflow` | the slot does not fit even shrunk → cut text, split the slide, use `two-col` |
| `template-missing` | an undefined `{{name}}` |
| `step-empty` | an `at=` that skips a number |

Every code is listed in `docs/language.md` (Appendix A).
