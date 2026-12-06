# slider design

A text-based slide tool. Write in Markdown, render in the browser, export to HTML / PDF / PNG / PPTX.

- Status: M8 (Mermaid, PPTX, `--bake-fit`, `doctor`, style guide) and `slider init` implemented
- The deck language (syntax, names, diagnostics) is specified in [language.md](language.md); this document covers the architecture and the reasons behind decisions
- Related documents: [README](../README.md), [HACKING](../HACKING.md), [writing themes](themes.md), [writing plugins](plugins.md), [distribution](distribution.md), [releasing](releasing.md)

---

## 1. Goals and non-goals

### Goals

- Written as plain text (Markdown + YAML frontmatter + remark-directive)
- Math in TeX notation (KaTeX)
- Layout and placement nearly as flexible as PowerPoint
- Consistency through themes, paragraph styles and character styles
- Automatic text shrinking (shrink on overflow)
- Step-by-step reveal (pages + steps)
- Export: HTML / PDF / PNG / PPTX (PPTX may be pasted images)
- Both a browser-based GUI (editor + live preview + presenter view) and a CLI

### Non-goals

- Custom typesetting beyond what browsers do
- Fancy animations and transitions
- Editable native PPTX
- Cross-referenced equation numbers and citations (a plugin, if ever needed)

### Design principles

1. **Structure belongs to the deck, looks belong to the theme, and missing pieces do not break anything (warning + fallback)**
2. **A small core; features are plugins** (math, highlighting, diagrams and the table of contents are dogfooded)
3. **One rendering path**: preview, presentation and export run the same renderer through the same serving code
4. **General mechanisms over ad-hoc special cases**: deck context + logic-less templates + insert rules
   - **When to add syntax**: if a combination of existing rules says it about as briefly, prefer consistency — document that form (and warn on the likely mistake) instead of adding a rule. Add a special rule only for a common case that every existing form makes verbose. Example of each: images side by side in a flow container are written as a list (`- ![](a.svg)`), not by splitting a paragraph of images (§2.4); the image shorthand `![](fig.png){x=… y=…}` exists because wrapping each figure in `:::box` is much longer
   - A rule can be added later (only something that warned changes), but removing one breaks decks: when unsure, leave it out

---

## 2. The deck language: decisions

The deck language is specified in [language.md](language.md): the syntax, name resolution, the vocabulary of each layer and the diagnostics. This section keeps the **reasons** for its rules and the alternatives that were rejected, under the topics the code comments refer to (`design §2.6`). When a rule changes, change language.md and record the reason here.

### 2.1 Deck (language §2.2, §5.1)

- **Line breaks are kept** (`breaks: true` by default)
  - Why: slide text is written line by line, and in Japanese a joined soft break shows as a space (「。 いつも」; Chromium does not drop segment breaks between CJK characters). Seen when porting a Marp deck: 50 lines needed a trailing `\`
  - Attribute blocks on the line after a paragraph (`text` ⏎ `{.lead}`) still work (attributes are read before the conversion). Diagram list items keep "first line = label" (the diagram plugin splits at a soft or hard break)
  - Rejected: keeping CommonMark as the default (every converted deck needs `\` on most lines, and wrapping prose by hand in a slide is rare); removing only soft breaks between CJK characters (still joins lines the author broke on purpose)
- Only `---` in the source separates slides (not `***`), so a thematic break can still be drawn
- **Footnotes at the slide's bottom** (`[^id]`, GFM syntax)
  - Why: citations ([1] at the bottom of the slide) are on most academic slides; decks placed a `:::box{anchor=bottom-left w=100% style=caption}` on each slide and numbered by hand. GFM already has the syntax; it rendered the notes inside the slot with back links, as on a web page
  - The notes become a placed box with `reserve=bottom` (built by the compiler, so the editor does not drag it): its height is measured, the slots above shrink to clear it, and fit works as for any reserving box. Rendering reuses the box machinery instead of adding a "footer slot" to every layout
  - Numbers are deck-wide in the order of first reference, so a paper cited on slides 3 and 9 keeps one number, as in a paper's reference list. Rejected: numbering per slide (1, 2 on every slide; the same paper gets different numbers), and `[@key]` + a bibliography file (a plugin's job when needed)
  - Notes referenced from speaker notes are not listed on the slide (the audience does not see the reference)
- **Subscript `~x~` and superscript `^x^`** (Pandoc's syntax; core's micromark extension `subsup.ts`)
  - Why: science decks need them on nearly every slide (H₂O, 10⁻³ S/cm, author affiliations¹²). Unicode super/subscript characters are missing from most fonts (`font-glyph-missing`, drawn in another font), `$10^{-3}$` sets the text in the math font, and `<sub>` HTML is long. It meets the bar for new syntax (principle 4): frequent, and every existing form is clearly longer
  - GFM's single-tilde strikethrough is turned off (`singleTilde: false`): `~x~` silently became strikethrough when decks were written with subscripts (seen in 4 decks of real slides). `~~x~~` still strikes through; decks that relied on `~x~` for strikethrough change (rare: GFM's own spec writes two)
  - The content is plain text without spaces, as in Pandoc, so `~10 min` and `x^2` stay text. Markup inside (`~*x*~`) is not read (rare; write HTML)
  - Rejected: `:sub[…]` / `:sup[…]` char styles (longer, and unfamiliar to Pandoc / Quarto writers); only turning off single-tilde strikethrough (`H~2~O` would show the tildes)

### 2.2 Slides and directive kinds (language §4.1, §5.2)

- **Directive kinds are checked**: a name written as another kind is not that directive, and `directive-kind` names the right form
  - Why: these were `unknown-directive` / `unknown-char-style` warnings, which hide the cause (the name is known; the colons are wrong). Seen while writing up the syntax: `::title[x]` reads naturally and silently stayed out of the title slot
  - Rejected: accepting the other kinds as aliases (`::title[x]` as a title) — two spellings per name, and the kind already says what the content can be (a label vs blocks)
- **Positions are checked**: a slot or `notes` container inside another container gives `directive-position`
  - Why: it used to give `directive-kind` with a message telling the author to write the container they had written; the mistake is where it is, not how it is spelled
  - Rejected: reading slots at any depth (a slot inside a `:::block` or a column has no meaning: the slot is the whole region)
- **Appendix** (`::slide{appendix}`): backup slides after the end were counted in the page numbers ("13 / 12" after the closing slide, or a total that announced the backup slides). From the first `appendix` slide on, `{{slide.label}}` is `A1`, `A2` … and `{{slide.total}}` counts the main slides only; `{{slide.number}}` keeps counting, so the go-to box, `--range` and `#n` URLs (which use presented positions) are unchanged. The page-number default became `{{slide.label}}`, so themes get it without changes; a theme that writes `{{slide.number}}` keeps plain numbers. Rejected: a section property (`section="Appendix" appendix` is the same slide anyway, and an appendix need not start a section), per-section numbering schemes (no demand)
- The editor colors directive names by the row they resolve to (structure / engine / slot / component / plugin / char style / unknown), so the resolution is visible while writing
  - Rejected: `doctor --explain` (the question comes up while writing); a separate syntax per row (more syntax, and published decks would break)
- **HTML comments before `::slide` do not count**: `::slide` is the first block other than comments
  - Why: a comment heading each slide (`<!-- the cover -->` above `::slide{layout=title}`) is a natural way to annotate a deck; it silently turned the slide back into `content`, with every slot an `unknown-slot`. Seen writing four usecase decks (a talk, a journal club, a product pitch, a keynote): every one did it
- Unknown `::slide` attributes warn (`unknown-slide-attr`); an attribute that names a token is a token override, so per-slide looks need no new syntax

### 2.3 Slot assignment (language §6.2)

- The first heading is the title, so an ordinary Markdown document is already a deck; `:::title` exists for titles that are not the first heading
- A slot the layout lacks moves its content to the default slot with a warning instead of dropping it (design principle 1)

### 2.4 Placement and coordinates (language §5.4, §5.5, §10.2, §10.3)

Principle: **text flows, figures are placed**. Flow (slots, flow containers, `:::block`) for body text; placement (`:::box`) for figures, annotations and stamps; grid placement (`col` / `row`) when a box should line up with the grid.

#### Logical coordinates

- The logical size is **decided by the deck**, never by the theme, so px coordinates mean the same thing under any theme. Logical px are resolution independent (screen, PDF and PNG all scale from the logical size); a display with another aspect ratio gets letterboxing, not reflow
- The aspect ratio is fixed per deck. A planned `slider convert --size 4:3` converts coordinates in bulk (x × 1440/1920; `anchor`, `%` and grid positions stay) and warns about overflow. Elements meant to be reused across aspect ratios should use `anchor`, `%` or the grid, which need no conversion
- The standard grid is decided by the deck too (`grid:`); the theme decides only margins and gap

#### Flow containers

- Cells: one rule for all three containers (a single list → items, otherwise blocks; a cell of several blocks is a `:::block`)
  - Rejected: splitting a paragraph of images into cells automatically (a special rule where the list form is about as short, design principle 4); a dedicated cell name (`:::col`, `:::cell`) — `:::block` already is the in-flow container, and one wrapper for every container is easier than `col` for `cols` and something else for the rest
- Widths are not aligned to the standard grid: that is only possible when the container spans the slot, and a slide that should line up with the grid uses `two-col` / `compare`
- `cols-count` is a warning, not an error: errors are for input that cannot be interpreted (design principle 1), and a slightly broken slide is more useful than no export
- Layouts vs flow containers: a layout is the arrangement of the whole slide, repeated across the deck — `two-col` / `compare` keep fit per column, `fit-group` across slides, aligned head slots and columns on the standard grid. Flow containers arrange part of a slot (an introduction, then two columns, then a conclusion), or what no layout has (three columns, cards, logos)
- Rejected: a flex `stack{dir=row|column}` (`cols` and `grid` cover the arrangements; the name went to overlapping, then to `swap`)

#### Placing (box)

- **`:::block` is the container in the flow; `:::box` leaves it** — the CSS distinction between in-flow and out-of-flow
  - Why: with flow containers the in-flow container is written in decks every day (a column, a card), and a `box` there reads as a framed rectangle. Rejected: `div` (an HTML word; every container is a div); renaming `box` to `block` for both roles (placed figures would read `:::block{x=…}`, and the rename would reach theme keys, warning codes and published decks). This reverses an earlier choice of one name for both (a component could switch by passing `x` / `y` through): no component does, and a placed and an in-flow callout are different components anyway
  - A `box` without placement is a warning (`box-in-flow`) rendered as a block. Why: with `:::block` in place, the in-flow `:::box` was the one remaining case where the same directive had two meanings, kept only for decks and components written before `block` (an info). A warning keeps those decks rendering (design principle 1) while the name says one thing. Rejected: dropping the content or rendering it as an unknown directive (a broken slide for a fixable spelling); keeping it as an info (`doctor` would keep calling such decks clean)
- **Image shorthand**: most placed boxes hold one image, so `![](f.png){x=… w=…}` is the common form. Rejected: a dedicated directive (`::figure{src=…}`) — the image syntax is already what people write, and the trailing-attribute syntax already exists (and is what a future `pdf-figure` uses: `{page=4 clip=…}`)
- **`anchor` aliases**: spelled-out centers (`bottom-center`, `center-left`) and either order are accepted, an unknown value warns. Rejected: only the nine names — `bottom-center` silently became `bottom-left` (`center` was dropped) and was hard to trace
- `reserve`: several boxes reserving the same side take the furthest reach, not the sum — the boxes overlap the same strip of text

#### Figures in the flow (language §5.9)

