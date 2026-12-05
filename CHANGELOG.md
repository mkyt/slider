# Changelog

User-visible changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/) (before 1.0.0, minor versions may break compatibility; the plugin API in particular is provisional).

Specification: [docs/design.md](docs/design.md). Release procedure: [docs/releasing.md](docs/releasing.md).

## [Unreleased]

### Changed

- **A figure takes the height left in the slot, and the text keeps its size.** A paragraph of one image (directly in a slot, in a `:::block`, or in a `cols` / `grid` / `swap` cell) shrinks to fit under and beside the other blocks, keeping its aspect ratio, down to the new token `figure-min-height` (default `4em`). Before, a large figure made fit shrink the whole slot, often to 0.5 with unreadable captions, or overflow. Figures in list items, slots with a `wrap` box, placed boxes and boxes with `h` keep their size
- **`~x~` is subscript, not strikethrough.** Strikethrough needs two tildes (`~~x~~`), as GFM's spec writes it. A deck that used a single tilde for strikethrough changes
- **minimal: `*italic*` is slanted** in Latin and Greek text (Source Sans 3 Italic, the design Noto Sans JP's Latin letters come from; code in JetBrains Mono Italic). It used to stay upright without a warning. Japanese text stays upright
- **A paragraph of only `$$…$$` on one line is display math** (centered, full size), as on GitHub and in Marp. It used to render as small inline math without a warning
- **`slider init` Makefile: `make dev` opens the GUI editor, `make show` the slideshow.** Before, `make dev` was the slideshow and `make edit` the editor; `edit` is gone. Existing deck projects keep their Makefile
- **Line breaks inside a paragraph are kept** (`breaks: true` is the default): each line of a paragraph is a line on the slide, as in Marp. Before, lines were joined as in CommonMark, which in Japanese left a visible space at every line end. `breaks: false` in the frontmatter restores the old behavior
- **`:::box` is only for placing.** A `:::box` without placement attributes (`x y anchor frame col row reserve wrap`) now gives a `box-in-flow` warning (was an info) and is rendered as a `:::block`; write `:::block` for a container in the flow
- **`::include` takes no parameters.** Attributes other than `src` give an `include-attr` warning and are ignored, and `{{name}}` in an included file is an ordinary deck variable. Use a component (`components/<name>.md`) for a reusable part with parameters
- **A reserved name written as the wrong kind says how to write it**: `::title`, `:::slide`, `::box`, `:box[…]` and the like give `directive-kind` ("write `:::title … :::/title`") instead of `unknown-directive` / `unknown-char-style`
- **A bare `:::` closes only the innermost open container.** Before, a `:::` meant for an inner `:::box` also closed the `:::step` around it, and the rest of the step silently fell outside (nesting needed `::::step`). Decks that already used longer outer fences mean the same as before

### Added

- **Footnotes at the bottom of the slide**: `text[^smith]` with `[^smith]: Smith J. *Nature* 2020.` anywhere in the deck puts a superscript number in the text and the note at the bottom of the slide, in the space the slots leave for it. Numbers run across the deck in the order of first reference, so a source keeps its number. Before, the notes were drawn inside the slot with a back link, and only on the slide that held the definition. New diagnostics `undefined-footnote` and `duplicate-footnote`
- **`crop=` cuts an image**: `![](fig2.png){crop=0,50,50,0}` shows the top-left quarter (percentages from top, right, bottom, left, as in CSS; 1 to 4 values). The cut part behaves as the whole image: it sizes, shrinks and takes a caption like any figure, and combines with `w` and the other image attributes. Invalid values or `crop` on other content give `block-attrs`
- **minimal: photos to the paper's edge in `media`.** The media slot runs the full height and bleeds to the slide's edges (`side=right` / `left`: that half; `side=full`: the whole slide, with the title and body over it). The title, body and caption share the other half. A lone image covers the slot; write `![](page.png){fit=contain}` to show a document or screenshot whole. minimal also defines `compare` and `statement` (titles fit like `two-col`; headings shrink). New slot key `bleed: true` for themes
- **Slide styles**: `::slide{style=inverse}` gives one slide a named look from the theme's new `slide-styles` section (token values such as `color-bg` / `color-fg`, or CSS). `minimal` ships `inverse` (dark), `accent` (accent-colored background) and `on-photo` (for `bg=photo.jpg`: the photo dimmed, white text). Before, a dark or photo slide needed four token overrides and text on a photo could not be made readable. Unknown names give `unknown-slide-style`. `slider styleguide` shows each slide style
- **Token `bg-dim`**: a color laid over the slide background under the content (`::slide{bg=city.jpg bg-dim="rgb(0 0 0 / 0.5)"}`), to dim a background photo. Default `transparent`
- **Figure captions from the alt text**: an image on its own line with alt text (`![Conductivity, Li~2~MnO~3~](fig.svg)`) becomes a figure with that text as its caption below, keeping its markup and taking the theme's `caption` paragraph style. Captioned figures are counted with the CSS counter `figure` for themes that number them. An image without alt text has no caption
- **Themes can build on another theme**: `extends: minimal` in `theme.yaml` merges this theme onto the base — tokens and styles by name, layouts slot by slot, fonts, stylesheets and components added — so a theme writes only what differs. `slider init --theme <name>` now creates such a theme instead of a copy of minimal. A missing base or a cycle gives `theme-extends`
- **Centering figures**: `![](f.svg){align=center}` (`left` / `center` / `right`, also with `w`), `align=` on a `:::block` (the block itself and its figures) and on flow containers (now also their figures), and the token `figure-align` for a slide (`::slide{figure-align=center}`), the deck (`tokens:`) or a theme
- **Subscript `~x~` and superscript `^x^`** (as in Pandoc): `H~2~O`, `10^-3^ S/cm`, `Author^1,2^`. No spaces inside; a lone `~` or `^` stays text
- **`unicode-range` for font files in a theme** (`fonts: - { family, src, style, unicode-range }`): the face is used only for those characters, so a theme can add italics (or other glyphs) to a family that lacks them
- **`slider mcp`: an MCP server for AI agents** (stdio). Tools: `deck_outline` (every slide with its title, layout, steps and file lines), `read_slide` (one slide's Markdown, lines and problems), `render_slide` (a PNG of a slide or of each step, with its overflow and font warnings), `list_steps`, `check_deck` (`slider doctor`), `deck_vocabulary` (the layouts, slots, styles, components and directives the deck can use) and `get_guide` (the AI writing skill, also as resources). The server changes no files: agents edit the deck with their own tools. Paths stay inside `--root`. Setup for Claude Code, Claude Desktop, Cursor and Codex in [docs/mcp.md](docs/mcp.md)
- **`SlideOutput.span`**: the source lines each slide is written in (file, first and last line), in the compile result

- **Language reference** (`docs/language.md`): the specification of the deck language ordered by layer — syntax, name resolution, the engine's vocabulary, the layout contract, names from themes, plugins and the deck, the step and placement models — with every diagnostic code in an appendix. `docs/design.md` now keeps the architecture and the reasons behind decisions; the AI writing skill's `reference.md` follows the same structure
- **`directive-position`**: a slot or `notes` container inside another container (read only at the top level of a slide) says so; it used to give a `directive-kind` warning that asked for the form already written. A nested `::slide` gives `slide-directive-position`
- **Template warnings**: `{{…}}` in an attribute value or a link / image URL, where it is not replaced, gives `template-attr`; `{{#each}}` / `{{#if}}` left in the deck text (they work only in component templates) gives `template-block`; the label of a container component call (`:::name[label]`, not used) gives `component-label`
- **Directive names are colored by kind in the editor**: structure (`slide` `include` `notes`), engine containers, slots, components, plugin directives and char styles each get a color; unknown names (including a reserved name written as the wrong kind) are gray with a wavy underline
- **Editor completion and help for containers**: `:::box` and the image shorthand `![](…){…}` complete their attributes (`x y w h anchor frame col row z fit style reserve wrap gap shape target overlap`) and values (anchors, `slot:<name>` frames and targets from the slide's layout, the theme's box styles), leaving out the ones that do not combine with what is already written (`shape` only with `wrap`, no `x` / `reserve` next to `wrap`, …). `:::block`, `:::cols`, `:::grid`, `:::swap`, `:::steps` / `:::step` (with the theme's step styles) and `::slide` get the same. Each attribute and directive has a short description in the completion popup, and hovering a directive or attribute name in the editor shows it. Tooltips in the editor now use the dark theme
- **Master elements take a size**: `w` / `h` (logical px) in a theme's `master.elements` give a fixed-size band whose one line of text is centered vertically. An element with a size is drawn even when its text is empty, so a footer segment showing `{{section.title}}` stays on slides before the first section
- **`slider steps deck.md`** lists what happens at each step of each slide — `+` appears, `-` hidden again (`until`), `→` swap layer, `*` code highlight, `✎` notes part — with a short name of the element and its source line. `--range`, `--all`, `--json`; no browser needed. New checks: `step-empty` (a step where nothing changes, e.g. an `at=` that skips a number), `note-step` (a notes marker past the last step) and the info `swap-follow` (a swap that changes only after every other step). The compile result has the map as `SlideOutput.stepEvents`. `slider init`'s Makefile gets `make steps`
- **Steps in the editor**: a step gutter marks the lines that act at a step, and a step bar under the preview shows the current slide's steps. An "events" toggle on the bar opens the slide's event list (each step with its events and source lines, empty steps flagged). Hovering a mark, tick or step of the list shows that step with its elements outlined; clicking goes there (and to the source line). All of it updates on every rebuild while you type
- **Flow containers** divide the inside of a slot without coordinates, and fit shrinks them with the slot: `:::cols{ratio=2:1}` (columns), `:::grid{cols=3}` (equal cells in rows) and `:::swap` (layers in one place, one shown at a time: the first from the start, each next one at the next step, replacing the previous; `at=n` makes the second layer follow a `:::steps` list). Cells are the items of a single list, otherwise each block. Common attributes: `gap=s|m|l|<px>`, `valign`, `align`; `steps` on cols / grid reveals the cells one by one. Warnings: `cols-count` (ratio and cells differ), `flow-images` (several images in one paragraph form one cell; write them as a list), `swap-layers`, `swap-order`, `flow-attr`
- **`:::block`**: the container in the flow (a column or card of several blocks, a framed note with `style=`). `:::box` is for placing; placement attributes on a block give a `block` warning, and a `:::box` without placement attributes (which still works) gives the info `box-in-flow`
- **Step states and step styles**: stepped elements get `.step-past` and `.step-current` while presenting, and themes give them a look with `step-styles` (`.ss-<name>`). Pick one with `:::steps{style=dim}`, `::slide{step-style=focus}` or frontmatter `step-style: dim`; `minimal` ships `dim` (fade past steps), `highlight` (accent on the current one) and `focus` (both). One-page-per-slide views (overview, default export) are not dimmed. Unknown names give `unknown-step-style`
- **`until=n`** on `:::steps` / `:::step` hides the content again from step n on (`:::step{until=3}` alone is shown from the start). Problems give `step-until`
- **Step markers in notes**: in `:::notes`, a paragraph or bullet starting with `[step]` / `[step:n]` belongs to that step; the presenter view highlights the current part, dims the past and scrolls to it. Markers are removed from the exported notes
- **More export outputs**: `--handout` writes an A4 PDF with each slide and its speaker notes below it (`<deck>-handout.pdf`), `--notes` writes the speaker notes as Markdown (`<deck>-notes.md`; needs no browser on its own), and `--range 1,6-8` limits any export to some slides (numbers as presented). PDFs get **bookmarks** that follow the sections and slide titles (`--no-outline` to leave them out). `slider init`'s Makefile gets `make handout` and `make notes`
- PPTX notes: the text of a loose list item stays on its bullet's line
- **Code line highlights**: ` ```ts {2,4-5} ` highlights lines and dims the rest; ` ```ts {2-3|5|all} ` moves the highlight one step per `|` on the slide's step timeline (`at=3` sets the step of the first change), as in Marp and Slidev. ` ```ts {lines=true} ` shows line numbers, `start=12` starts them at 12. Problems give `code-attr` warnings
- **Presentation controls**: `o` / Esc opens an overview of all slides (arrows and Enter or a click to jump, Esc to go back), `g` goes to a slide number, `slide.step` or slide id, `f` toggles fullscreen, `b` / `.` blacks out the screen (also from the presenter view, which then shows a badge), and a swipe moves to the next / previous step on touch screens. The keys match Marp, Slidev and reveal.js
- **Placing figures with `:::box`**: `:::box{x=1120 y=360 w=640}` places its content (typically one image, which then fills the box) anywhere on the slide in logical px or `%`, outside slot assignment. `anchor` (`top-left` … `bottom-right`, `center`), `frame` (`content` / `slide` / `slot:<name>`), grid cells (`col=8..12 row=2..5`), `z` (negative = behind the text), `h` with `fit=shrink` (text) or `fit=contain|cover|fill` (an image)
- **Text and figures**: `reserve=left|right|top|bottom` pads the overlapped slot so text clears the box; `wrap=left|right` floats the box into the slot's text (`y`, `gap`, `shape=alpha|circle|ellipse|polygon(…)`, `target`)
- **Overlap detection**: a placed box over slot text gives a `box-overlap` render warning (red outline in the preview); `overlap=allow` for intentional stamps. Also `box-outside` and `box-overflow`
- **`:::box` without placement** is a block container in the flow; `style=<name>` picks a theme box style. Themes get a `box-styles` section (`.bs-<name>`); `minimal` ships `callout`, `card`, `stamp`, `caption`. The style guide shows them
- A placed box inside `:::step` appears at that step
- **Image shorthand**: `![](fig.png){x=1120 y=360 w=640}` — an image alone in its paragraph with box attributes is a box around it (`{w=50%}` alone sizes the image in the flow)
- **Dragging boxes in the editor** (`slider dev --edit`): placed boxes in the preview can be moved and resized; the box's attributes in the source are rewritten (`x y w h` in logical px rounded to 8px, or `%` when written in `%`; grid boxes get `col` / `row`; `wrap` boxes move vertically and switch sides). Smart guides snap to the slide, the content area, slots, grid lines and other boxes (Alt: no snapping, Escape: cancel). The edit is undoable in the editor (⌘Z)
- **`slider doctor --fit-below <scale>`** (e.g. `0.9` or `90%`): lists every slot / box that fit shrank below the scale as `fit-shrunk` notes (slide, title, slot, scale, source line), for evening out text sizes. Without the option, doctor prints a one-line summary when anything was shrunk
- **`::slide{section="Title"}` starts a section at any slide** (not only `layout=section`): it appears in `outline.sections` / `::agenda`, and the following slides get it as `{{section.title}}` (e.g. in the footer). Bare `section` uses the slide's title. Typical use: a repeated table of contents that switches chapters, `::slide{layout=agenda section="Chapter 2"}`
- **`block-attrs` warning**: a trailing `{…}` that looks like attributes but was not read (no space before `{`, or a `:name` inside such as `frame=slot:body` in the image shorthand) is reported with the fix, instead of staying in the text silently
- **Placed slots in themes**: a slot spec takes `x y w h anchor frame` (logical px, as for boxes) to sit anywhere on the slide instead of in grid cells, e.g. a title in a header band of fixed height: `title: { frame: slide, x: 0, y: 0, h: 120 }`
- **Master elements**: `class` adds class names (style one footer part without `:nth-child`), and `content` on a `page-number` sets its format (`"{{slide.number}} / {{slide.total}}"`)
- **Section levels**: `::slide{section="Depression" level=2}` (or `layout=section level=2`) starts a section inside the previous chapter. `outline.sections` / `{{section}}` get `level` and `parent`, `number` counts within the parent, and `state` gets `ancestor` for the chapter that encloses the current section. The built-in `::agenda` puts `data-level` on each item; `minimal` indents level 2 and 3 and keeps the enclosing chapter dark
- **Closing containers by name**: `:::/step` closes the innermost open `:::step`, so containers nest without counting colons and a block keeps working when pasted at another depth (`:::step` … `:::box` … `:::/box` … `:::/step`). This is now the recommended style (skill, README, examples, `slider init` and the style guide use it). Warnings `directive-close-mismatch` (a close that also closes blocks opened inside), `directive-close-stray` (no open block of that name) and `directive-unclosed`. The editor highlights `:::/name`, completes it with the open containers, and completing a container name on an empty line inserts its closing line
- **Installed fonts by name**: `fonts: - { system: "Hiragino UD Sans Rd StdN" }` in theme.yaml uses a font of the machine without bundling it (no absolute paths to font files). The preview, `slider doctor` and export warn `font-system-missing` when the font is not installed; `font-not-bundled` now suggests this form

### Fixed

- An attribute block at the end of an inner line of a paragraph (`3.2× {.kpi}` ⏎ `label {.caption}`) was shown as text without a warning; it now gives `block-attrs` (put a blank line after the line)
- `::slide{…}` after an HTML comment at the start of a slide (`<!-- note -->` then `::slide{layout=title}`) was ignored with `slide-directive-position`, and the slide fell back to `content`. Comments before `::slide` no longer count
- The image shorthand inside a `:::block` (`![](icon.svg){w=96}` in a card) gave a `block-attrs` warning and the size was ignored; it now works as at the top level (sized in the flow, or placed relative to the block)
- A class on a character style (`:accent[x]{.kpi}`) was silently kept: it is now another character style when the theme has one (`:accent[x]{.mark}` → both), otherwise a plain class with an info `unknown-char-style`
- A component's `{{children}}` right after a colon (`Note:{{children}}`) printed an internal marker instead of the content
- `block-attrs` no longer warns about a text directive's attributes at the end of a paragraph (`:accent[x]{.y}`)
- A theme font given as a file (`fonts: - { family, src }`) was always declared `format("woff2")`; the hint now follows the extension (`.otf`, `.ttf`, `.woff`, `.woff2`)
- An image path that differs in case from the file (`img/fig.png` for `img/Fig.png`) now gives an `image-missing` warning on case-insensitive file systems (macOS, Windows), where it used to render fine and then go missing on Linux; `doctor` no longer reports the real file as unused
- **Anchors**: `bottom-center`, `top-center`, `center-left`, `center-right` (and either order, e.g. `left-top`) are accepted as aliases. Before, a theme master element with `anchor: bottom-center` was silently placed bottom-left. An unknown anchor in a theme's `master.elements` now gives a `theme-anchor` warning when the theme is loaded (boxes already warned)
- Image attributes that silently stayed as text now give a `block-attrs` warning: a second attribute block after an image (`![](x.png){w=600} {.lead}`; a paragraph takes one block, at its end), image shorthands on consecutive lines (one paragraph; put a blank line between them), and box attributes (`x`, `w`, `reserve` …) at the end of a paragraph that is not a lone image
- A layout or slot under a theme's `layouts:` that the engine does not know (a misspelled `two-columns`, or an attempt at a new layout) was silently ignored; it now gives a `theme-layout` warning when the theme is loaded. Layout kinds and slot names stay fixed by the engine

## [0.1.1] - 2026-11-29

### Changed

- Releases are published from GitHub Actions with npm trusted publishing; the package carries npm provenance (a signed link to the source commit and workflow)

## [0.1.0] - 2026-11-29

The first public release.

### Added

- **Syntax**: Markdown (CommonMark + GFM) + YAML frontmatter + remark-directive. `---` breaks slides; `::slide{layout=…}`, slots (`:::left` etc.), paragraph styles `{.lead}`, character styles `:accent[…]`, speaker notes, `{{variables}}`
- **Layouts**: `title` / `section` / `content` / `two-col` / `compare` / `media` / `statement` / `agenda` / `blank`
- **Themes**: YAML (tokens, paragraph / character styles, master elements, slot placement) + CSS. Built-in theme `minimal` (bundles Noto Sans JP and JetBrains Mono)
- **Shrink on overflow (fit)**: overflowing slots are scaled down; `min-scale`, `fit-group`
- **Step-by-step reveal**: `:::steps` / `:::step`, `steps` on diagrams, export with `--steps=all`
- **Reuse**: `::include`, components (logic-less Markdown templates), insert rules (`insert:`), the built-in `::agenda` (table of contents)
- **Plugins** (provisional API): math (KaTeX), code highlighting (Shiki), diagram templates (`:::diagram` with process / cards / matrix / cycle / hierarchy), Mermaid. Deck-local plugins (`plugins: [./x.mjs]`); `definePlugin` and friends can be imported from the package
- **Commands**
  - `slider dev`: preview (live reload, warning overlay), presenter view (`p`), editor (`--edit`)
  - `slider export`: PDF / PNG / PPTX (images + speaker notes)
  - `slider build`: static HTML (`--bake-fit` embeds the fit scales)
  - `slider doctor`: checks (render warnings, missing glyphs, remote images, unused files)
  - `slider styleguide`: a deck showing everything a theme styles
  - `slider init`: deck project scaffold (Makefile, `AGENTS.md` and an AI writing skill, local theme, example plugin)
  - `slider setup`: downloads the Chromium used for export
  - `slider --version`
- **Documentation**: README, writing themes and plugins, an AI writing skill (`.agents/skills/slider-deck`)

### Notes

- Export needs Chromium: run `slider setup` once, or use an installed Chrome with `--browser chrome`
- Node.js 22 or later
