# slider syntax reference (for deck authors)

The specification is `docs/design.md` in the slider repository. This file holds only what you need while writing.

## Frontmatter

```yaml
---
theme: minimal              # a built-in name, or themes/<name>/, or ./path/to/theme
title: Talk title           # referred to as {{title}}; other keys work the same way ({{author}} etc.)
author: Name
date: 2026-12-01
size: 16:9                  # 16:9 (1920×1080) / 4:3 (1440×1080)
breaks: false               # join the lines of a paragraph (CommonMark). Default: each line break is kept
plugins: [./plugins/x.mjs]  # extra plugins. The built-ins (math, highlight, diagram, mermaid) are on by default
tokens:                     # deck-wide token overrides (same names as the theme's tokens)
  color-accent: "#e11d48"
math:
  macros: { "\\R": "\\mathbb{R}" }
mermaid: false              # <plugin name>: false disables a plugin
insert:                     # insert rule: a table of contents before every section
  - before: { layout: section }
    slide: { layout: agenda }
    body: "::agenda"
---
```

## Slides

```markdown
---

::slide{layout=two-col ratio=2:1 #results toc="Results" bg=color-bg footer=false hidden}

# Title (the first heading goes to the title slot)

Body (goes to the default slot)

::notes[Short speaker notes]

:::notes
Longer notes. Markdown works here
:::/notes
```