- **A figure takes the height left in the slot; the text keeps its size.** Before, an image was sized by its width only, and fit shrank the image and the text by the same factor, so a large figure took the caption and body down to 0.5 (in two rounds of reproduced decks the most common failure: 10 of 114 slides overflowed even at 0.5, every one because of an image). Authors expect the PowerPoint placeholder behavior: the figure fits the space, the text stays
- The default sizing uses CSS and needs no opt-in. A paragraph of one image gets `data-figure` (core); the slot content and the in-flow wrappers on the way to a figure (step, box, block, cell, flow) can shrink (`min-height: 0`), the other blocks are `flex: none`, and the image shrinks inside its paragraph with `object-fit: contain`. Selectors are in `:where()` so themes override them easily
- Floor: `min(var(--figure-min-height), <own height>)`. Without a floor, text that does not fit takes the figure down to nothing instead of shrinking. CSS cannot say "the smaller of 4em and my content height" (`max-content` is not allowed in `min()`), so the renderer measures each figure's unshrunk height once before fit (`--figure-natural`). `4em` follows the fit scale, so after the floor is reached text and figure shrink together
- Fit: the slot content no longer grows past the slot (it shrinks), so overflow is also checked as content taller than its box on the path to a figure (`figureOverflows`). A `:::step` around text and a figure participates in both sizing and overflow checks. The step reserves its space in every state, so the slot uses one layout and scale (§2.6).
- Limits: list items and tables are not on the path (making `li` a flex container drops its marker); slots with a `wrap` box keep the old behavior (floats do not work in a flex container)
- **Opt-in enlargement (`upscale`)**: small figures from existing presentations can need several attempts with `w=` to get a readable size within both limits. A standalone image directly in a slot can take the height left by the other blocks. CSS starts the image at the available width and lets it shrink in height. `object-fit: contain` preserves its aspect ratio, and the usual alignment applies. Measuring its natural height with enlargement disabled preserves the existing fit floor.
  - Rejected: enlarging every image by default (moves existing decks and can turn icons into large figures); `fit=upscale` (enlargement and the choice between contain and cover are independent). Bleeding media already has its own image sizing.
- **Where figures sit across** (`align`, token `figure-align`): decks converted from PowerPoint center nearly every figure, and slider had no way but extra CSS for every image. `align` is the word flow containers already use; on a figure paragraph it is an HTML attribute (A1), on an in-flow box or block a box attribute. The deck- and slide-wide default is an engine token, so a theme, the frontmatter and `::slide{figure-align=center}` set it by the usual cascade; the CSS reads it with container style queries (`@container style(--figure-align: center)`; the renderer assumes Chromium). minimal keeps `left`: a theme default would move the figures of existing decks
  - Rejected: `{.center}` (a paragraph style name the theme would have to define, and it would not reach a box with `w`); centering by default (changes every existing deck; one token in the frontmatter does it)
- **Captions from the alt text**: a lone image with alt text becomes `figure` + `figcaption` (Pandoc's and Quarto's implicit figures, so decks written for them work as is). Before, captions were a separate `{.caption}` paragraph with hand-written numbers, and a figure and its caption in a flow cell needed a `:::block` around them. The alt keeps its inline markup (an extension of from-markdown's label handler keeps the label's children, `remarkAltChildren`), since captions in science decks carry subscripts and italic species names. Numbering is a CSS counter that themes opt into: authors who number by hand ("Fig. 2A") are not overridden
  - Trade-off: an alt text written for accessibility now shows. In the repository's decks only the demo had alt texts, short labels that read fine as captions
  - Rejected: the image title (`![](f.png "caption")`; unfamiliar, and quotes inside need escaping); a `{caption="…"}` attribute (no markup inside an attribute value); `{{figure.number}}` (a template variable would have to know figure order before rendering, and steps / hidden slides make the CSS counter the simpler truth)
- Rejected: `{fill}` / `{h=rest}` on each image (the common case would need an attribute; the opposite, keeping the natural size, is rare and already has `h=` or a placed box); shrinking images in JS to the measured space (a second layout pass in the renderer, and the result would differ from what CSS gives in the editor before ready)
- `wrap` is left or right only: wrapping on both sides of a centered figure is impossible (Chromium does not implement CSS Exclusions); use three `cols`
- `target` for `wrap` is decided at compile time, before anything is measured, so it cannot follow the box's position
- Unknown attributes pass through as `data-*` and invalid values fall back: rendering never stops on a box
- **Crop** (`crop=t,r,b,l`, %): journal clubs show one panel of a paper's figure on almost every slide, and making a cut image per panel was the only way. Implemented with CSS `object-view-box: inset(…)`, which changes the image's intrinsic size to the cut area, so figure sizing, `w`, captions and `fit` need nothing new. The attribute moves from the paragraph to the image when the attributes are read, so it works whether the image stays a figure or becomes a box, and alone it does not make a box. CSS order (top first, 1 to 4 values) rather than the planned `l,t,r,b`: it is the order writers know from `margin` and `inset`. Rejected: a wrapper with `overflow: hidden` and an aspect ratio (needs the image's size at compile time), pixel values (depend on the file's resolution). Chromium only, which is the renderer; other browsers show the whole image. Stepping through panels needs nothing new: a `:::swap` of the same image with different crops

### 2.5 Styles (language §2.4, §5.8, §7.1)

- No raw values (colors, sizes) in the text; the deck refers to names. Raw HTML / `<style>` stays as an escape hatch
- **`block-attrs`** explains a trailing `{…}` that was not read
  - Why: the braces otherwise stay in the text with no other sign (or, for an image, the figure silently stays in the flow and only an `overflow` warning shows). Seen when porting a Marp deck, whose markdown-it-attrs reads `）{.small}`
  - Rejected: reading `{` without a space before it (braces in ordinary text such as `f(x){…}` would turn into attributes); parsing the attribute block before remark-directive (a second tokenizer for one case; the container form already covers it)
