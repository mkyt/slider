---
theme: minimal
title: slider demo
author: slider
date: 2026-11-28
size: 16:9
math:
  macros: { "\\R": "\\mathbb{R}" }
# Insert a table of contents before every section (the built-in agenda component)
insert:
  - before: { layout: section }
    slide: { layout: agenda }
    body: "::agenda"
---

::slide{layout=title}

# {{title}}

## Write in Markdown, render in Chromium, export to PDF and PNG

---

::slide{layout=section toc="Writing"}

# Text, math and shrinking

---

# Without a layout, a slide is content

Body text is drawn with the theme's `body` style. :accent[Character styles] and :mark[highlights] are referred to by name.

A paragraph style goes at the end of the paragraph. {.lead}

- Structure in the deck, looks in the theme
- Missing pieces do not break anything (warning and fallback)
- One rendering path

::notes[Speaker notes go here. They are not drawn on the slide.]

---

# Math (KaTeX)

Inline math $e^{i\pi} + 1 = 0$ and display math:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi},
\qquad
f : \R^n \to \R,\quad \nabla f(x) = \left(\frac{\partial f}{\partial x_1}, \dots, \frac{\partial f}{\partial x_n}\right)
$$

Bayes' theorem $P(A \mid B) = \dfrac{P(B \mid A)\,P(A)}{P(B)}$ works inside body text too.

---

# Overflowing text is shrunk automatically (fit)

Typesetting stays within what browsers do. Headings use `text-wrap: balance` for even line lengths, and CJK text such as 日本語の組版 uses the bundled Noto Sans JP with `word-break: auto-phrase`.

- The first item. When the body does not fit its slot, the renderer binary-searches a scale variable
- The second item. Scales are quantized to steps of 0.05, which avoids flicker from measurement noise
- The third item. If the text still overflows at the lower bound (`min-scale`), a warning is shown
- The fourth item. Slots with `fit-group` get the same scale across the deck
  - Nested items shrink along with the rest
  - Spacing given in em shrinks too
- The fifth item. Every slide is measured while laid out under `visibility: hidden`
- The sixth item. The fit results are written to `fit-report.json`

The last paragraph. If everything up to here fits on one slide, fit is working. {.lead}

---

::slide{layout=section toc="Layouts and plugins"}

# Layouts and plugins

---

::slide{layout=two-col ratio=1:1}

# Images and two columns

:::left
The left column is the default slot. `:::right` fills the right column.

- Image paths are relative to the deck
- Fit waits for `img.decode()`
- PDFs embed images as vectors
:::/left

:::right
![Pipeline](assets/pipeline.svg)
:::/right

---

# Placing figures (box)

Text flows; figures are placed. `![](fig.svg){x y w}` puts a figure anywhere in logical px, and `reserve=right` keeps the text clear of it.

- Coordinates are logical px (1920×1080) or `%`
- `anchor` / `frame` / grid cells `col` `row`
- Overlaps with text are warned

![Pipeline](assets/pipeline.svg){x=1080 y=120 w=640 reserve=right}

:::box{anchor=bottom-right x=0 y=0 style=stamp overlap=allow}
SAMPLE
:::/box

---

::slide{layout=two-col ratio=2:1 color-accent="#e11d48"}

# Per-slide token overrides

:::left
This slide alone overrides `color-accent`, so the :accent[accent color] changes.

The ratio is `ratio=2:1`: the 12-column grid splits into 8 and 4 columns.
:::/left

:::right
$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}
$$
:::/right

---

# Code highlighting (Shiki)

Shiki's css-variables theme takes its colors from the theme's tokens. `{3|5-9|all lines=true}` highlights lines step by step, with line numbers.

```ts {3|5-9|all lines=true}
import { definePlugin } from "@slider/core";

export default definePlugin({
  name: "shout",
  directives: { shout: { kind: "container" } },
  transform: {
    // turn the directive this plugin owns into hast
    directive: async (node, ctx) => h("div.shout", await ctx.toHast(node.children)),
  },
});
```

---

# Steps

:::steps{style=focus}
- List items inside `:::steps` appear one at a time
- → / Space for the next step, ← to go back
- `style=focus` (a theme step style) dims past steps and marks the current one
:::/steps

:::step{until=3}
Steps not yet reached keep their space (fit does not change). This line goes at step 3 (`until=3`) {.caption}
:::/step

:::step
`:::step{at=n}` shows any block at step n. Press `p` for the presenter view. {.lead}
:::/step

:::notes
Speaker notes, shown in the presenter view (`p`).

[step] `[step]` starts the part for the next step: the presenter view highlights it

- [step] The current step and the next position are previewed
- [step] Click the timer to pause it; `r` resets it
:::/notes

---

# Columns and cards inside a slot

Flow containers divide the inside of a slot. They stay in the flow, so fit shrinks them with the text.

:::cols{ratio=2:1 gap=l valign=center}
:::block
- `:::cols{ratio=2:1}`: columns
- `:::grid{cols=3}`: cards
- A cell of several blocks is a `:::block`
:::/block
![Pipeline](assets/pipeline.svg)
:::/cols

:::grid{cols=3 steps}
:::block{style=card}
**`steps`** reveals the cells one by one
:::/block
:::block{style=card}
**Cards** are blocks with a box style
:::/block
:::block{style=card}
**Rows** keep equal heights
:::/block
:::/grid

---

::slide{layout=two-col ratio=1:1 step-style=focus}

# Swapping in place

:::steps
- A single server
- Add a load balancer
- Add a cache
:::/steps

`:::swap{at=2}` shows one layer at a time and changes the figure with the list. {.caption}

:::right
:::swap{at=2 align=center}
- ![Single server](assets/arch-1.svg)
- ![Load balancer](assets/arch-2.svg)
- ![Cache](assets/arch-3.svg)
:::/swap
:::/right

---

# Diagrams

:::diagram{type=process steps}
- Write
  Markdown + directives
- Render
  drawn and fit in Chromium
- Export
  HTML / PDF / PNG / PPTX
:::/diagram

The first line of each bullet is the label, the following lines the body. With `steps` the nodes appear in order, and arrows appear with them. {.caption}

---

::slide{layout=two-col ratio=1:1}

# Cards and matrices

:::diagram{type=cards cols=2}
- Structure
  decided by the deck
- Looks
  decided by the theme
- Warnings
  missing pieces do not break
- Extensions
  through plugins
:::/diagram

:::right
:::diagram{type=matrix x="Impact →" y="Effort →"}
- Later
- Plan it
- On the side
- Now
:::/diagram
:::/right
---

::slide{layout=two-col ratio=1:1}

# Cycles and hierarchies

:::diagram{type=cycle steps}
- Plan
- Do
- Check
- Act
:::/diagram

:::right
:::diagram{type=hierarchy}
- slider
  - core
    - compile
    - theme
  - renderer
  - plugins
    - math
    - diagram
:::/diagram
:::/right
---

::slide{layout=two-col ratio=1:1}

# Mermaid

```mermaid
flowchart TD
  md[Markdown] --> core --> html[HTML + CSS] --> renderer
  renderer --> pdf[PDF] & png[PNG] & pptx[PPTX]
```

:::right
```mermaid
sequenceDiagram
  Editor->>Dev server: save
  Dev server-->>Preview: build event
  Preview->>Preview: swap with double buffering
```
:::/right

---

::include{src=sections/reuse.md}