| Attribute | Meaning |
|---|---|
| `layout` | see the table below. Default `content` |
| `#id` | the slide's id (`{{slide.id}}`, the section id) |
| `toc` | short name of the section in the table of contents |
| `section="Title"` | start a section at this slide whatever its layout (bare `section`: the slide's title). The following slides get it as `{{section.title}}`; use it when chapters switch at a table-of-contents or other non-divider slide |
| `level=2` | with `section` / `layout=section`: a section inside the previous chapter (`::agenda` shows it indented; `{{section.title}}` is the deepest current section) |
| `bg` | background: a token name (`color-accent`) or an image file |
| `footer=false` | hide the master elements (page number, footer). `title` / `section` have none by default |
| `hidden` | leave out of exports (visible, hatched, in dev) |
| other `name=value` | token overrides for this slide only (`color-accent="#e11d48"`) |
| layout parameters | `ratio` / `side` / `align` / `number` |

### Layouts and slots

| layout | slots (bold = default slot) | parameters |
|---|---|---|
| `title` | title, **subtitle**, meta | — |
| `section` | title, **subtitle** | `number` |
| `content` | title, **body** | — |
| `two-col` | title, **left**, right | `ratio=1:1\|2:1\|1:2` |
| `compare` | title, left-head, **left**, right-head, right | `ratio` |
| `media` | title, media, caption, **body** | `side=left\|right\|full` |
| `statement` | **body** | `align` |
| `agenda` | title, **body** | — |
| `blank` | none | — |

- The first heading → `title`. With an explicit `:::title`, nothing is assigned automatically
- `:::<slot name>` … `:::/<slot name>` puts content in that slot. An unknown slot name warns and goes to the default slot
- Close every container by name: `:::/name` closes the innermost open `name`, so blocks nest without counting colons (`:::step` … `:::box` … `:::/box` … `:::/step`). A bare `:::` also works (it closes the innermost block). Warnings: `directive-close-mismatch` (the close skips an inner block), `directive-close-stray`, `directive-unclosed`
- Unassigned content goes to the default slot
- The `meta` slot of the `title` layout gets `{{author}} {{date}}` when empty (minimal)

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

## Styles

- Paragraph styles: ` {.lead}` at the end of a paragraph, heading or list item, **after a space**. `{.x #id key=value}` also works. An unread `{…}` gives a `block-attrs` warning
  - Attributes of a list item's first paragraph go on the `<li>`: `- item {data-state=done}`
- Character styles: `:accent[emphasis]`

The built-in theme minimal:

| Kind | Names |
|---|---|
| paragraph styles | `title`, `subtitle`, `body`, `lead` (larger, accent color), `caption` (small, gray), `statement` |
| character styles | `accent` (accent color, bold), `muted` (gray), `mark` (highlighter) |
| tokens | `color-fg`, `color-bg`, `color-accent`, `color-muted`, `font-sans`, `font-mono`, `size-base`, `space-s/m/l` |

For other themes, look at `paragraph-styles` / `char-styles` / `tokens` in `theme.yaml`. `slider styleguide <theme> -o styleguide.md` creates a deck showing all of them.

## Steps

```markdown
:::steps
- First (step 1)
- Second (step 2)
  - nested items come with their parent
:::/steps

:::step
Any block (step 3)
:::/step

:::step{at=1}
Appears together with the first
:::/step
```

- Step 0 = right after entering the slide. Elements not yet reached keep their space (the layout does not move)
- `until=n` hides it again from step n on: `:::step{until=3}` (shown from the start until step 3), `:::step{at=1 until=3}`, `:::steps{until=5}` (all items go at 5). The space stays empty
- Dim past steps / mark the current one with a theme step style: `:::steps{style=dim}`, or for a slide / the whole deck `::slide{step-style=focus}` / frontmatter `step-style: dim` (`step-style=none` turns it off). `minimal`: `dim`, `highlight`, `focus`. Not visible in the default export (one page per slide); check with `--steps=all`
- Notes can follow the steps: in `:::notes`, start a paragraph or bullet with `[step]` (the next step) or `[step:3]`; the presenter view highlights the part for the current step
- Diagrams too: `:::diagram{type=process steps}` (nodes appear in order)
- Cells of `:::cols{steps}` / `:::grid{steps}` one by one; replacing in place is `:::swap` (see Flow containers)
- Code lines too: ` ```ts {2-3|5|all} ` (see Math and code)
- Export shows every step on one page by default; `--steps=all` gives one page per step
- `slider steps deck.md` lists each slide's steps as text (`+` appears, `-` hidden again, `→` swap layer, `*` code highlight, `✎` notes part, with source lines). Warnings: `step-empty` (nothing changes at a step), `note-step` (a notes marker past the last step); info `swap-follow` (a swap that changes only after the list: add `at=`)

## Diagrams (plugin-diagram)

```markdown
:::diagram{type=process}
- Collect
  gather the logs (lines after the first are the description)
- Analyze
- Report
:::/diagram
```

| type | Attributes | Use |
|---|---|---|
| `process` | `dir=row\|column` | steps, flows (joined by arrows) |
| `cards` | `cols` | parallel items |
| `matrix` | `cols`, `x="x axis →"`, `y="y axis →"` | 2×2 and the like; row-major from the top left |
| `cycle` | — | cycles (3 or more items) |
| `hierarchy` | — | trees (nested lists) |

Common: `steps`, `variant` (for themes), `id`, `class`. The content must be a bullet list only (other blocks are ignored with a warning).

## Mermaid

````markdown
```mermaid
flowchart LR
  a[Input] --> b[Process] --> c[Output]
```
````

Flowcharts, sequence diagrams, state diagrams and so on. Colors come from the theme, so do not color with `style` / `classDef`.

## Math and code

- `$x^2$`, `$$ ... $$` (KaTeX). Macros go in the frontmatter's `math.macros`
- ` ```ts ` etc. are highlighted with Shiki. Unknown languages are uncolored. Long lines wrap (`code-wrap` warning), so keep them to about 60 characters
- One attribute block after the language: ` ```ts {2,4-5} ` highlights lines (the others are dimmed); ` ```ts {2-3|5|all} ` moves the highlight one step per `|` on the slide's step timeline (`at=3` sets the step of the first change). `all` / `none` light every / no line. Line numbers count from 1 within the block
- ` ```ts {lines=true} ` shows line numbers; `start=12` starts them at 12 (and turns them on). Combine: ` ```ts {2|4 at=2 lines=true} `

## Images and links

- `![alt text](images/fig.svg)`. Paths are relative to the file. Avoid remote images (doctor warns)
- Reference links `[text][id]` + `[id]: https://...` apply to the whole deck

## Placing figures (box)

```markdown
![Pipeline](images/pipeline.svg){x=1120 y=360 w=640}
```

This is shorthand for an image alone in a box: the image must be a paragraph of its own (a blank line between two shorthands) with all its attributes in one `{…}` (otherwise the `{…}` stays as text; doctor: `block-attrs`). Use the full form for anything else (text, several elements, a caption):

```markdown
:::box{x=1120 y=360 w=640}
![Pipeline](images/pipeline.svg)

Source: … {.caption}
:::/box
```

- A box with a placement attribute (`x y anchor frame col row reserve wrap`) leaves the flow and is drawn at that position. A box holding only an image: the image fills the box width (with `h` too: `fit=contain` (default) / `cover` / `fill`)
- `x y w h`: logical px (the slide is 1920×1080 for 16:9, 1440×1080 for 4:3) or `%` of the frame. Without `h` the height follows the content
- `anchor=top-left` (default) / `top` / `top-right` / `left` / `center` / `right` / `bottom-left` / `bottom` / `bottom-right`: `x y` are offsets from that point (`anchor=bottom-right x=-40 y=-40` = 40px in from the corner; `bottom-center` etc. also work)
- `frame=content` (default; inside the margins) / `slide` (whole slide, for bleeds) / `slot:<name>` (the full `:::box{…}` form only: in the image shorthand `:name` is read as a directive)
- Grid cells instead of px: `col=8..12 row=2..5` (12×6 grid by default; `row=2` without an end = height follows the content)
- `z=-1` puts the box behind the text; otherwise later boxes are on top
- Text next to a figure: `reserve=right` (shrinks the overlapped slot on that side so text clears the box) or `wrap=right y=40 w=600` (text wraps around it; `gap=s|m|l`, `shape=alpha|circle|ellipse`, `target=<slot>`). Without either, a box over text gives a `box-overlap` warning; `overlap=allow` silences it (stamps, labels)
- Text in a fixed-size box: `h=300 fit=shrink`
- `![](fig.png){w=50%}` (no placement attribute) only sizes the image in the flow
- Inside `:::step` (`:::step` … `:::box{…}` … `:::/box` … `:::/step`) the box appears at that step
- A framed block in the flow is `:::block{style=callout}` (`w` / `h` / `style` / `fit` only; placement attributes warn). `minimal` has `callout`, `card`, `stamp`, `caption`. A `:::box` without placement attributes gives the warning `box-in-flow` (it is rendered as a block; write `:::block`)

## Flow containers (inside a slot)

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
- ![](arch-3.svg)
:::/swap
```

- **Cells**: the items of a single list, otherwise each block. A cell of several blocks (heading + text, two paragraphs) must be a `:::block` (`style=` frames it; cells in a row get equal heights)
- **Images side by side: as a list** (`- ![](a.svg)`, `- ![](a.svg){w=240}`). Images on consecutive lines are one paragraph = one cell (`flow-images` warning)
- `cols`: `ratio=2:1` / `1:2:1` (fractions of the width; default equal). A different number of cells than parts gives `cols-count` — usually a column missing its `:::block`
- `grid`: `cols=n` (default: one row up to 4 cells, then even rows); wraps into rows
- `swap`: the layers sit in one place and **one shows at a time**: the first from the start, each next one at the next step (it replaces the previous one). `:::swap{at=2}` = the second layer at step 2, to follow a `:::steps` list (`at=2`: the figure changes with the second item). A layer written as `:::step{at=n}` comes at n. The default export shows only the last layer; check with `--steps=all`
- Common: `gap=s|m|l` or px (default `m`), `valign=top|center|bottom`, `align=left|center|right` (text and inline images), `steps` (cols / grid: cells one by one)
- Layout or flow container: the whole slide in two columns → `two-col` / `compare` (per-column fit, aligned heads). Part of a slot, three columns, cards, logos → flow containers. Cards with a designed look (label + text, palette) → `:::diagram{type=cards}`
- Placed boxes inside a flow container are still placed on the slide (not in the cell)

## Variables

`{{title}}`, `{{author}}` (any frontmatter key), `{{slide.number}}` / `{{slide.total}}`, `{{section.title}}` / `{{section.number}}`. Undefined → empty string + warning.

- Replaced in text only: not in attribute values (`::slide{bg="{{x}}"}`), link / image URLs or code (`template-attr` warns, except in code)
- In the deck text only `{{var}}` works; `{{#each}}` / `{{#if}}` are for component templates (`template-block` warns)

## Includes and components

```markdown
::include{src=sections/02-method.md}
```

- Included files may contain `---` (they become several slides). They cannot have frontmatter
- `src` is the only attribute: include has no parameters (`include-attr` warns). For a reusable part with parameters, write a component (below)

Components are `components/<name>.md` (looked up in the deck, then the theme, then the built-ins):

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

Calls: `:::quote{by="Alan Kay"}` … `:::/quote` (block), `::name[label]{...}` (the label is `{{children}}`), `:name[label]{...}` (inline). A container call takes no label (`:::name[x]` warns `component-label`).

- A declared param hides a frontmatter key of the same name even when unset (use `{{meta.title}}` for the deck's)
The template syntax is only `{{var}}`, `{{#each list}}…{{/each}}` (`this` / `@index` / `@number` / `@first` / `@last`), `{{#if x}}…{{else}}…{{/if}}` and `{{children}}` (no computation).

Built-in component: `::agenda` (table of contents; `title` param, default "Contents"; e.g. `::agenda{title=目次}` for another language).

## Porting from Marp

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
| `<table>` with inline styles | a GFM table; size it with a box style (`:::box{style=compact}`) |
| fragmented lists (`*` bullets, `1)`) | `:::steps` + the list + `:::/steps` |
| code highlight ` ```ts {2,4-5} ` / Slidev ` ```ts {2-3\|5\|all} ` | the same (`at=` for Slidev's `{at:3}`, `lines=true start=5` for `{lines:true,startLine:5}`) |
| `<br>` for spacing | a blank line (a new paragraph) |
| a theme naming an OS font | `fonts: - { system: "Family" }` in theme.yaml |
| images in `../img/` | images must be inside the deck directory (a symlink to the folder works) |

## Reserved names (not usable for components or plugins)

`slide`, `notes`, `include`, `box`, `block`, `cols`, `grid`, `swap`, `steps`, `step`, and the slot names.

Each is written as one kind: `::slide` / `::include` (leaf), `::notes` / `:::notes`, and `:::name` for the rest (slots too: `:::title`, not `::title`). Another kind gives `directive-kind`.