- **A class on a character style** (`:accent[x]{.mark}`) is resolved as on a paragraph: a character style of the theme (`.cs-mark`), otherwise a plain class with an info `unknown-char-style`
  - Why: `:accent[3.2×]{.kpi}` silently did nothing, while the same class on a paragraph gave a note. Rejected: a warning (a plain class is a way to reach the theme's extra CSS, as for paragraphs)
- **One attribute block per paragraph**, at its end; a second block or consecutive image shorthands warn
  - Why: seen when porting a Marp deck: both mistakes printed the attributes on the slide with no warning (the consecutive images showed only as an `overflow`), and `doctor` reported no problems. Marp's markdown-it-attrs attaches each block to the element before it, so both forms look natural to Marp users
  - Rejected: reading several blocks per paragraph or attaching each block to the preceding image (a second attribute model next to the block one, design principle 4); splitting a paragraph of shorthand images into boxes automatically (a special rule where a blank line says the same)

### 2.6 Steps (language §5.6, §10.1)

- **Hidden states keep their space** (`visibility: hidden`), so fit does not change with the step. Themes must not set `visibility: visible` (it would show through hidden slides)
- **Summary rendering** (a slide seen as a whole is shown at its last step without past / current) so a step style does not dim the overview, other slides or the default export
- **Step styles** (`past` / `current` looks named by the theme)
  - Why: Marp, Slidev and reveal.js all dim past items or emphasize the current one; reveal.js does it with 17 fragment classes written in the deck. Keeping the names in the theme follows "looks live in the theme" and works like box styles (`.bs-`), and `past` / `current` cover what the effects are used for
  - Rejected: reveal's per-element effect classes in the syntax (looks in the deck); plain classes on `:::steps` (`:::steps{.dim}`: the container is unwrapped, and an unknown name would pass silently); a `data-step-state` attribute instead of classes (`.step-future` already existed and themes match classes like the paragraph styles); dimming in `--steps=final` export (every slide would end dimmed)
- **`until`**: Slidev's `v-click.hide`, reveal's fade-out. It counts toward the slide's steps but does not move the next number, so adding an `until` does not renumber what follows
- **`:::swap`**
  - Why: swapping figures, formulas or code in place while the text around stays is common (reveal.js / Quarto `r-stack`, Slidev `v-switch`, Beamer `overprint`, Typst `alternatives`). With `:::step{at until}` every layer needs two hand-kept numbers. Typst's form — layers in order, no numbers — is the shortest; the rule lives in the container ("one visible layer"), so step numbering is unchanged
  - Layers have no past / current state: a visible layer is the swap's content, not a revealed step; a step style on the slide would otherwise dim it
  - Rejected: a `steps` attribute required on the container (a swap has no meaningful state without steps, so it would be boilerplate); the name `stack` (reads as accumulating — reveal's `r-stack` does accumulate); `alternatives` (long); keeping earlier layers visible underneath (reveal's default: they show through unless each one is faded out)
- **Step markers in notes** (`[step]`)
  - Why: Slidev's `[click]`; long notes for a slide with steps are hard to follow in the talk. Rejected: `:::step` inside notes (notes already unwrap step containers, and a directive per paragraph is heavy for notes); markers anywhere inside a paragraph (a part must be a block to be styled)
  - `data-note-step` is not `data-step`: notes are inside the slide's section and must not add steps
- **Step map** (`SlideOutput.stepEvents`, `slider steps`, the editor's step gutter and bar) is computed from the compiled output, not the syntax, so it covers every producer (`:::steps`, `:::step`, `steps` attributes, block attributes, plugins)
  - Why: step numbers are implicit (source order, `at=`, `until`, swap layers, code segments), and the only way to see them was stepping through the slides or `--steps=all` images. A text map lets a person or an AI agent check them without a browser
  - Rejected: computing the map in the browser (would need Chromium for the CLI; the output already has every number); a step-by-step PNG for checking (slow, and a picture does not say which source line acts)
- Implementation: core numbers the steps on the mdast (after component expansion, before slot assignment); the number lives in `data.sliderStep` and becomes `data-step` / `data-step-until`. Plugins read an item's number with `stepOf(listItem)`. The renderer's state is (slide, step); `applyStep` sets the state classes
- Navigation: → / Space / PageDown / Enter go to the next step (after the last, step 0 of the next slide); ← / PageUp / Backspace go back (entering the previous slide at its last step); ↓ / ↑ move by slide; Home / End. The URL holds `#n` / `#n.s`. Export: `--steps=final` (default) / `all` (`NNN-S.png`)

### 2.7 Splitting into files (language §5.3)

- Included files have no frontmatter: deck settings live in the root only
- Source maps keep (file, position) so diagnostics point at the included file and line
- **Case mismatches** in image paths (`img/fig.png` for `img/Fig.png`) give `image-missing` naming the file on disk, and the file is served under its real name
  - Why: macOS and Windows find the file, so the deck looks right while writing and the image is missing on Linux (CI, a server). Seen when porting a deck that referred to `hippocrates.jpg` for `Hippocrates.jpg`. Names that differ only in Unicode normalization (NFC / NFD) are the same file
- **No include parameters**
  - Why: include parameters were a second substitution mechanism next to components, with different rules (replaced after parsing, in text and directive attributes, no escaping; an empty value kept `key=""`; no `if` / `each`). Including a file with parameters is what a component is, and a component also gets `{{children}}`, defaults and required checks. Splitting a deck into files needs no parameters
  - Rejected: aligning include parameters with the component rules (two mechanisms that do the same thing); dropping the attributes silently (a deck that used them would lose text with no sign)

### 2.8 Closing container directives (language §2.3)

- `:::/name` is the recommended close (the skill, README, examples and generated decks use it); a bare `:::` still works
- Why:
  - remark-directive pairs fences by length, like code fences, and CommonMark checks containers from the outside in: a bare `:::` meant for an inner `:::box` closes the outer `:::step` (and the box with it), and the rest of the step silently falls outside. Nesting needed longer fences outside
  - With lengths, the depth information lives **outside** the pasted text: moving a `:::box` into a `:::step` means lengthening the step's fence, not anything in the pasted lines. Named closes paired with a stack make a balanced block self-contained, so it works at any depth (copy and paste between slides and decks, AI edits)
  - Readability: a long slot or a run of `:::left-head` / `:::left` / `:::right-head` / `:::right` is easier to follow when the closing line says what it closes
  - Mistakes surface as warnings (a mismatched or missing name) instead of content silently moving out of a block
- Rejected: forking remark-directive to close the innermost container (keeping up with upstream); keeping length-based nesting with a warning only (the burden stays on the writer and on paste); making `:::/name` mandatory (breaks existing decks, verbose for short blocks such as a few lines of `:::notes`); a warning for bare `:::` in `doctor` (noise for existing decks)
- Implementation: before parsing, core pairs fence lines with a stack and rewrites fence lengths so that remark-directive sees the same nesting (each container gets one colon more than the longest fence inside it, including `:::` lines inside code blocks it contains, which would otherwise close it). Lines inside code, math, HTML and frontmatter are skipped; they are found by parsing the same source without remark-directive (with it, a `:::` in a code block can close the container around it and break the code block). Only fence lines change and the line count stays, so source mapping by line is unaffected
- The editor highlights `:::/name`, completes it with the open containers (innermost first), and completing a container name on an empty line also inserts its `:::/name`

### 2.9 Code block attributes (language §5.7)

- Why: decks ported from Marp and Slidev keep their highlights unchanged (`{2,4-5}` / `{2-3|5}`), and slider's other attributes stay one form (`key=value`, not Slidev's `{lines:true}` object). reveal.js's `[1-2|3]` is not accepted (a second syntax for the same thing)
- Highlight line numbers are positions in the block, not the displayed numbers of `start=`, as in Slidev
- Rejected: `{lines="2-3|5"}` only (every ported highlight would need rewriting); Slidev's second brace group `{2,3}{lines:true}` (two attribute forms in one deck)
- Implementation:
  - Core (`code-meta.ts`) reads the block; `assignSteps` gives the segments after the first the next step numbers (`codeStepsOf(code)`, like `stepOf` for diagram items). Inside `:::notes` nothing is numbered and only the first segment is shown
  - plugin-highlight writes a **state sequence**: `data-step-seq="0 3 4"` on the `<pre>` (the step where each segment begins) and `data-seq-on="0 2"` on each `.line` (the segments that light it). The renderer's `applyStep` puts `.seq-on` on the lines of the current segment (`data-seq-state` on the `<pre>`); the plugin CSS dims the others (`--code-dim-opacity`, default 0.35). Both core (`countSteps`) and the renderer (`stepsOf`) count the largest step of a sequence, so a slide whose only steps are highlights still has them
  - The state sequence is generic (any element and its `data-seq-on` descendants), so later per-state features can reuse it instead of adding their own step logic
  - Without the plugin (`highlight: false`) the steps are still numbered but nothing is drawn: the following steps keep their numbers whether the plugin is on or not
- Rejected (implementation): one `data-step` element per segment toggled with `.step-future` (that class hides, and the engine CSS must keep it hiding); a client script listening to `slider:slidechange` (clones for the presenter view and `--steps=all` are stepped with `applyStep` and fire no event); an opacity transition (non-goal: animations)

---

## 3. Theme model

### 3.1 Layouts (a contract fixed by the engine)

The **layout kinds and slot names are fixed by the engine**; a theme implements the look of every kind. There are few kinds; differences are expressed with parameters.

- **The set is closed**: a theme cannot add layouts or slots. A `layouts.<name>` entry or a slot the engine does not know gives `theme-layout` when the theme is loaded (and is never used)
  - Why: a deck must read the same under any theme, and the tools (completion, style guide, doctor, the AI skill) need the vocabulary without reading the theme. The screen arrangements typical presentations need are well known from existing tools (PowerPoint's slide layouts: title, title and content, two content, comparison, picture with caption, …), so a small fixed set covers them when the differences are parameters (`ratio`, `side`, `align`). What remains is covered elsewhere: arrangements inside a slot by flow containers (§2.4), fixed shapes (a quote, a big number) by components (§4.2), free placement by boxes
  - Rejected: theme-defined layouts (decks would depend on one theme, and the vocabulary would no longer be known in advance); theme layouts with a declared fallback to a built-in one (`fallback: statement`, slot mappings) — keeps decks readable under other themes, but adds a mapping concept with no use case that components and flow containers cannot cover. Reconsider only with one

The layouts, their slots, parameters and default slots are listed in language §6.1.

- **`media` uses the same left:right `ratio` as `two-col`**. A photo can take two thirds of the slide while keeping the same bleeding slot and opposite text. The default remains `1:1`, and `side=full` still spans the slide. Rejected: taking the ratio in media:text order (changing `side` would reverse which number controls the left column); separate width attributes or placed boxes for a common layout.

Master elements (header, footer, page number, logo) are hidden on `title` / `section` by default; each slide can switch them.

### 3.2 Cascade

| Priority | Level |
|---|---|
| 1 (low) | engine defaults |
| 2 | theme tokens |
| 3 | theme paragraph / char styles |
| 4 | theme master / layouts |
| 5 | deck frontmatter |
| 6 | slide (`::slide{...}`) |
| 7 (high) | element (`{...}` attributes) |

Implemented with CSS custom properties on `@layer engine, plugin, theme, deck, slide;`, leaving resolution to the browser. The `plugin` layer holds plugins' default CSS (KaTeX, default highlight colors), which themes can override.

### 3.3 Theme definition

YAML (structured data) + optional CSS.

```yaml
name: minimal
# The logical size and the grid's columns and rows are decided by the deck (§2.4). The theme sets margins and gap only
grid: { gap: 24, margin: [80, 96] }
fonts:
  - { family: "Noto Sans JP", src: ./fonts/NotoSansJP-Regular.woff2, weight: 400 }
  - { family: "Noto Sans JP", src: ./fonts/NotoSansJP-Bold.woff2, weight: 700 }
  # or CSS containing @font-face (fontsource etc.; relative urls are served as assets, local() is stripped)
  # package names resolve from the theme dir, then from the built-in themes' dirs (so local themes can use bundled fonts)
  - { css: "@fontsource-variable/noto-sans-jp/wght.css" }
  # or a font installed on the machine, by family name (not bundled; checked by the renderer)
  - { system: "Hiragino UD Sans Rd StdN" }
tokens:
  font-sans: "Noto Sans JP, sans-serif"
  color-fg: "#1a1a1a"
  color-bg: "#ffffff"
  color-accent: "#2563eb"
  size-base: 40px
paragraph-styles:
  title: { font-size: 1.8em, font-weight: 700 }
  body:  { font-size: 1em, line-height: 1.5 }
  lead:  { font-size: 1.2em, color: var(--color-accent) }
char-styles:
  accent: { color: var(--color-accent), font-weight: 700 }
box-styles:            # :::block{style=callout} → .bs-callout
  callout: { background: "color-mix(in srgb, var(--color-accent) 8%, transparent)", padding: 0.6em 0.9em }
step-styles:           # :::steps{style=dim} / step-style: dim → .ss-dim (§2.6)
  dim: { past: { opacity: 0.35 } }
  focus: { past: { opacity: 0.35 }, current: { color: var(--color-accent) } }
slide-styles:          # ::slide{style=inverse} → .slide.sls-inverse; token names set tokens
  inverse: { color-bg: "#111827", color-fg: "#f9fafb", color-accent: "#93c5fd" }
  on-photo: { bg-dim: "rgb(0 0 0 / 0.5)", color-fg: "#ffffff" }
master:
  background: var(--color-bg)
  elements:
    - { type: page-number, frame: slide, anchor: bottom-right, x: -48, y: -32, style: caption }
    - { type: text, frame: slide, anchor: bottom-left, x: 48, y: -32, style: caption, content: "{{section.title}}" }
layouts:
  content:
    slots:
      title: { col: 1..12, row: 1, style: title, fit: shrink }
      body:  { col: 1..12, row: 2..6, style: body, fit: shrink, min-scale: 0.6, fit-group: true }
      # also valign: top|center|bottom, content: "{{author}}" (a template used when the slot is empty)
      # placed in px instead (a header band): title: { frame: slide, x: 0, y: 0, h: 120, style: title }
  two-col:
    params: { ratio: { default: "1:1" } }
    slots:
      title: { col: 1..12, row: 1, style: title }
      left:  { row: 2..6, style: body, fit: shrink }   # columns are computed from ratio
      right: { row: 2..6, style: body, fit: shrink }
  # ... every layout
css: ./extra.css
# sections added by plugins (examples)
diagram: { palette: [...] }
highlight: { tokens: { keyword: var(--color-accent) } }
```

- **`extends`**: a theme builds on another (`extends: minimal`), merged before the schema check: named sections (tokens, styles, plugin sections) by key, layouts by layout and slot, fonts added, both stylesheets and component directories (this theme first). Paths of each file are made absolute before merging. `slider init --theme <name>` writes a theme that extends minimal instead of a copy
  - Why: all five themes made when reproducing real decks rewrote minimal's tokens, fonts, styles and layouts, and lost minimal's `mark` / `callout` / `dim`; a layout a theme forgot to define fell back to the engine default and was white on white with the theme's colors. A copy also stops following minimal's fixes
  - An entry of the same name **replaces** the base entry instead of merging declarations: the declarations of a style read as one unit (a `lead` that is no longer bold should not stay bold because the base said so), and a replaced entry is easy to find. Slots merge by name because a theme usually moves one slot of a layout
  - Rejected: YAML anchors / includes (no cross-file merge rules, components and CSS would not follow); several bases (`extends: [a, b]`; the order of conflicts would be one more rule to learn, and no example needed it)
- **Bleeding slots** (slot spec `bleed: true`): photos to the paper's edge were the most common look the margin-bound `media` layout could not give (product, keynote decks); the workaround was a `:::box{frame=slide}` with three px values. A theme key rather than deck syntax: where a photo sits is the layout's look, and the deck keeps `::slide{layout=media side=left}`. The slot extends by negative margins only on the sides its cells meet the grid's edge, so the same key works for a half (three sides) and the whole slide. A lone image in it covers (photos), and `fit=contain` on the image (the media box's existing attribute) keeps documents and screenshots whole. `order: -1` paints it before the other slots, so with `side=full` the text stays on top without z-index (which would put it under the slide background). The `media` column rule became general: slots whose rows meet the media slot's rows go to the other half (the title too, when the media reaches the top), others span — the engine default (media under a full-width title) is unchanged. Rejected: `bleed` as a box or image attribute (each slide would repeat it), and `side=full` meaning `bg=` (the image would leave the media slot and the editor's slot model)
- **Slide styles** (`slide-styles`, `::slide{style=inverse}` → `.slide.sls-inverse`): a named set of token values (a key that is a token name of the theme or the engine becomes `--<name>`) or CSS for one slide. Dark slides, accent statements and text on a photo were common in real decks and each took four `::slide{color-…}` overrides, repeated per slide and easy to get wrong (a `.lead` in the accent color on an accent background vanished). Tokens rather than a class with free CSS only: the existing styles read the tokens, so `inverse` recolors bullets, captions, code and char styles without listing them. The attribute is `style`, as for boxes and steps. Rejected: a layout per look (`dark-content`, `dark-two-col`, … multiplies layouts), and `bg=dark` naming a token (only the background changes, not the text). **`bg-dim`** is an engine token drawn by `.slide::before` over the background and under the content (z-index auto, first child): a photo background with light text needs a scrim, and a CSS gradient in `bg` cannot be layered over an image file there
- **Italics in a CJK family**: a font file entry takes `style` and `unicode-range` (written into its `@font-face`). minimal adds Source Sans 3 Italic (latin, latin-ext, greek subsets) to the `Noto Sans JP Variable` family: `*x*` was upright without a warning, because Noto Sans JP has no italics and `font-synthesis` is `none`. Japanese characters fall outside the range and keep the upright face (Japanese text is not slanted; emphasis there is bold or a char style)
  - Rejected: Source Sans 3 (or Noto Sans) first in `font-sans` (the Latin of all normal text and the line metrics would change, and Japanese punctuation such as “ ” would come from the Latin font); allowing `font-synthesis: style` (slanted Japanese, and synthesized Latin italics instead of real ones); a rule `em { font-family: … }` (has to be repeated for every token that names a font)
- **Installed fonts**: `fonts: - { system: "<family>" }` declares a font of the machine by its family name. Nothing is bundled (no `@font-face`); the tokens use the family as usual and the OS picks the weights. The renderer checks that the family is installed (text drawn with `"<family>", <generic>` must differ from `<generic>` for one of monospace / serif / sans-serif) and otherwise gives the render warning `font-system-missing` (dev panel, `doctor`, export log). Declared families are exempt from `font-not-bundled`, whose message now points to this form
  - Why: themes ported from Marp often name a font of the OS (ヒラギノUD丸ゴ). Bundling it took an absolute path to the font file in theme.yaml (works, but the theme does not move to another machine, and the file may not be licensed for distribution), and a font named only in CSS gave `font-not-bundled` with no way to say it is intended
  - Trade-off: exports depend on the machine's fonts (§8.1). PDF / PNG / PPTX embed or rasterize what was drawn; a `slider build` page needs the font on the viewer's machine. The glyph check (`font-glyph-missing`) reads font files, so it does not cover installed fonts
  - Rejected: `src: local("…")` in `@font-face` (local() matches one face by full or PostScript name, so every weight needs its own entry with names the user has to look up); resolving the family to a file and bundling it (needs a font-name index of the OS; distribution concerns as above)
- **Master images** (`type: image`, `src` relative to theme.yaml): a logo on every slide is in almost every lecture and company deck; it was text standing in for the logo, or a CSS background on `.slide` (which a slide's `bg=` replaces). The path is made absolute when the theme file is read, so an extending theme's logo and its base's resolve from their own directories. With `extends`, `master` merges by key, so `elements` is a whole list: a theme that adds a logo repeats the base's page number and footer
- **Master content is a block template** (`{{#if}}` / `{{#each}}`, as in components): a conference talk needs the meeting's name and talk number on every slide, and the theme cannot know it. minimal shows frontmatter `footer:` (the key Marp uses for the same thing), else the section title. Rejected: a new frontmatter setting read by the engine (a theme decides what its master shows; the deck context already carries any key)
- **Master elements** (`master.elements`): `type` (`page-number` / `text`), `frame`, `anchor`, `x` / `y`, `w` / `h`, `style`, `content` (a template; for `page-number` the default is `{{slide.label}}`, so `"{{slide.label}} / {{slide.total}}"` changes the format) and `class` (extra class names)
  - Why `class`: a footer of several parts (deck title, course, chapter) styled separately needed `.master-el:nth-child(n)`, which breaks when an element is added or removed. Rejected: an `id` (the element is repeated on every slide)
  - `w` / `h` (logical px) give the element a fixed size (`.master-sized`: `box-sizing: border-box`, overflow hidden with an ellipsis); `h` also sets the line height, so the one line of text is centered vertically and `text-align` works. **An element with a size is drawn even when its text is empty** (a band); without a size, an empty element is left out as before
    - Why: a footer of colored segments (Marp's neobeam: deck title / course / chapter, each a rounded segment) took the width, height and line height of every segment in CSS, and the chapter segment vanished on slides before the first section (empty `{{section.title}}`), so the band behind it had to be drawn separately with `.master::before`. Seen when porting a Marp deck
    - Rejected: a separate `type: band` (a band usually carries text, such as the chapter name); keeping empty elements without a size (an empty `{{section.title}}` would leave a stray element in every theme that styles it); `%` sizes (master positions are px; the slide size is fixed per deck)
- `layouts.<name>.css` emits per-layout declarations (e.g. `--size-base: 48px`) on `.slide.layout-<name>`
- **Placed slots**: a slot spec with any of `x y w h anchor frame` is placed in logical px, like a box (§2.4): offsets from `anchor` (default `top-left`) of `frame` — the grid area of `col` / `row` when given, else the content area; `frame: slide` is the whole slide. `w` / `h` default to the frame's size. The slot stays in `.slide-content` (absolutely positioned), so fit, `reserve` and the editor treat it like any slot. An unknown `anchor` gives `theme-anchor`
  - Why: a theme ported from Marp / Beamer has a header band of fixed height (e.g. 122px) with the title inside it. Slots could only take grid cells, and the grid's rows are the deck's (§2.4), so the theme could not say "120px from the top": porting took a band drawn with `.slide::before`, a zero top margin and padding to push the title into it
  - Rejected: letting the theme set the grid's rows (the deck decides the grid, and a band would still be a whole number of rows); fixed-height rows in the grid template (one more grid concept for themes and boxes alike); placing slots outside `.slide-content` (fit, reserve and the editor look for slots there)
- Layouts and slots missing from the theme get the engine's default geometry (the left/right columns of `two-col` / `compare` are always computed from `ratio`: left = round(columns × a/(a+b)), at least one column on each side)

The schema is defined with zod; a JSON Schema generated from it drives editor completion.

### 3.4 Theme style guide

A generated deck showing every layout, style and diagram type, for developing themes and for visual regression tests.

- `slider styleguide [theme] -o styleguide.md`: **only writes a Markdown deck** (preview and export work as for any deck: `slider dev` / `export`). The theme is a built-in name or a directory (written into the frontmatter relative to the output file)
- Contents: a title, every layout (the 9 kinds in `LAYOUTS`; a sample in each slot via `:::<slot>`: body slots get a paragraph + bullets, heading and caption slots one line, media an inline SVG placeholder), paragraph styles (six per slide), character styles, tokens (`color-*` as swatches), headings, lists, tables and quotes, code and math, steps, diagrams (every type from plugin-diagram's `attributes.type`), Mermaid
- No changing values such as dates (so that differences between exported images come only from theme changes). The generated file carries a marker; an existing file without the marker is not overwritten without `--force`

---

## 4. Reuse: decisions

Instead of special-casing the table of contents and the like, three general mechanisms: the deck context (data), components (logic-less templates) and insert rules. They are specified in language §9 (and §3.1 for how they differ); this section keeps the reasons.

### 4.1 Deck context (language §9.2)

- **Sections can start at any slide** (`::slide{section="Chapter 2"}`), not only at `layout=section`
  - Why: decks converted from other tools often switch chapters at a repeated table-of-contents slide rather than a divider slide. Without the attribute, the footer's chapter name needed a class on every slide mapped to a name in CSS, which breaks when slides move. With it, the slides after the start inherit `{{section.title}}` as usual
  - Rejected: a separate "chapter" concept next to sections (two notions of the same thing for templates and the outline); an attribute that sets the name only on the slide itself (still one per slide); new layouts per use (the section start is independent of the look)
- The section title comes from the source **before** component expansion: the outline is built before the per-slide stages. Components that produce section headings are not handled
- **A box's label is its title** (`:::block[Definition 1]{style=definition}` → `div.box-title`): definitions and theorems need a titled frame; it took a component, a paragraph style and negative-margin CSS, and the DOM of a block was not documented. The directive label was already parsed and rendered as a plain first paragraph, which CSS cannot tell apart. Rejected: a `title=` attribute (an attribute cannot hold markup, and the label is the directive syntax for it)
- **`section.chapter` / `section.ancestors`**: lecture themes show the chapter and the section in two bands (as Beamer does), but `{{section.title}}` is the deepest section and `section.parent` is only an id, which logic-less templates cannot look up. The context now carries the enclosing sections themselves. Rejected: a lookup helper in templates (logic in templates), a top-level `chapter` variable (would hide a frontmatter key of that name)
- **Slides inserted with `before:` belong to the section they are inserted before**, so in a table of contents before a section, the section about to start is current
- **Levels** (`::slide{level=2}`)
  - Why: lecture decks have chapters with sections, and the repeated table of contents shows both with the current one marked (seen when porting a Marp deck: "3. Diagnosis and treatment" with four sections under it, the footer naming the section). Without levels, a deck component had to emit the id and the theme indented by id prefix
  - Rejected: a separate `subsection` attribute (fixes the depth at two and duplicates `section`); nested lists in `::agenda` (templates have no computation to group by parent; `data-level` on a flat list is enough for CSS, and counters can number it); deriving levels from heading depth (`#` is the slide title on every slide)
- `state` has `ancestor` for the sections enclosing the current one: they are before it in the deck but not done
- **`{{var}}` only in text**; `{{…}}` in attribute values and URLs warns (`template-attr`), block tags in the deck text warn (`template-block`), code is left alone (a deck may show template syntax in code)
  - Why: both used to stay on the slide with no sign; include parameters (removed, §2.7) did replace attributes, so decks may still have them
  - Rejected: replacing variables in attribute values too (slide attributes are read before the deck context exists, and a second replacement pass for attributes is more rules for a rare need); `each` / `if` in the deck text (computation in the deck; a component says it once)
- Page numbers do not count hidden slides, so preview (which shows them) and export agree
- Also exposed without `state` as `CompiledDeck.outline`, and to plugins as `ctx.deck`

### 4.2 Components (language §9.1)

- **Logic-less**: only variables, `each`, `if`, `children` and parameters. Anything needing computation is a plugin (TS)
- **Expanded as text, then parsed**, and the `{{children}}` markers are replaced with the caller's mdast: the caller's content keeps its source positions, and `:::` nesting inside the children stays intact
- **Declared parameters hide deck variables even when unset**
  - Why: a component's names mean the same in every deck; falling back to the deck when a parameter is unset would make `{{#if cite}}` depend on the deck's frontmatter. A component that wants the deck value names it (`{{meta.title}}`)
- Embedding: values are escaped in text, and an unset value removes `key=` in attribute positions, so optional parameters can be passed through to a box (`x={{x}}`) without a stray empty attribute
- A container call's label warns (`component-label`): it would be silently dropped otherwise
- `{{children}}` right after a colon (`Note:{{children}}`) is read by remark-directive as `:` + the marker, a text directive; the expansion turns it back into text before replacing the marker (it used to leak into the output)
- Expanded **per slide** (because state differs per slide), before slot assignment, so a component can output a heading that becomes the title
- Resolution deck → theme → built-in; for names not found, the deck's candidate path (`components/<name>.md`) is still watched, so dev picks a new component up once created
- Positions of the expansion map to the call site, and the GUI treats it as atomic. Relative image URLs in the output are relative to the deck
- Highlighting the current position in a table of contents is done in theme CSS (`li[data-state=current]`)

```markdown
<!-- components/figure.md: quoting a figure from a paper -->
---
params:
  src: { required: true }
  cite: {}
  x: {}
  y: {}
  w: {}
  h: {}
  wrap: {}
  reserve: {}
---
:::box{x={{x}} y={{y}} w={{w}} h={{h}} wrap={{wrap}} reserve={{reserve}} style=figure}
![]({{src}})
{{#if children}}{{children}} {.caption}{{/if}}
{{#if cite}}Source: {{cite}} {.cite}{{/if}}
:::/box
```

### 4.3 Insert rules (language §9.3)

- **`::agenda{depth=n}`**: a chapters-only table of contents took theme CSS hiding level 2. Templates cannot compare numbers, so each item carries `data-depth` and engine CSS hides items deeper than it (depths 1 to 3, enough for chapter / section / subsection)
- The table of contents before every section is a rule, not a feature: `before: { layout: section }` + `body: "::agenda"`
- Inserted slides are not targets of other rules (no chains), and diagnostics point at the `insert:` line of the frontmatter

---

## 5. Pipeline

```
.md
 → parse frontmatter (decides plugins)
 → mdast parse (remark-parse, gfm, directive, plugins' remark, paragraph attributes)
 → expand includes (keeping per-file source maps)
 → split slides, interpret ::slide
 → apply insert rules
 → collect the outline (build the deck context)
 → per slide: expand components → assign slots
 → plugin transforms (mdast → hast)
 → resolve the theme (generate CSS)
 → hast + CSS + plugin clients
 → renderer (browser): DOM → wait for fonts and images → fit → plugin measure → ready
 → display / export
```

---

## 6. Renderer (browser runtime)

- Plain DOM, no framework
- **Lays out at a fixed logical size (1920×1080) and displays with `transform: scale()`**. No viewport units
- Measurement runs on every slide in an area that is `visibility:hidden` but laid out

### 6.1 Shrinking (fit)

1. Render at the natural size; `scrollHeight > clientHeight` (with 1–2px tolerance) means overflow. Figures in the flow have already taken the height left (§2.4), so this counts only what does not fit with each figure at its floor
2. Binary search the scale variable (down to `min-scale`)
3. The scale is **quantized to 0.05** (absorbing measurement noise)
4. `fit-group`: the same slot of the same layout gets the smallest scale in the deck
5. Warn if it does not fit even at the lower bound
6. Results are cached by content hash

### 6.2 Box placement

- `overlay`: absolute positioning relative to `frame`
- `reserve`: shrink one side of the target slot's rectangle, then run fit
- `wrap`: move the box to the start of the target slot's flow and turn it into a spacer float + the box float

```html
<div class="slot-body">
  <span class="wrap-spacer" style="float:right; width:0; height:240px"></span>
  <figure class="wrap-box" style="float:right; clear:right; width:640px;
          shape-outside:url(fig3.png); shape-margin:var(--space-m)">…</figure>
  <p>Body text…</p>
</div>
```

  - `anchor=bottom` measures the slot height to compute the spacer height (before fit, and again after fit because a caption inside the box may shrink)
  - spacer and box are in px, so fit (text scale) does not affect them
- `reserve` is implemented as padding on the slot (in logical px, so fit does not change it); overflow checks measure the slot's content box
- **`frame=#id`**: the compiler puts the box in the slide's box layer with `data-frame="#id"`; after fit (and the clients' measure phase) the renderer wraps it in a `.box-frame` laid over the element in logical px, so `x y w h anchor` and `%` mean what they mean for any frame, and the editor's drag (which measures the box's parent) works unchanged. For an image, a figure or a media box the frame is the area the picture covers, computed from the natural size, `object-fit`, `object-position` and `object-view-box` (crop), not the letterboxed element box
  - Why: annotations on a figure (an arrow at a peak, a frame around panel A, ① on a screenshot) were boxes placed in slide px by hand, and drifted whenever the figure moved or shrank (figures now shrink to the space left, §2.4). The reference only needs an id, which the attribute block already gives
  - Rejected: drawing arrows and shapes (a box style or a plugin's job; the engine keeps placement only), placing the box inside the target (an `img` has no children, and the box would join the flow), resolving at compile time (sizes are known only after layout and fit)

### 6.3 Overlap detection

- Intersect text line rectangles (`Range.getClientRects()`) with `overlay` box rectangles
- Also check overflow after `wrap` / `reserve`
- The preview highlights overlaps in red; the CLI warns
- Render warnings: `box-overlap` (placed box over slot text; not for `overlap=allow`), `box-outside` (a box not in `frame=slide` extends past the slide), `box-overflow` (content taller than a fixed `h`), `box-reserve` (a reserving box overlaps no slot)
- Hidden step content still counts (its box keeps its place), so the warning describes the final state

### 6.4 The ready protocol

```ts
async function ready() {
  await document.fonts.ready;
  assertFontsLoaded();      // export fails if a font did not load
  await decodeAllImages();
  await runClients("mount");   // plugin clients (loading of clients starts in parallel at the beginning)
  layoutBoxes();            // overlay / reserve / wrap
  await runFit();
  await runClients("measure"); // includes every plugin client promise
  detectOverlaps();
  window.__sliderReady = { fitScales, warnings };
}
```

The preview runs the same function and shows the warnings in an overlay.

### 6.5 Position, API and window sync

- `window.slider`: `goto(slide, step=0, { summary })` (clamped; `Infinity` for the last step; `summary` shows the slide without past / current states, §2.6), `next()` / `prev()`, `current()` / `step()` / `steps(slide?)` / `count()`, `setView("single" | "all", { steps: "final" | "all" })`, `openPresenter()`
- Every position change (slide or step) fires `slider:slidechange` on `window` (detail: `index, step, steps, slide`)
- `setView("all", { steps: "all" })` inserts **clones** (`.is-step-clone`) of step 0..N-1 before each slide. They copy the DOM after fit and plugin mount, so they render identically. Switching back to `single` removes them
- **Presentation controls** (`controls.ts`; not in export or in the editor's preview). The keys are the ones Marp (bespoke), Slidev and reveal.js share, so muscle memory carries over:
  - `o` / Esc: **overview**. The same stage with the navigable slides in a grid (about 320px wide thumbnails), each scaled with a transform so their layout and fit do not change; all steps are shown. Arrows move a cursor, Enter / Space / `o` / a click go to the slide (step 0), Esc returns to where you were. Not in the presenter view (its stage lives in a box)
  - `g`: **go to** box: a slide number, `slide.step` (`5.2`) or a slide id (`::slide{id=…}`, with or without `#`). Unknown input marks the box red and keeps it open
  - `f`: fullscreen (`requestFullscreen` on the document)
  - `b` / `.`: **blackout**, a black layer over the page (a click or the key again removes it). It is synced: pressed in the presenter view, the audience window goes black and the presenter view only shows a "blacked out" badge. A window that opens later asks with `hello` and gets the state
  - Swipe left / right (a quick horizontal touch move of at least 40px): next / previous
  - Rejected: navigating the real position while moving in the overview (reveal.js does; it would move the audience window while the presenter browses); `window.prompt` for go-to (it leaves fullscreen and blocks the page)
- Several windows of the same deck (presentation, presenter view) sync through `BroadcastChannel("slider:<pathname>")`. A window sends `hello` on start; receivers reply with their position. A window that applied a received `goto` does not resend it. Not used in export. Confirmed to work on `file://` (`slider build`) in Chromium

---

## 7. Plugins

What stays in core: what a slide cannot exist without, or mechanisms every plugin relies on.

| core | plugin |
|---|---|
| parsing, slide splitting, slot assignment | math (KaTeX) |
| theme resolution, cascade | highlight (Shiki, css-variables theme tied to tokens) |
| fit / step / scale / ready | diagram (SmartArt-like) |
| deck context, components, insert | mermaid (Mermaid, rendered in the browser) |
| notes, include | agenda / figure components (built-in templates) |
| box placement (overlay / reserve / wrap), overlap detection | pdf-figure (future) |
| export pipeline | |

A future plugin, **pdf-figure**: `![](papers/smith24.pdf){page=4 clip=0.1,0.2,0.9,0.6}` renders and clips the page with pdf.js at build time and caches it. The GUI selects a rectangle and writes `clip` back.

### 7.1 API (provisional, unstable)

Implementation: `packages/core/src/plugin.ts`. A plugin is a plain object.

```ts
export default definePlugin({
  name: "diagram",
  remark: [remarkSomething],                       // syntax extensions (math uses remark-math)
  directives: { diagram: { kind: "container", attributes: { type: ["process", "cycle"] } } },  // owned directives (attributes are GUI completion hints, not validated)
  transform: {
    // keys are mdast node types; directive is for owned directives. Returning undefined means the default conversion
    code: (node, ctx) => hast,
    directive: async (node, ctx) => h("div", await ctx.toHast(node.children)),
  },
  // `code:<lang>` owns only code blocks of that language and takes precedence over `code` (mermaid and highlight coexist)
  options: zodSchema,                               // validates the deck frontmatter `<name>:`
  themeSchema: { key: "diagram", schema },          // validates the theme's `<key>:`
  assets: { css: ["/abs/diagram.css"] },            // goes into the plugin layer
  themeCss: (themeSection) => "...",                // goes into the theme layer (CSS derived from the theme)
  client: "/abs/dist/client.js",                    // browser module
});
```

- **Enabling**: the CLI enables the built-ins (math, highlight, diagram, mermaid) by default. A deck adds plugins with `plugins: [name | ./path.mjs]` and disables them with `<name>: false`. Local plugins are paths relative to the deck (dev picks up changes)
- If a client adds elements with `data-step` in measure, the renderer re-applies the step state after mount and after measure
- **ctx**: `options` / `theme` (validated), `state` (scratch space per compile and per plugin), `deck` (meta, slide, section, outline), `report()` (diagnostics), `addFile()` (add to the watched files), `asset(file)` (register a file to serve to the browser and get a page-relative URL: `/@asset/…` in dev / export, copied into `assets/…` by build; **only files asked for** are served or copied), `toHast(children)` (convert children including templates, styles and other plugins)
- **Owning node types**: keys are mdast node types. Only `code` can be owned per language with `code:<lang>`, which takes precedence over a plugin owning `code` (conflicts are detected by exact key)
- The subtree of an owned node is left to the plugin (core does not process its contents). Transforms run sequentially in source order. An exception gives a `plugin-error` diagnostic + the default conversion
- **Conflicts**: two plugins owning the same node type or directive name is an error (no last-one-wins). Slot names and reserved names (`slide`, `notes`, `include`, `box`, `cols`, `steps`, etc.) cannot be directive names
- Validation failure gives a warning + the schema defaults (`safeParse({})`). Any schema with `safeParse` works, not only zod

```ts
// client.ts — a self-contained ES module (type-only imports). tsc's output is served as is
export default {
  selector: "pre.shiki",
  async mount(el, ctx) {},     // after fonts and images, before fit (build DOM)
  async measure(el, ctx) {},   // after fit. Its promise is part of the ready condition
} satisfies ClientDefinition<HTMLElement>;
```

- Serving: dev / export `import()` `/@plugin/<name>/client.js`. Build embeds the source in the page config and `import()`s it from a blob URL (imports from `file://` are blocked by CORS)
- ctx: `slide`, `mode`, `warn(code, message)` (ready's warnings → warning overlay, export output). Exceptions in hooks become `plugin-client` warnings; rendering does not stop

Built-in:

- **plugin-math**: remark-math + KaTeX (`renderToString` called directly, CSS of the same version). `math: { macros }`. `\gdef` is shared within the deck
  - **A wide display formula shrinks alone** (the plugin's client, before fit): one wide transition matrix made fit shrink the whole slot to 0.55, text included (a lecture deck). The client scales `.katex-display` by its overflow (font-size in em, floor 0.5), and fit then sees no overflow. It is a client because it needs the laid-out width; in the plugin, because only math knows that its content can shrink without becoming unreadable text. Rejected: horizontal scrolling (slides are not scrolled), fit per block in the engine (a general mechanism for one case)
  - A paragraph of only `$$…$$` on one line is display math (a remark step after remark-math turns it into a `math` node). remark-math reads it as inline math, which rendered small and left-aligned without a warning; GitHub, Pandoc and Marp all show it as display math, and decks converted from them write it this way. `$$…$$` inside a line of text stays inline (Pandoc would make it display; rejected because it breaks the line in the middle of a sentence). Rejected: an info only (the intent is never inline)
- **plugin-highlight**: highlighting at build time with Shiki (css-variables theme). Colors are `--shiki-token-*` on the `.shiki` element, with defaults derived from theme tokens (`--color-accent` etc.); the theme's `highlight: { tokens: { keyword: ... } }` overrides them. Unknown languages are plain + info. The client warns about wrapped lines with `code-wrap`
- **plugin-mermaid**: owns ` ```mermaid ` through `code:mermaid`. The transform outputs `div.mermaid[data-lib][data-config] > pre.mermaid-source`, and the client's `mount` (before fit) replaces it with SVG. The library (`mermaid.min.js`, a single ≈5 MB file) is copied into `vendor/` at build time (the `mermaid` package is a devDependency, for install size), served with `ctx.asset`, and loaded by the client as a classic script (works in a `file://` build too). Decks without mermaid blocks neither load nor copy it. Diagrams render one at a time (`mermaid.render` uses global configuration and a temporary DOM). Syntax errors and load failures keep the source and warn with `mermaid-error` / `mermaid-load`
  - Size: Mermaid draws at 16px, and the `div.mermaid-svg` wrapping the SVG gets a width of `viewBox width / 16 × scale` **em** (set outside because the SVG itself has `font-size:16px`). Text in the diagram becomes `scale` times the surrounding text (default 0.7) and shrinks with the text when the slot fits. A diagram capped by `max-width: 100%` does not get smaller with fit
  - Colors: the theme section `mermaid: { theme: base, scale, variables }`. The default variables for `base` are theme tokens (`var(--color-accent)`, `color-mix()` etc.), which the client resolves to `#rrggbb` at the diagram's position (so per-slide token overrides apply). The font is the element's computed `font-family` (labels are drawn after the font loads)
- Directive name conflicts are errors
- The API (§7.1) is **still provisional** as of M8 (the four built-ins exercise every extension point; M8 added `code:<lang>` and `ctx.asset`). It will not be frozen until an external plugin has been written

### 7.2 Diagram templates (plugin-diagram)

```markdown
:::diagram{type=process steps}
- Collect
  gather the logs
- Analyze
- Report
:::/diagram

:::diagram{type=matrix x="Impact →" y="Effort →"}
- Later
- Plan it
- On the side
- Now
:::/diagram
```

- One directive, `:::diagram`; the type is chosen with `type=` (a name per type would make unknown types unknown-directives and use up reserved names)
- Structure (DOM, layout attributes, connector edges) belongs to the plugin; looks to the theme
- Input is a bullet list: each top-level item is a node. The first line of its first paragraph (up to a soft / hard break) is the label; the remaining lines, following paragraphs and nested lists are the body (in hierarchy, nested lists are child nodes). Non-list blocks are ignored with a warning (`diagram-content`). Item attributes `- item {.x}` go on the node element
- Nodes are HTML. Diagrams are part of the slot's flow (cycle also has its height in em), and the slot's fit shrinks the whole diagram uniformly (**font sizes inside a diagram stay consistent by construction**; no per-node fit). Fit (`scrollWidth`) also shrinks diagrams that overflow horizontally
- Connectors are drawn as an SVG overlay in the client's `measure` (after fit). The transform passes the edges as `data-edges="0>1 1>2"` and the routing as `data-route` (`straight` = the line between centers, clipped by both node rectangles / `elbow` = down → across → down); the client does not know the type. Coordinates are logical px: `getBoundingClientRect` relative to `.dg`, divided by the stage scale (works with nesting and `translate`, and survives scaling and cloning). An edge's `<g>` takes the larger `data-step` of its two end nodes (or their containers), appearing together with the later one
- Common attributes: `type`, `variant` (only emitted as `data-variant`, for themes), `steps`, `id`, `class`. Attributes not belonging to the type warn (`diagram-attr`)

| Type | Attributes | Structure |
|---|---|---|
| `process` | `dir=row\|column` | one flex row, adjacent nodes joined by arrows |
| `cards` | `cols` (default: one row for up to 4, otherwise more rows, evenly) | grid |
| `matrix` | `cols` (default ⌈√n⌉), `x` / `y` (axis labels; y reads bottom to top) | grid; nodes in row-major order (from the top left) |
| `cycle` | — | clockwise from the top on an ellipse (CSS `cos()` / `sin()`, the node's `--dg-i`). With 3 or more, an edge from last to first |
| `hierarchy` | — | nested list = tree (several top-level items = forest). Nested flex `.dg-subtree > .dg-node + .dg-children`, elbow lines (no arrows). `data-index` is pre-order, `data-level` is depth, colors per depth. `steps` per top-level branch (`data-step` on `.dg-subtree`) |

- DOM contract: `.dg.dg-<type>[data-variant][data-edges][data-route]` (`--dg-count` / `--dg-cols` / `--dg-rows` etc. in `style`), `.dg-node[data-index][data-level][data-palette][data-step]`, `.dg-label`, `.dg-body`, `.dg-axis.dg-axis-x|y`, `.dg-subtree` / `.dg-children`, `svg.dg-connectors > g.dg-edge > path.dg-connector + path.dg-arrowhead`
- Colors: `--dg-color` (main color), `--dg-palette-N` (a node's `data-palette` = index (depth - 1 in hierarchy) mod palette length + 1, resolved to `--dg-node-color`), `--dg-connector-color`. Declared on the `.dg` element (so per-slide token overrides apply). The theme's `diagram: { color, palette: [...] }` overrides them (themeCss emits the rules for 7 or more colors)
- Unknown types, a missing type or no items render as a plain bullet list (`div.d-diagram`) with a warning (`diagram-type`). `steps` still works
- Future types: timeline, funnel, pyramid, venn, radial

---

## 8. Export

| Command | Chromium | Contents |
|---|---|---|
| `slider dev deck.md` | not needed | local server; preview and present in your usual browser |
| `slider build deck.md -o dist/` | not needed (needed for `--bake-fit`) | static HTML (CSS and renderer inlined, assets copied with relative paths; `--bake-fit` embeds the fit results) |
| `slider export deck.md --pdf` | needed | `page.pdf()` (vector text, links kept) |
| `slider export deck.md --png` | needed | `page.screenshot()`, `--scale` sets `deviceScaleFactor` |
| `slider export deck.md --pptx` | needed | PNGs placed full-page with pptxgenjs + speaker notes |
| `slider export deck.md --handout` | needed | A4 PDF, each slide with its speaker notes below (`<deck>-handout.pdf`) |
| `slider export deck.md --notes` | not needed (alone) | the speaker notes as Markdown (`<deck>-notes.md`) |
| `slider doctor deck.md` | needed (not with `--no-render`) | checks (§8.3) |
| `slider steps deck.md` | not needed | what happens at each step of each slide, with source lines (§2.6); `--range`, `--all` (slides without steps too), `--json` |
| `slider styleguide [theme]` | not needed | writes a theme's style guide deck (§3.4) |
| `slider init [dir]` | not needed | scaffold for a deck project (§8.4) |
| `slider setup` | (installs it) | downloads Chromium for export (runs the bundled Playwright's installer; §8.5) |

- Common options: `--steps=final|all` (§2.6), `--browser=chrome` (use an installed Chrome), `--range 1,6-8` (below), `--no-outline`
- With none of `--pdf --png --pptx --handout --notes`, `--pdf` is implied
- Export opens `?mode=export` through **the same serving code as dev** and waits for `window.__sliderReady`
- One browser and page are reused, switching with the renderer API (`goto(slide, step)`)
- PDF: `printBackground: true`, `preferCSSPageSize: true`, `@page { size: 1920px 1080px; margin: 0 }`, `emulateMedia({ media: 'screen' })`
- Writes `fit-report.json` for comparing with the preview
- **PPTX**: the same images as PNG (`--scale`; one per step with `--steps=all`), one per slide, full-page. Pages are 7.5in high with the deck's aspect ratio (16:9 → 13.333in wide). Notes: `SlideOutput.notes` (HTML) turned into text (paragraph = line, lists as `•` + indent, math as `$TeX$` from KaTeX's annotation) in each slide's speaker notes (per-step slides share the same notes). With `--pptx` alone no PNG files are written
- **`--range`**: slide numbers as presented (1-based, hidden slides not counted, the numbers of the `#n` URL and the go-to box); `,` separates, `a-b` / `a-` / `-b` are ranges, the end is clamped. It applies to every output (PDF, PNG file names keep their slide numbers, PPTX, handout, notes). A number past the last slide or an unreadable range is an error. In the page, `setView("all" | "handout", { slides })` hides the others with `.is-excluded`
- **PDF outline (bookmarks)** (default; `--no-outline` turns it off): Chromium builds it from the headings of a tagged PDF (`page.pdf({ outline: true, tagged: true })`), so `setView(…, { outline })` marks the headings before printing: the title of each slide's first page gets `aria-level` (a section slide: its section's level; other slides: the level of their section + 1), every other heading `role=none`. The result follows the sections: chapters at the top, their slides (and level-2 sections) inside. The bookmark text is the slide title as drawn (Chromium ignores `aria-label`); a slide without a heading has none. The page looks the same
  - Rejected: writing the outline into the PDF afterwards (a PDF library as a dependency, or editing Chromium's xref by hand); hidden extra headings (not painted, so not tagged)
- **Handout** (`--handout`): `setView("handout")` shows every (selected) slide at its last step and inserts its notes after it (`.handout-notes`, a copy of the slide's `<aside class="notes">`, with "n / total"), with an unlayered `@page { size: 210mm 297mm; margin: 14mm 16mm }` that wins over the theme's page size. Each slide starts a page and is scaled to the content width with CSS `zoom` (a `transform` keeps the full-size layout box, and Chromium then shrinks the whole printed page to fit it). Long notes continue on the next page. Export waits for `document.fonts.ready` after switching, since the notes' glyphs were never shown before (unicode-range subsets). Same outline as the PDF
  - Rejected: building a separate HTML page from PNG screenshots (raster slides, and the notes would need the deck's CSS for math anyway)
- **Notes** (`--notes`): one Markdown file, `# <title>: speaker notes`, then `## <n>. <slide title>` and the notes for every (selected) slide, `_(no notes)_` when empty. The notes HTML is turned into Markdown text by the same converter as the PPTX notes (`notesToText(html, { markdown: true })`: blank lines between blocks, `- ` bullets, fenced code, math as `$TeX$`). Without other outputs no browser is started
- **`--bake-fit`** (build): opens the same page as export in headless Chromium and embeds the fit results of `ready()` in the page config as `RendererConfig.fit` (`"<data-index>/<slot>"` → scale, after fit-group). The renderer applies those values and **does not search** (it still checks for overflow and warns). Scales then do not change with the font or engine differences of whatever opens the file

### 8.1 Avoiding drift

| Cause | Countermeasure |
|---|---|
| engine differences | the preview assumes Chromium; warns on other engines |
| system fonts | woff2 bundled with the theme, no `local()`, fallbacks only to bundled fonts. An installed font is used only when the theme declares it (`fonts: - { system }`), and then `font-system-missing` reports a machine without it |
| fonts not loaded | `fonts.ready` + `fonts.check()`; export fails otherwise |
| synthesized bold / italic | `font-synthesis: none`, bundle the needed weights |
| viewport dependence | fixed logical size + scale |
| image paths and loading | the same serving code, remote images cached, wait for `decode()`, dimensions required, no lazy loading |
| measuring hidden slides | measure in a `visibility:hidden` area |
| measurement noise | quantized fit scales, tolerance |
| OS differences | rarely an issue on a single macOS machine; pin with Docker once it runs in CI |

`slider doctor` checks fonts, image paths and so on (§8.3).

### 8.2 Serving and the dev server

Dev and export serve with the same `serveDeck` (`packages/cli/src/server.ts`); build writes the same `renderPage` statically.

| Path | Contents |
|---|---|
| `/` | the deck page (`renderPage`) |
| `/@deck.css` / `/@deck.json` | deck CSS / compile result (everything but html and css: slides, diagnostics, files, assets) |
| `/@renderer/*` | the renderer bundle |
| `/@asset/<dir hash>/<file>` | assets from themes and libraries (fonts, images in CSS) |
| `/@plugin/<name>/client.js` | a plugin's client module |
| `/@deck/<relative path>` | files under the deck directory (images) |
| `/@events` | dev only. SSE: `hello` (on connect, build ID), `build` (JSON: `id`, `changed`, `error`, `ms`), `reload` |
| `/@app/` | dev only. The GUI editor (the built dist of `@slider/app`) |
| `/@files` | dev only. The deck's dependency files the GUI can edit |
| `/@file?path=` | dev only. GET returns `{ text, version }`; PUT writes (409 + the disk contents if `x-slider-base` differs from the current version) |

- **Watched files are the compile result's `files`** (deck, theme.yaml, theme CSS, referenced images, plugin CSS and clients, local plugins, files added with `ctx.addFile`; missing referenced images too; nothing under node_modules). The **parent directory of each file is watched at depth 0 and filtered by path** (robust against editors that save by rename and images created later). Changes are debounced by 60ms → recompile → `reload`
- Live reload is a **full reload** for now. The current slide is kept in `#n`. On reconnect, a different build ID in `hello` triggers a reload (for server restarts)
- If compilation throws, an error page is served, and the next build reloads automatically
- **Dev uses `sourceLines: true`**: slides and block elements get `data-src="<path relative to the deck dir>:<line>"` (for the GUI's source jump; not in exports). Plugin output gets it on its top-level elements
- **Dev uses `includeHidden: true`**. Hidden slides are navigable and drawn hatched and translucent. Page numbers (`slide.number` / `slide.total`) do not count hidden slides, so they match the export
- **Warning overlay**: shows `dev.diagnostics` from the page config (`#slider-config`, compile diagnostics) and the warnings of `ready()` (render warnings) as a pill + panel at the bottom left. It lives in a shadow DOM, so theme CSS does not affect it, and it is not in exports. Clicking a row goes to that slide; `w` toggles it. It opens automatically on errors
- **`slider build`**: **inlines** the CSS and renderer into the page (module scripts cannot load from `file://`) and copies referenced assets into `assets/` and `deck/` with relative URLs. Works when `index.html` is opened directly and when the directory is hosted

### 8.3 doctor

`slider doctor deck.md`: **the same diagnostics** as dev's problem panel (compile diagnostics + `ready()` warnings of the same page as export), plus checks that are too slow or noisy for every build. Exits with 1 on errors (compile errors, `font-not-loaded`).

| code | Contents |
|---|---|
| `font-glyph-missing` | characters in use that no **bundled** font of their font-family (including bundled fallback fonts) has a glyph for (drawn with system fonts). Collects "character × font-family" from the page and looks up the cmap of the `@font-face` src files in the deck CSS with fontkit |
| `remote-image` | `http(s)` images (fetched on every render) |
| `unused-component` | components in the deck's `components/` that are never called (info) |
| `unused-file` | images in the same directories as the deck's images that are not used (info; the deck dir itself is skipped because outputs live there) |
| `fit-shrunk` | only with `--fit-below <scale>` (`0.9` or `90%`, in (0, 1]): every slot / box that fit shrank below the scale and that fits (overflows already warn), in slide order, with the slide's title text, the slot (or box number), the scale, its fit-group and the slide's source line (info) |

- **Shrinking is reported but not a problem**: fit=shrink is the intended behavior, so `fit-shrunk` is info, opt-in and never changes the exit code. Without `--fit-below`, a one-line summary ("N slots on M slides shrunk to 80–95%") follows the counts, so "no problems found" no longer hides uneven text sizes. Rejected: a warning for any shrink (noise for decks that rely on fit); a threshold in the frontmatter (a check option, not a property of the deck)

- Why the glyph check does not compare renderings in the page ("font, monospace" vs "monospace"): per-character system fallback depends on the first font, so even a missing character can get different fonts in the two (confirmed with emoji)
- Reference checks (undefined `[text][id]` = `undefined-reference`, unused definitions = `unused-definition` (info)) are compile diagnostics (also in dev's panel). Reference definitions apply to the whole deck, as in Markdown (core takes them out of the flow and passes them to every slot)

### 8.4 init (scaffold)

`slider init [dir]`: creates a deck project. The templates are real files in `packages/cli/templates/` (`%%NAME%%` is replaced; a marker that does not clash with the deck's `{{var}}`).

| Output | Contents |
|---|---|
| `slides.md` (`--deck`) | frontmatter (title, author, date, theme, an insert rule for the table of contents) + samples of title / section / content / two-col / steps / diagram / statement |
| `Makefile` | `dev` (GUI editor) `show` (slideshow) `pdf` `png` `pptx` `html` `html-baked` `all` `doctor` `steps` `styleguide` `clean` `help`. `SLIDER` is `node_modules/.bin/slider`, then PATH. `DECK` `OUT` `DIST` `PORT` `SCALE` `STEPS` `THEME` can be overridden |
| `.gitignore` | `out/` `dist/` `styleguide.md` (named `gitignore` in the templates, because npm leaves `.gitignore` out of packages) |
| `components/quote.md`, `images/` | an example component, a place for images |
| `.agents/skills/slider-deck/`, `AGENTS.md`, `CLAUDE.md`, `.claude/skills/slider-deck`, `.mcp.json` | for AI agents (left out with `--no-ai`). The skill itself lives in the agent-neutral `.agents/skills/`, and `AGENTS.md` tells agents to read it (an existing `AGENTS.md` gets a marked section appended once). For Claude Code there are only thin adapters: `CLAUDE.md` (`@AGENTS.md`; an existing one is left alone) and a symlink in `.claude/skills/` (a copy if symlinks cannot be made). `.mcp.json` registers `slider mcp` without a deck (§8.6: it serves every deck in the folder); an existing file gets the `slider` server added and keeps the others, an existing `slider` entry is kept unless `--force`, and a file that is not a JSON object is left alone. The command is `slider` on PATH (the global install): rejected `npx -y slider-cli` (downloads the latest version when slider is not a project dependency, and ignores a global install) and `node_modules/.bin/slider` (most deck projects are not Node projects) |
| `themes/<name>/` (when `--theme` is not a built-in name) | `theme.yaml` with `extends: minimal` and the usual places to change commented, and an empty `extra.css` (§3.3) |
| `plugins/badge.mjs` / `.css` (`--plugin`) | an example deck-local plugin (text directive, options validation, plugin-layer CSS) |

- Existing files are not overwritten (shown as `exists` and skipped); `--force` overwrites
- Theme names must not be paths (`[\w-][\w.-]*`)
- Why a Makefile is the build entry point: a deck project is not necessarily a Node project (no reliance on `package.json` scripts). make is everywhere, and `make help` lists the targets

### 8.5 Published package

Published to npm as **one package, `slider-cli`** (command `slider`, MIT). Every workspace package stays `private`. Procedure: [releasing.md](releasing.md); options considered: [distribution.md](distribution.md).

- `scripts/pack.mjs` assembles `release/<name>/`: the root is the CLI (the `files` of `packages/cli`), and the other internal packages are bundled as they are in `node_modules/@slider/*` (`bundleDependencies`; npm does not bundle them unless they are also in `dependencies`, so they are listed in both). The internal packages' third-party dependencies are hoisted into the package's `dependencies` (pack stops if ranges disagree). The dependencies of the browser-bundled `app` / `renderer` are not included
- **Asset resolution**: the CLI's lookups are collected in `cli/src/paths.ts` (`builtinThemes` / `rendererPath` / `appDir` / `templatesDir` / `packageInfo`). `@slider/*` are found by package name and the CLI's own files relative to `dist/`, so the same code runs in the workspace (pnpm links) and the published package (bundled). Each plugin and core finds its own assets relative to `import.meta.url` (works as long as the package shape is kept)
- **Public API**: the package's `exports["."]` is `api.js` (`export * from "@slider/core"`). With slider installed in a deck, deck-local plugins can import `definePlugin` / `stepOf` / types
- **Version**: only the `version` of `packages/cli/package.json`, printed by `slider --version`. `scripts/version.mjs` turns the CHANGELOG's Unreleased into a version section
- **Chromium**: not in the package. `slider setup` runs the bundled Playwright's installer (`playwright/cli.js install chromium`). When the browser cannot start, `BrowserMissingError` (`cli/src/browser.ts`) points to `slider setup` / `--browser chrome` and exits with 1 (no stack trace)

### 8.6 MCP server

`slider mcp` (`cli/src/mcp.ts`): a Model Context Protocol server on stdio for AI agents. User documentation: [mcp.md](mcp.md).

- **What it is for**: the skill tells an agent how to write a deck; the server lets it see the result (a rendered PNG), check it and find its slides in the same conversation. Every tool wraps code the commands already use (compile, `doctorDeck`, the step map, `openDeckPage`), so the server adds no second way to compile or render (principle 3)
- **No editing tools: file editing belongs to the agent's own harness.** Rejected: `write_slide` / `insert_slide` / `delete_slide` replacing a slide's lines with a version check (built, then removed before release). They resend a whole slide for a small change, bypass the harness's diffs and permissions, cover slides only (not frontmatter, themes or components), and duplicate what agents with file access already do. Keeping them only for clients without file access was also rejected: those are not the target
- **Slide numbers are source order, hidden and generated slides included** (the deck is compiled with `includeHidden`). Rejected: page numbers as presented — hidden slides would have no number and could not be edited. Doctor and render results, which come from the presented deck, are mapped back to source order
- **Slide lines**: core records each slide's source lines (`SlideOutput.span`: between the breaks around it; where a break is in another file, from its first to its last node; none for insert-rule slides or a slide that starts and ends in different files), so the outline can tell an agent where to edit
- **Calls are serialized**
- **Scope**: paths resolve against `--root` (default: the working directory) and must stay inside it
- **Several decks per root**: every tool takes `deck`; the deck given to `slider mcp` is only the default. `list_decks` lists the decks under the root (`.md` files with frontmatter or `---` breaks, two folder levels, the frontmatter title read with a regex rather than by compiling each deck), so a registration need not name a deck and one folder can hold versions of a talk. Rejected: picking the only deck automatically when none is named (adding a second file would silently change what calls without `deck` mean); listing decks only in the error of a call without `deck` (an agent had to fail first)
- **No SDK**: JSON-RPC over newline-delimited stdio is written by hand (initialize, ping, tools, resources). Rejected: `@modelcontextprotocol/sdk` — about a dozen runtime dependencies for the published package, for a server that needs a small part of the protocol
- **Browser**: launched on the first render and reused (`openDeckPage({ shared })` opens a new context per call), so a render costs about half a second
- **Guides**: `get_guide` and the resources `slider://guide/*` serve the skill's `SKILL.md` / `reference.md` from the package's templates, so the server and the skill never disagree. `themes` serves docs/themes.md itself (copied into `templates/docs/` when packed) rather than a second, shorter theme guide that would drift
- **Looking at many slides**: `render_overview` composes thumbnails of several slides into one image (a page of `<img>` in the same browser, screenshotted), numbered and framed in red where text still overflows. Reviewing a deck slide by slide costs one call and one image per slide. Rejected: a `range` on `render_slide` (one full-size image per slide is still too much to look at), composing the image in Node (an image library as a dependency)
- **Images**: `list_images` gives the images next to the deck with their pixel size, read from the file header (`cli/src/image-size.ts`: PNG, JPEG, GIF, WebP, AVIF, SVG), so an agent can pick a layout or `crop=` without opening the files
- **Short results**: `check_deck` folds notes that repeat a code (3 or more) into one entry with a count; a deck with many unused images otherwise returned thousands of characters of `unused-file`. Errors and warnings are never folded. `severity` and `slides` narrow the result
- **Arguments are checked** against each tool's input schema (unknown names, required, simple types, enums). An unknown argument was silently ignored before, so `render_slide{range: "1-4"}` returned one slide without saying why
- **Vocabulary with values**: `deck_vocabulary` gives token values (engine default → theme → frontmatter), the declarations of each style and `themed` per layout (core's `Vocabulary.tokenValues` / `styleRules` / `layouts[].themed`), so an agent can tell what a style looks like and that a layout the theme does not place falls back to the engine's placement and colors

---

## 9. GUI (app)

`slider dev deck.md --edit` (or `/@app/` on the dev server). The dev server serves the static build of `packages/app` (Vite + Preact + CodeMirror 6); Vite is not used at run time.

- **The preview is the deck page itself**: an iframe on the right loads `/?embed=app` (one rendering path). With `embed=app` the renderer does not show the warning overlay, live-reload itself or sync windows (the editor controls those)
  - Each rebuild (SSE `build`) reloads with **double buffering**: a new iframe loads invisibly and replaces the old one when `slider.ready` resolves (no flicker). The position (slide, step) carries over
- **Saving writes files through the server** (`PUT /@file`). Writes go through the same path as an external editor: watcher → recompile → `build` / `reload` (there is no path that compiles the unsaved buffer directly)
  - Autosave (on by default, 350ms after typing stops); `⌘S` saves immediately. With autosave off, `⌘S` / the save button save
  - Optimistic locking: each file remembers its on-disk version (SHA-1 of the contents) and sends it on save; the server answers 409 on mismatch
  - **Changes from an external editor**: open files listed in `build.changed` are re-fetched. Without unsaved edits the buffer is updated (as a single-range replacement, keeping the cursor and undo); with unsaved edits the file becomes "conflicted" and a banner offers "load from disk / overwrite with the editor's contents" (no autosave until chosen)
  - Only **the deck's dependency files (`files`) under the deck dir and local theme dirs, of type md / yaml / css etc.** can be written. Not built-in themes, built-in components or plugins. A Host header other than localhost / the bind host gets 403 (against DNS rebinding; cross-origin PUTs are stopped by the CORS preflight)
- **Source jump** (`data-src`, §8.2)
  - Clicking the preview → the file and line of the nearest `[data-src]` (opening a tab for another file)
  - Moving the cursor → `goto(…, last step)` to the slide of the element with the largest `data-src` line ≤ the cursor line in that file. On the same line, the later one in document order (the section slide itself rather than a table of contents inserted before it)
  - When keys in the preview change the slide, the cursor moves if that slide's source is the open file (tabs are not switched)
- **The problem panel and the editor's diagnostics are the same list**: compile diagnostics (`diagnostics` of `/@deck.json`) + render warnings (the preview's `ready()`; the line is the slide's source). Shown as CodeMirror lint markers; clicking a panel row goes to the file and line and to the slide
- **Completion** (from the compile result's `vocabulary`): directive names after `::` / `:::` at the start of a line (reserved, plugins, components; `:::` also offers the slot names of the slide's layout), attribute names and values inside `{` (`::slide`'s layout / params / tokens, the engine containers' attributes, plugins' `attributes`, components' params, files for `::include{src=}`), paragraph styles after ` {.`, character styles after ` :x`
  - `:::box` and the image shorthand (`![](…){`, not `{.` / `{#`) offer the box attributes (§2.4) with values: anchors, `frame` = `content` / `slide` / `slot:<slot of the slide's layout>`, `target` = those slots, `style` = the theme's `box-styles` (`vocabulary.boxStyles`; `stepStyles` likewise for `:::steps{style}` and `step-style`, `slideStyles` for `::slide{style}`). Names that cannot combine with what is already written are left out: `shape` only after `wrap`, `target` / `gap` only after `reserve` or `wrap`, no `reserve` / `x` / `col` / `row` / `frame` next to `wrap`, no `frame` next to `col` / `row` and the reverse. Leaving them out rather than marking them: the popup is the place to learn what applies; writing one anyway still gives the compile warning
  - **Help**: the engine's directives and attributes carry a one-line description (`complete.ts`, kept next to the completion lists; English, like the warnings), shown as the completion's info and as a hover tooltip on a directive or attribute name (on a value when the value has its own description, e.g. `fit=shrink`). Plugin attributes have none yet (`DirectiveSpec.attributes` holds only values)
    - Rejected: generating the help from design.md (prose for maintainers, not a reference for writers); a separate help panel (hovering where the attribute is written needs no extra UI)
- Editor display: frontmatter in the meta color; directives, attribute blocks and `{{variables}}` highlighted; a band on `---` slide separator lines
  - **Directive names are colored by what they resolve to** (`directiveCategory` in `complete.ts`, from the last build's vocabulary, following the compiler's order and kinds, §2.2): structure (`slide`, `include`, `notes`), engine containers (`box`, `block`, `cols`, `grid`, `swap`, `steps`, `step`), slots, components, plugin directives, char styles; anything else (including a reserved name written as the wrong kind) is gray with a wavy underline. Before the first build names keep the plain directive color
    - Why: every directive is the same syntax and only the name says whether it is a slot, a component or a plugin; the source gave no hint, and a misspelled or wrong-kind name looked the same as a valid one until the warning arrived
    - Rejected: a `doctor --explain` listing (the question comes up while writing, not while checking); distinct syntax per category (more syntax, breaks decks; remark-directive is the common form other tools read)
- Parsing **stays on the dev server** (no Web Worker): recompiling the demo (19 slides) takes 15–35ms, and most of the ≈580ms from keystroke to preview swap is the autosave delay (350ms) and repainting the page
- Presenter view: a separate window synced over BroadcastChannel (current and next slide, notes, timer). Can be opened from the GUI toolbar
  - **Implemented in the renderer in M5** (not waiting for the GUI): `p` in the presentation opens `?mode=presenter` in a new window. Same page, same renderer: the stage goes into a frame on the left; on the right a preview of the "next position" (the next step of the same slide or step 0 of the next slide; a clone of the rendered slide) and the notes (`+` / `-` for font size, localStorage); at the bottom the slide number, step, elapsed time (click to pause, `r` to reset, kept across live reloads in sessionStorage) and a clock
  - Dev's live reload also works in the presenter view (without the warning overlay)
- **Dragging and resizing placed boxes** (placement is hard to decide without seeing the empty space, so the GUI is the main path for it). `packages/app/src/boxdrag.ts` (DOM, on the preview's document) + `boxedit.ts` (pure: attribute blocks, coordinates, snapping)
  - Only boxes whose `data-src` line holds their attribute block can be edited: `:::box{…}` or the image shorthand `![](…){…}`. A box from a component (its attributes live in a template) shows a dashed, handle-less selection
  - A press selects the box (and still jumps to the source); moving 3 screen px starts a drag. The element moves live with inline styles; on release the editor rewrites the attribute block (one replacement, undoable with ⌘Z) and the normal save → rebuild → reload path follows. The selection survives the reload (found again by `data-src`)
  - Free boxes: smart guides snap the moving edges (or edges and center) to the slide, the content area, slots, grid lines and other boxes' edges and centers (6 screen px). Values are written for the box's own `anchor` and frame (the frame is measured with a probe element in the same grid area): logical px rounded to 8px, or `%` (0.5% steps) when the value was written in `%`; snapped values are written exactly. A value that did not move is kept as written. Alt disables snapping; Escape cancels
  - Resizing: edges and corners. `n` / `s` set `h`; without `h` the height follows the content, so corners only change `w`. A media box without `h` keeps its aspect ratio (no `n` / `s` handles)
  - Grid boxes (`col` / `row`) snap to cells and keep their span when moved; resizing vertically gives `row` an end (the box then fills the cells). An axis the box does not specify (`col` without `row`) stays unspecified
  - `wrap` boxes: only `y` is free (8px steps); the side (`wrap=left|right`) follows the half of the slot the box's center is over. Width / height handles on the sides and bottom
  - Rejected: writing every value in px (a deck that chose `%` for aspect-ratio independence would lose it); editing the compiled HTML and mapping back (the attribute block is the single source)
  - Not yet: keyboard nudging, multiple selection, reordering inside flow containers (dragging = swapping source order, once flow containers exist)
- **Steps** (from the step map, §2.6; refreshed on every build, so they follow typing): a **step gutter** left of the line numbers puts chips on the lines that act at a step (`+2` appears, `−3` hidden again, `→2` swap layer, `*1` code highlight, `✎1` notes part; the tooltip lists the events). A **step bar** under the preview has one tick per position of the current slide (current one filled, a step where nothing changes dashed, `✎` where a notes part starts) and the events of the current step. Hovering a chip or tick shows that step in the preview with its elements outlined (and goes back on leaving); clicking goes there (a tick also moves the cursor to the step's first source line)
  - **Event list** (toggled with "events" on the step bar, remembered): the current slide's step map as `slider steps` prints it — one group per step with its events (mark, name, source line) and "nothing changes on the slide" for empty steps. Hovering a group previews that step like a tick; clicking a row goes to the step and its source line. The current step's group is marked and kept in view
  - The gutter's markers are mapped through edits until the next build replaces them, so they stay on their lines while typing
- Future: completion from the zod schemas (plugin options, themes), incremental rendering
- If it ever becomes a desktop app: Electron (to stay on Chromium; Tauri renders with WebKit and differs)

---

## 10. Tech stack

| Purpose | Choice |
|---|---|
| Language | TypeScript |
| Runtime | Node.js LTS |
| Package management | pnpm workspaces |
| Build, dev server | Vite |
| Markdown | unified, remark-parse, remark-gfm, remark-frontmatter, remark-directive, remark-math, remark-rehype |
| YAML / schema | yaml, zod |
| Math | KaTeX |
| Highlighting | Shiki |
| Headless browser | Playwright (Chromium) |
| PPTX | pptxgenjs |
| File watching | chokidar |
| Diagrams (text notation) | Mermaid (UMD bundle in the browser) |
| Font checks | fontkit |
| CLI | commander or citty |
| Editor (GUI) | CodeMirror 6 + Preact |
| Tests | Vitest + Playwright (visual regression) |

### 10.1 Repository layout

```
slider/
  package.json
  pnpm-workspace.yaml
  tsconfig.base.json
  packages/
    core/              # parse → AST → deck context → components → hast (no DOM)
    renderer/          # DOM, fit, steps, scale, ready (browser bundle)
    cli/               # dev / build / export / doctor / styleguide / init / setup (templates/ holds the scaffold and the AI skill)
    app/               # GUI editor (Preact + CodeMirror, served by the dev server at /@app/)
    plugin-math/       # @slider/plugin-math (KaTeX)
    plugin-highlight/  # @slider/plugin-highlight (Shiki)
    plugin-diagram/
    plugin-mermaid/    # @slider/plugin-mermaid (Mermaid rendered in the browser)
  themes/
    minimal/           # built-in theme (workspace package @slider/theme-minimal)
  examples/
    demo.md            # golden deck with math, CJK text, fit, images and diagrams
  scripts/             # pack.mjs / smoke.mjs / version.mjs (release)
  README.md / README.ja.md / HACKING.md / CHANGELOG.md / LICENSE
  docs/                # design.md, themes.md, plugins.md, distribution.md, releasing.md
```

---

## 11. Milestones

1. **M1 Minimal pipeline**: core (parsing, slide splitting, slots) + renderer (scale, fit, ready) + minimal theme + `slider export --pdf --png`
2. **M2 dev and preview**: `slider dev`, live reload, warning overlay
3. **M3 Plugin API**: math and highlight as plugins
4. **M4 Reuse**: include, deck context, components, insert, agenda
5. **M5 Steps and presenter view**
6. **M6 Diagram templates**: process / cards / matrix / cycle / hierarchy (done)
7. **M7 GUI editor**: CodeMirror, source jump, completion (done)
8. **M8** Mermaid, PPTX, `--bake-fit`, `doctor`, theme style guide (done)

---

## 12. Open questions

- The exact specification of the paragraph attribute syntax `{.lead}` (how far the remark plugin goes)
- Theme search path (besides the deck-local `./themes/` and built-ins, a `~/.slider/themes`?)
- Types for component params (string only as of M4)
- A fit strategy for tables
