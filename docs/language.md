# slider language reference

This document is the specification of the deck language: which text is syntax, which names exist, who defines each name, what each name means, and in what order the text is processed. It is organized by **layer**, from the syntax, which never changes, to names that a theme, a plugin or the deck itself defines.

The reasons behind the rules (and the alternatives that were rejected) are in [design.md](design.md), which also covers the architecture: renderer, export, GUI. Writing themes and plugins is in [themes.md](themes.md) and [plugins.md](plugins.md).

---

## 0. Conventions

- Grammar is written in EBNF. `SP` is one or more spaces or tabs, `EOL` the end of a line, `ident` a name (`[A-Za-z][A-Za-z0-9_-]*`), `int≥1` a positive integer
- **Error**: the input cannot be interpreted. Export and `slider doctor` fail; the part concerned is left out
- **Warning** / **info**: the input is interpreted with a fallback and rendering continues. A warning means the deck probably does not do what was meant; an info is a note
- Every diagnostic has a code (`directive-kind`); Appendix A lists them all. They are reported by `slider doctor`, the dev overlay, the editor and export logs
- *Fixed* names are defined by the engine (`@slider/core` and the renderer) and mean the same in every deck, theme and plugin
- Flags: in directive attributes a bare key is the empty string (`{hidden}`), and `false` / `"false"` turn a flag off (`footer=false`)

---

## 1. Overview

A deck is **GFM Markdown with YAML frontmatter**, plus three syntactic additions:

| | Form | |
|---|---|---|
| **D. Directives** | `:name[label]{attrs}` · `::name[label]{attrs}` · `:::name{attrs} … :::/name` | §2.3 |
| **A. Attribute blocks** | `Paragraph {.lead}` · `![](f.png){x=1120}` · ```` ```ts {2-3\|5} ```` | §2.4 |
| **T. Template expressions** | `{{name}}` · in components also `{{#each}}` `{{#if}}` `{{children}}` | §2.5 |

Everything else slider does is a **reinterpretation of standard Markdown** (a root-level `---` separates slides, the first heading is the title; §2.2). There are no other new tokens.

**The meaning of a directive is decided by its kind and its name.** The kind is the number of colons (text / leaf / container) and decides what the directive can hold. The name decides what it does, and names are looked up in a fixed order of **layers** (§4):

| Layer | Defines | Varies by | |
|---|---|---|---|
| 0. Syntax | D / A / T and the reinterpretation of Markdown | — (fixed) | §2 |
| 1. Engine vocabulary | reserved directives and their attributes, slide settings, frontmatter keys, code block attributes | — (fixed) | §5 |
| 2. Layout contract | layouts, their slots and parameters, the default slot | — (fixed; the look is the theme's) | §6 |
| 3. Theme | named styles (paragraph, character, box, step), tokens, theme components, master elements | theme | §7 |
| 4. Plugins | extra syntax, directives of a declared kind, ownership of Markdown nodes (code blocks, math) | enabled plugins | §8 |
| 5. Deck | components, the deck context read by `{{…}}`, insert rules | deck | §9 |

Two models cut across the layers: **when** an element is visible (steps, §10.1) and **where** it goes (slot, flow or placement, §10.2). The order in which everything is applied is the processing model (§3).

The principle behind the layers: *structure in the text, looks in the theme*. A deck refers to layouts, slots and styles by name and contains no colors, sizes or fonts. A theme defines what the names look like but cannot add layouts or slots, so a deck reads the same under any theme.

---

## 2. Syntax (layer 0)

### 2.1 Base language

CommonMark + GFM (tables, task lists, strikethrough, autolinks, footnotes), parsed with remark. Plugins may add syntax (plugin-math adds `$…$` and `$$…$$`, §8.2). Raw HTML, including `<style>`, is allowed as an escape hatch.

Subscript and superscript, as in Pandoc:

```ebnf
subscript   = "~" script-text "~" ;      (* H~2~O  → H<sub>2</sub>O  *)
superscript = "^" script-text "^" ;      (* 10^-3^ → 10<sup>-3</sup> *)
script-text = char { char } ;            (* no space or line break, no markup; "\" escapes punctuation and space *)
```

- Strikethrough takes two tildes only (`~~gone~~`); a single `~x~` is subscript
- A marker without a closing one on the same word is text (`~10 min`, `x^2`, `a ~b c~`). Write `\~` / `\^` for a literal marker before a word that would close it
- Not read inside code, math and footnote references (`[^1]`)

### 2.2 Document structure and reinterpreted Markdown

```ebnf
deck        = [ frontmatter ] slide { separator slide } ;
frontmatter = "---" EOL yaml "---" EOL ;     (* the root file only *)
separator   = blank-line "---" EOL ;         (* a thematic break directly under the root *)
```

| Markdown | Meaning in slider |
|---|---|
| frontmatter | deck settings (§5.1). An included file with frontmatter is an error (`include-frontmatter`) |
| `---` directly under the root | slide separator. Only `---` in the source counts (`***` and `___` are ordinary thematic breaks). Without a blank line before it, CommonMark reads the line above as a setext heading (`setext-heading`) |
| a line break inside a paragraph | a line break on the slide (`breaks: true`, the default). `breaks: false` gives CommonMark (lines are joined) |
| the first heading of a slide | goes to the `title` slot unless `:::title` is given (§6.2) |
| `[step]` / `[step:n]` at the start of a paragraph or list item inside `:::notes` | starts the notes part for that step (§10.1) |
| link reference definitions | per deck; an undefined reference gives `undefined-reference`, an unused definition `unused-definition` (info) |
| footnotes `text[^id]` + `[^id]: note` | the definition may be anywhere in the deck. A reference is a superscript number (`sup.footnote-ref`), numbered across the deck in the order of first reference (the same note keeps its number); adjacent marks are separated by a comma. Each slide lists the notes it refers to at the bottom of the content area (`.slide-footnotes`, a placed box with `reserve=bottom`: the slots above end before it). References in speaker notes get the number only. Undefined: `undefined-footnote` (the text stays); defined twice: `duplicate-footnote` (the first is used); never referenced: `unused-definition` (info). A definition must be in the same file as its first reference (GFM reads `[^id]` only when the file defines it) |

### 2.3 Directives (D)

```ebnf
text-directive      = ":"  name [ label ] [ attrs ] ;                  (* inline *)
leaf-directive      = "::" name [ label ] [ attrs ] EOL ;              (* one block line *)
container-directive = open-fence { block } close-fence ;               (* holds blocks *)
open-fence          = ":::" { ":" } name [ label ] [ attrs ] EOL ;
close-fence         = ":::" { ":" } [ "/" name ] EOL ;
label               = "[" { inline } "]" ;
attrs               = "{" [ attr { SP attr } ] "}" ;
attr                = "." ident | "#" ident | key [ "=" value ] ;      (* no value = "" *)
value               = bare | '"' chars '"' | "'" chars "'" ;
```

- **Kind**: `:` = text, `::` = leaf, `:::` or more = container. Extra colons mean nothing
- **Closing**. slider pairs fences with a stack, replacing remark-directive's pairing by fence length:
  - `:::/name` closes the innermost open `name`. Containers opened inside it are closed there too (`directive-close-mismatch`)
  - a bare `:::` closes the innermost open container (explicit fence lengths, `::::step` around `:::box`, still work)
  - a `:::/name` with no open `name` is ignored (`directive-close-stray`); a container still open at the end of a file runs to the end (`directive-unclosed`)
  - lines inside code, math, HTML and frontmatter are never fences. Each included file is paired on its own
- **A text directive without label and attributes** (`:name`) is not a directive: it stays the text `:name` (so `Note:This` is plain text)

### 2.4 Attribute blocks (A)

Four carriers share one token grammar:

```ebnf
attr-block = "{" token { SP token } "}" ;
token      = "." ident | "#" ident | key "=" value | "upscale" ;
```

| Carrier | Attaches to | Example | Position rule |
|---|---|---|---|
| A1 paragraph / heading | the element | `Key point {.lead}` · `# Title {#intro}` | the **end** of the paragraph, one block, after a space (none needed right after an image or link). It may stand alone on the next line |
| A2 list item | the `<li>` | `- Item {data-state=done}` | the end of the item's **first paragraph** |
| A3 image shorthand | a placed box around the image (§5.5) | `![](f.png){x=1120 w=640 reserve=right}` | the paragraph is **one image** and the block holds a box attribute (`style=` alone too: an in-flow box with that box style). `{.c}` / `{#i}` / `align=` / `crop=` / `upscale` alone stay A1 (a figure, §5.9) |
| A4 code block | the `<pre>` and the highlight | ```` ```ts {2-3\|5 at=3 lines=true} ```` | the info string after the language (§5.7) |

What A1 / A2 tokens mean is in §5.8. A trailing `{…}` that looks like attributes (`.x`, `#x`, `key=` or `upscale` inside) but was not read gives `block-attrs`, with the reason: no space before `{`; a second block in the paragraph; a `:name` inside (remark-directive has already read it as a text directive); box attributes on a paragraph that is not a lone image.

### 2.5 Template expressions (T)

```ebnf
var   = "{{" path "}}" ;                     path = ident { "." ident } ;
block = "{{#each " path "}}" … "{{/each}}"
      | "{{#if " path "}}" … [ "{{else}}" … ] "{{/if}}"
      | "{{children}}" ;
```

- `var` is replaced in **text**: deck text, included files, insert bodies, component templates, theme master elements and slot `content`. It is not replaced in attribute values, URLs or code; there it stays as written (`template-attr` warns, except in code)
- `block` exists only in component templates (§9.1). In the deck text it stays as written with `template-block`
- A path names a field of the deck context (§9.2), or a parameter or `each` item inside a component (§9.1). An undefined path is the empty string with `template-missing`
- Values are inserted as text: Markdown in a value is not interpreted. A `Date` prints as `YYYY-MM-DD`

---

## 3. Processing model

The compile applies the language in this order. A feature can see only what earlier stages produced; this decides, for example, that a component can produce a title (P8 is before P12) but not a section title (P7 is before P8).

| # | Stage | Input → output | Language features |
|---|---|---|---|
| P0 | read the frontmatter | text → settings | theme, plugins (= extra syntax), `size`, `grid`, `breaks`, `lang` |
| P1 | pair fences | text → text | §2.3 closing rules (rewrites fence lengths; line numbers do not change) |
| P2 | parse | text → syntax tree | remark + GFM + directives + plugin syntax + attribute blocks A1–A2 |
| P3 | expand includes | tree → tree | `::include` (included files go through P1–P2 on their own) |
| P4 | split slides | tree → slides | root-level `---` |
| P5 | slide settings | slide → settings | the leading `::slide` |
| P6 | insert rules | slides → slides | frontmatter `insert:` |
| P7 | outline | slides → deck context | `section`, `level`, `toc` (titles from before component expansion) |
| — | *per slide from here* | | |
| P8 | expand components | tree → tree | component calls (§9.1); the result is parsed again |
| P9 | flow | tree → tree | `block` / `cols` / `grid` / `swap` cells, `box` without placement |
| P10 | number steps | tree → tree | step producers (§10.1) |
| P11 | take out placed boxes | tree → tree + boxes | `:::box` with placement, the image shorthand A3 |
| P12 | assign slots | tree → slots + notes | §6.2, `notes` |
| P13 | convert to HTML | slots → HTML | plugin transforms, styles, `{{var}}`, URLs |
| P14 | theme CSS | theme → CSS | `.ps-` `.cs-` `.bs-` `.ss-`, tokens, layouts |
| P15 | render (browser) | HTML → slides | fit, box layout, step states, plugin clients, render diagnostics |

### 3.1 Substitution mechanisms

Three mechanisms put text from elsewhere into a slide. They differ in when they run and how they substitute:

| | Insert rules | Components | `{{var}}` |
|---|---|---|---|
| Written as | frontmatter `insert:` | `:::name{p=v} … :::/name` · `::name[…]` · `:name[…]` | `{{title}}` · `{{section.title}}` |
| Stage | P6 | P8 | P13 |
| Unit | a slide | blocks or inline content | a string in text |
| Substitutes into | — (inserts whole slides) | the template **text**, which is then parsed | text nodes only (not attributes, URLs or code) |
| Names | — | parameters, `each` items, deck context | deck context |
| Control | `before` / `after` × `layout` / `id` | `each`, `if`, `children` | none |

Includes (P3) insert a file without substitution: `{{…}}` in an included file is ordinary deck text, replaced at P13.

---

## 4. Name resolution

A directive's meaning is decided by **(kind, name)**. Resolution tries the rows below **in order**; the first match wins.

### 4.1 Container and leaf directives

| # | Layer | Names | Kind | Stage | Meaning |
|---|---|---|---|---|---|
| 1 | engine: structure | `include` | leaf | P3 | insert a file (§5.3) |
| | | `slide` | leaf | P5 | slide settings; only as the first block of a slide (§5.2) |
| | | `notes` | leaf, container | P12 | speaker notes (§5.3) |
| 2 | engine: flow, placement, steps | `block` | container | P9 | a container in the flow (§5.4) |
| | | `cols` `grid` `swap` | container | P9 | flow containers (§5.4) |
| | | `box` | container | P11 | a placed box (§5.5) |
| | | `steps` `step` | container | P10 | steps (§5.6) |
| 3 | layout contract: slots | `title` `subtitle` `meta` `body` `left` `right` `left-head` `right-head` `media` `caption` | container | P12 | put the content in that slot (§6) |
| 4 | components | deck `components/` → theme `components/` → built-in | any | P8 | expand the template (§9.1) |
| 5 | plugin directives | `diagram`, … | the declared kind | P13 | the plugin's transform (§8) |
| 6 | unknown | anything else | — | P13 | `div.d-<name>` + `unknown-directive` |

**Kinds are checked.** A row matches only when the directive is one of its kinds. An engine name or slot name written as another kind (`::title[x]`, `:::slide`, `::box`, `:box[…]`) is not that directive: it renders as a plain block or span with `directive-kind`, whose message gives the right form. A plugin directive written as another kind gives `directive-kind` too.

**Positions are checked.** Slots, `notes` and `::slide` are read only at the **top level** of a slide (P5, P12); one inside another container renders as a plain block with `directive-position` (`slide-directive-position` for `::slide`). The other engine directives work at any depth.

**Reserved names.** The names of rows 1–3 are never looked up as components and cannot be plugin directive names (`plugin-conflict`). Two plugins defining the same directive is an error. A component hides a plugin directive of the same name (`component-conflict`).

### 4.2 Text directives

| # | Layer | Meaning |
|---|---|---|
| 0 | syntax | no label and no attributes: not a directive; stays the text `:name` (§2.3) |
| 1 | components | expand the template; inline output only (a block gives `component-inline`) |
| 2 | plugin text directives | the plugin's transform |
| 3 | theme: character styles | `span.cs-<name>` (§7.1) |
| 4 | unknown | `span.cs-<name>` + `unknown-char-style` |

A character style is a text directive whose name the theme defines. An unknown one still gets its class, so a theme's extra CSS can style it. A class on a character style (`:accent[x]{.mark}`) is another character style when the theme has one (`.cs-mark`), otherwise a plain class (`unknown-char-style`, info), as `{.name}` on a paragraph is.

### 4.3 Other names

Names outside directives have their own namespaces:

| Written as | Namespace | Defined by | Unknown |
|---|---|---|---|
| `::slide{layout=…}` | layouts | engine (§6) | `unknown-layout`; `content` |
| A1 `{.name}` | paragraph styles | theme (§7.1) | `unknown-paragraph-style` (info); stays a plain class |
| `style=name` on `box` / `block` | box styles | theme (§7.1) | `unknown-box-style`; `.bs-<name>` still added |
| `style=name` on `steps` / `step`, `step-style` | step styles | theme (§7.1) | `unknown-step-style` |
| `::slide{style=name}` | slide styles | theme (§7.1) | `unknown-slide-style`; `.sls-<name>` still added |
| `::slide{name=value}`, frontmatter `tokens:` | tokens | theme (§7.2) | `unknown-slide-attr` (slide, ignored) / `unknown-token` (deck, info) |
| `{{path}}` | deck context, component parameters | engine, deck (§9) | empty + `template-missing` |
| frontmatter `<plugin>:` | plugin options | plugin (§8) | `plugin-options`; defaults |

### 4.4 Glossary

| Word | Meaning here |
|---|---|
| directive | syntax D of any kind |
| container | a directive of kind container, whatever row it resolves to |
| slot | a named region of a layout (§6). Content gets there through a row-3 container or the implicit assignment |
| flow | the content of a slot, laid out top to bottom and shrunk by fit as a whole (§10.2) |
| component | a template directive written in Markdown (row 4). It expands into other syntax and has no meaning of its own |
| paragraph / character / box / step style | a theme name referred to from the deck (§7.1) |
| token | a theme variable (`color-accent`), a CSS custom property (§7.2) |
| deck context | the data `{{…}}` reads: frontmatter, slide, section, outline (§9.2) |
| macro | not a slider feature. The closest are components, includes, insert rules and `{{var}}`. `math.macros` are KaTeX macros |

---

## 5. Engine vocabulary (layer 1)

### 5.1 Frontmatter keys

| Key | Value | Default | Meaning |
|---|---|---|---|
| `theme` | a built-in name, `themes/<name>/` next to the deck, or a path | `minimal` | the theme (`theme-not-found` is an error) |
| `size` | `w:h` | `16:9` | the aspect ratio. The logical height is always 1080 px: `16:9` → 1920×1080, `4:3` → 1440×1080. Invalid: `size`, 16:9 |
| `grid` | `<cols>x<rows>` | `12x6` | the standard grid (§10.3). Invalid: `grid`, 12x6 |
| `breaks` | boolean | `true` | `false`: CommonMark soft breaks (§2.2) |
| `lang` | BCP 47 tag | `ja` | the page's `lang` (line breaking, hyphenation, fonts) |
| `plugins` | list of names or paths | — | extra plugins; paths are relative to the deck (§8) |
| `<plugin>` | object, or `false` | — | the plugin's options; `false` disables a plugin (also a built-in) |
| `tokens` | map | — | deck-wide token overrides (§7.2) |
| `step-style` | step style names | — | the step style of every slide (§10.1) |
| `insert` | list of rules | — | insert rules (§9.3) |
| any other key | any | — | deck context (`title`, `author`, `date`, …; §9.2). Themes read some of them: `minimal` shows `footer` (text) at the bottom left of every slide, else the section's title |

### 5.2 Slide settings: `::slide`

`::slide{…}` as the **first block** of a slide (HTML comments before it do not count); elsewhere it is ignored with `slide-directive-position`.

| Attribute | Value | Meaning |
|---|---|---|
| `layout` | a layout name (§6) | default `content` |
| `#id` | ident | the slide's id: `{{slide.id}}`, the section id, a target for insert rules and the go-to box |
| `.class` | | classes on the slide element |
| `style` | slide style names (§7.1) | a named look for the whole slide: `inverse` (dark), `accent`, `on-photo` (with `bg=` a photo) in `minimal` |
| `bg` | a token name, an image file, or a CSS background | the slide background (an image covers the slide) |
| `footer` | flag | show or hide the master elements. Default: hidden on `title` / `section`, shown elsewhere |
| `hidden` | flag | leave the slide out of the output (dev shows it hatched). Page numbers skip it |
| `appendix` | flag, or a label prefix | start the appendix: this and the following slides are labelled `A1`, `A2` … (`appendix=S` → `S1` …) in `{{slide.label}}` (the default page number) and are not counted in `{{slide.total}}`. Only the first one counts (`appendix-again`) |
| `section` | flag or a title | start a section at this slide (§9.2) |
| `level` | int≥1 | the section's level (§9.2); only on a slide that starts a section (`section-level`) |
| `toc` | text | the section's short name in tables of contents |
| `step-style` | step style names, or `none` | the slide's step style (§10.1) |
| layout parameters | §6.1 | `ratio`, `side`, `align`, `number` (invalid values: `layout-param`) |
| a token name | value | a token override for this slide (§7.2) |

Any other attribute gives `unknown-slide-attr` and is ignored.

### 5.3 Structure: `include` and `notes`

**`::include{src=path}`** inserts a file at P3, at any depth.

- `src` is relative to the including file. It is the only attribute: others give `include-attr` and are ignored (a reusable part with parameters is a component)
- The file may contain `---` and expand into several slides (only at the root: a separator inside a container is a thematic break). It cannot have frontmatter
- A missing file is `include-not-found`, a cycle `include-cycle` (errors)
- Relative URLs in the file (`![]()`, reference definitions, `bg=`) are rewritten relative to the deck. Diagnostics point at the included file and line

**`::notes[text]`** / **`:::notes … :::/notes`** hold speaker notes. They are written at the top level of a slide (`directive-position` inside another container), anywhere among the other blocks, and are joined in source order. Inside notes, step containers are unwrapped and not numbered; `[step]` markers divide the notes instead (§10.1).

### 5.4 Flow: `block`, `cols`, `grid`, `swap`

**`:::block`** is a container in the flow (`div.box.block`): it groups blocks, frames them with a box style, or forms a cell. A label is its title: `:::block[Definition 1 (MDP)]{style=callout}` puts `div.box-title` (bold by default; themes style it per box style) above the content. The same holds for `:::box[…]`.

| Attribute | Meaning |
|---|---|
| `style` | a box style (§7.1) |
| `w` / `h` | logical px or `%` |
| `fit` | `contain` / `cover` / `fill` for a block holding one image (a media block) |
| `align` | `left` / `center` / `right`: where a block narrower than its place sits, and where the figures inside it sit (§5.9) |
| `#id` / `.class` | |

Placement attributes and other box-only attributes on a block give `block` and are ignored.

**Flow containers** divide a flow without coordinates. Their content stays in the flow, so fit shrinks it with the rest of the slot. They are CSS grids.

| Container | Arrangement | Attributes |
|---|---|---|
| `cols` | one row of columns | `ratio` (`2:1`, `1:2:1`; default equal), `gap`, `valign`, `align`, `steps` |
| `grid` | equal cells wrapping into rows | `cols=n` (default: one row up to 4 cells, otherwise ⌈n / ⌈n/4⌉⌉ per row), `gap`, `valign`, `align`, `steps` |
| `swap` | layers in one place, one visible at a time | `at`, `valign`, `align` |

| Attribute | Value | Default |
|---|---|---|
| `gap` | `s` / `m` / `l` (tokens `--space-s/m/l`) or logical px | `m` (also the row gap of `grid`) |
| `valign` | `top` / `center` / `bottom`: cell content in the row | top (cells stretch to the row height) |
| `align` | `left` / `center` / `right`: text, inline images and figures (§5.9) | left |
| `steps` / `steps=n` | reveal the cells one by one, starting at n (§10.1) | |
| `at=n` (swap) | the step of the second layer (§10.1) | the next step |

- **Cells**: if the content is a single list, each top-level item is a cell; otherwise each block is a cell. A cell of several blocks is a `:::block`, which is the cell itself
- Several images on consecutive lines are one paragraph and so one cell (`flow-images`); write them as a list
- A figure in a cell shrinks to the height left in the slot, as in a slot (§5.9)
- **Width**: the container takes the full width of where it is; `ratio` divides the width after the gaps. A `ratio` with a different number of parts than cells gives `cols-count`. Other invalid values give `flow-attr`; unknown attributes give `flow-attr` and pass through as `data-*`
- A `swap` with fewer than two layers gives `swap-layers`

### 5.5 Placement: `box` and the image shorthand

**`:::box{…}`** with a placement attribute (`x y anchor frame col row reserve wrap`) leaves the flow (P11) and is positioned on the slide. It is taken out at any depth, also from a slot container or a `:::step` (whose step it keeps), except inside another box, where it is placed relative to that box. The image shorthand works the same inside a `:::block` (sized in the flow with `w` / `h`, or placed relative to the block). A `:::box` without placement attributes gives `box-in-flow` and is rendered as a `:::block`.

| Attribute | Value | Meaning |
|---|---|---|
| `x` `y` `w` `h` | logical px (default) or `%` | position and size. Without `h` the height follows the content |
| `anchor` | `top-left` (default) `top` `top-right` `left` `center` `right` `bottom-left` `bottom` `bottom-right` | the reference point; `x` `y` are offsets from it. Spelled-out forms (`bottom-center`, `left-top`) are aliases |
| `frame` | `content` (default) / `slide` / `slot:<name>` / `#<id>` | the reference area: inside the margins / the whole slide / a slot's grid area / an element of the slide with that id, as laid out (an image or figure: the area its picture covers). `#<id>` is resolved by the renderer after fit: annotations on a figure (`![](f.svg){#fig}` + `:::box{frame=#fig x=62% y=20%}`) follow it when it moves or shrinks. No such element: `box-frame-missing` (render), placed against the slide |
| `col=a..b` `row=c..d` | grid cells, 1-based, inclusive | place on the standard grid (§10.3); `x y w h anchor` then work inside those cells |
| `z` | integer | stacking order (default: source order). Negative: behind the slot text |
| `fit` | `shrink` / `contain` / `cover` / `fill` | `shrink`: fit the text into a fixed `h`. Others: a single image in a fixed `h` (`object-fit`, default `contain`) |
| `style` | name | a box style (§7.1) |
| `overlap=allow` | | no `box-overlap` warning |
| `align` | `left` / `center` / `right` | in the flow only (an image shorthand with `w`): where the box sits across (§5.9). On a placed box it gives `box` |
| `reserve` | `left` / `right` / `top` / `bottom` | shrink that side of every slot the box overlaps (or `target`), keeping `gap` |
| `wrap` | `left` / `right` | text in the target slot flows around the box; `y` (px) is from the top of the slot, `x` is ignored |
| `gap` | `s` / `m` / `l` / px | the space kept by `reserve` / `wrap` (default `m`) |
| `shape` | `alpha` / `circle` / `ellipse` / `polygon(…)` | the wrap outline (`shape-outside`) |
| `target` | slot name | the slot for `wrap` / `reserve`. Default: the slot container the box is in, else the layout's default slot |
| `#id` / `.class` | | |

- Without `reserve` / `wrap` a box is drawn **over** the text (overlay); overlapping text gives `box-overlap` (render). Other render checks: `box-outside`, `box-overflow` (content taller than `h`), `box-reserve` (reserves space but overlaps no slot)
- Several boxes reserving the same side of a slot: the one reaching furthest wins (not the sum)
- A box holding exactly one image is a **media box**: the image fills the width (`w` only → height from the aspect ratio; `h` only → width from it; both → `fit`)
- Placed boxes are drawn above the slots; `frame=slide` boxes above the master elements
- Unknown attributes give `box` and pass through as `data-*`; invalid values give `box` and fall back

**Image shorthand** (A3): `![](fig.png){x=1120 y=360 w=640}` is `:::box{x=1120 y=360 w=640}` around the image. Classes and the id go to the box. Only when the paragraph is a single image and the block holds a box attribute.

### 5.6 Steps: `steps`, `step`

| Directive | Attributes | Meaning |
|---|---|---|
| `:::steps` | `at=n`, `until=m`, `style` | number the top-level items of a direct child list, or each block, from n (default: the next step). The container itself is not output |
| `:::step` | `at=n`, `until=m`, `style` | show the content from step n (default: the next step) as `div.step` |

- `until=m` hides the content again from step m; it must be after the step (`step-until`). On `:::steps` every item disappears at m
- `style` names step styles (§7.1) for the stepped elements; several are separated by spaces
- `at` / `until` / `steps=n` must be int≥1 (`step-at`, `step-until`)

The `steps` attribute on other containers, step numbering and the states are in §10.1.

### 5.7 Code block attributes

````markdown
```ts {2-3|5|all at=3 lines=true start=12}
```
````

```ebnf
code-attrs = "{" [ highlight ] { SP token } "}" ;
highlight  = seg { "|" seg } ;   seg = "all" | "none" | range { "," range } ;   range = int [ "-" int ] ;
```

| Attribute | Meaning |
|---|---|
| highlight (leading, positional) | lines to light, by position in the block (1 = the first line). Each `\|` starts a new step (§10.1) |
| `at=n` | the step of the first highlight change (default: the next step) |
| `lines=true\|false` | line numbers |
| `start=n` | number lines from n (int≥0); turns line numbers on unless `lines=false` |
| `.class` / `#id` | on the `<pre>` |

- A block without a language takes the attributes in place of the language (```` ```{2,3} ````)
- Unknown keys, a malformed highlight and lines past the end give `code-attr`
- Drawing is done by plugin-highlight (§8.2); the steps are numbered by the engine even without it

### 5.8 Paragraph and list item attributes

Tokens of A1 / A2 (§2.4):

| Token | Meaning |
|---|---|
| `.name` | a paragraph style if the theme has one (`.ps-<name>`, §7.1); otherwise a plain class (`unknown-paragraph-style`, info) |
| `#id` | the element id |
| `data-step=n` / `data-step-until=m` | step interval of the element (§10.1) |
| `style=name` | (image shorthand only) a box style |
| `upscale` | enlarge a figure in a slot (§5.9) |
| any other `key=value` | an HTML attribute (`data-state=done`) |

### 5.9 Figures in the flow

A paragraph that is one image (with or without an in-flow `w` from the image shorthand) is a **figure**. Its width comes from the image (`w`, or the image's own width up to the width of where it is); its height is at most **the height left in the slot** after the other blocks, so a large figure gets smaller and the text around it keeps its size. The figure keeps its aspect ratio (`object-fit: contain`, aligned top-left).

- Only when the rest no longer fits does fit shrink the text (§10, renderer). The figure does not get smaller than the token `figure-min-height` (default `4em`, so it shrinks with the text), or its own height if that is smaller
- A figure may sit directly in a slot, in a `:::step`, in an in-flow `:::block` or box, or in a cell of `cols` / `grid` / `swap`. A step reserves the same space before and after it is revealed, so the figure size stays constant while advancing. An image inside a list item or a table keeps its size
- Not in a slot that holds a `wrap` box (the text flows around floats there): figures keep their size
- A placed box (`x` / `y` …) and a box with `h` keep their size; use them for an image that must not change

Where a figure sits across, the first that applies:

| Written | Scope |
|---|---|
| `![](f.svg){align=center}` (`left` / `center` / `right`; also with `w`) | that figure |
| `align=` on a `:::block` or a flow container | the figures inside |
| token `figure-align` (`left` default, `center`, `right`): `::slide{figure-align=center}`, frontmatter `tokens:`, or the theme | the slide / the deck |

Text is not affected (use a paragraph style for centered text).

**Upscale**: `![](fig.png){upscale align=center}` enlarges a figure to the space left in its slot. Width and remaining height both limit the size. The image stays whole at its aspect ratio (or the aspect ratio after an explicit `crop`), and the caption keeps its space below the image. The image is top-aligned and uses the usual horizontal figure alignment.

Use `upscale` on an image in its own paragraph directly in a non-bleeding slot without a `wrap` box. In a list, flow container, explicit box, or image shorthand with box sizing or placement, it gives `block-attrs` and keeps the usual sizing. A bleeding media slot already sizes its image by `cover` or `fit=contain`.

**Crop**: `![](fig.png){crop=0,50,50,0}` cuts percentages of the image from the top, right, bottom and left, in CSS order (1 to 4 values as in `inset` / `margin`; `%` optional; `crop=10` cuts 10% everywhere). The rest is shown as if it were the whole image: the figure takes its shape, `w` sizes it, and it shrinks, aligns and takes a caption like any figure. It goes with other image attributes (`{crop=… w=600}`). Values that leave nothing (top + bottom or left + right ≥ 100), more than 4 values, or `crop` on anything but a paragraph of one image give `block-attrs` and are ignored. Chromium only (slider renders with it; other browsers show the whole image).

**Caption**: when the image has alt text, the figure is a `<figure>` and the alt text is its caption (`<figcaption>`, below the image), as in Pandoc. Markup in the alt text is kept (`![Li~2~MnO~3~, *in situ*](f.png)`); the `alt` attribute gets the plain text. The caption takes the theme's paragraph style `caption` when the theme has one. Write no alt text (`![](f.png)`) for a figure without a caption.

- The caption belongs to the figure: it shrinks with it and is aligned with it, and a figure with a caption is one cell in a flow container
- Captioned figures are counted across the deck with the CSS counter `figure` (hidden slides are not counted). The engine shows no number; a theme or a deck adds one with `figcaption::before { content: "Fig. " counter(figure) ". " }`

---

## 6. Layout contract (layer 2)

The layouts and their slots are **fixed by the engine**. A theme decides how each layout looks (§7.4) but cannot add layouts or slots (`theme-layout`).

### 6.1 Layouts

| Layout | Slots (the default slot in bold) | Parameters | Master |
|---|---|---|---|
| `title` | title, **subtitle**, meta | — | hidden |
| `section` | title, **subtitle** | `number` | hidden |
| `content` (default) | title, **body** | — | shown |
| `two-col` | title, **left**, right | `ratio=left:right` (default `1:1`) | shown |
| `compare` | title, left-head, **left**, right-head, right | `ratio` | shown |
| `media` | title, media, caption, **body** | `side=left\|right\|full`, `ratio=left:right` (default `1:1`) | shown |
| `statement` | **body** | `align` | shown |
| `agenda` | title, **body** | — | shown |
| `blank` | — | — | shown |

"Master" is whether the master elements (page number, footer; §7.3) are shown by default (`::slide{footer}` overrides it).

`ratio` in `two-col`, `compare` and `media` divides grid columns between left and right. Use two positive numbers such as `3:2` or `1.5:1`. The left side's column count is rounded to the nearest whole column, with at least one column on each side. Invalid ratios give `layout-param` and use `1:1`.

`media`: the media slot takes the side named by `side=left` or `side=right` (default); slots in the same rows take the opposite side. For example, `side=right ratio=1:2` gives the image the wider right side. With `side=full`, the title and body sit over the full-width media and `ratio` has no effect. In `minimal` the media slot runs the full height and **bleeds** to the paper's edges (a theme's `bleed: true`, themes.md): a lone image in it covers the slot, cropped at the edges; `![](page.png){fit=contain}` shows it whole. Over a photo (`side=full`) add `style=on-photo` (§7.1) for light text on the dimmed photo. An invalid `side` gives `layout-param` and uses `right`.

### 6.2 Slot assignment (P12)

1. The first heading of the slide → `title`, unless the slide has a `:::title`
2. A `:::<slot>` container at the top level → that slot. A slot the layout does not have gives `unknown-slot`, and the content goes to the default slot
3. Everything else → the layout's default slot. `blank` has none: the content is dropped (`content-dropped`)

Placed boxes (P11) and notes are taken out before this and belong to no slot. A slot that receives nothing and has a theme `content` template shows the template (§7.4).

---

## 7. Theme-defined names (layer 3)

A theme is a `theme.yaml` (+ CSS); its format is in [themes.md](themes.md). This chapter lists what a **deck** can refer to.

### 7.1 Named styles

| Namespace | Theme key | Class | Referred to as | Unknown |
|---|---|---|---|---|
| paragraph styles | `paragraph-styles` | `.ps-<n>` | A1 `{.n}` | info; plain class |
| character styles | `char-styles` | `.cs-<n>` | `:n[text]` | warning; class added |
| box styles | `box-styles` | `.bs-<n>` | `style=n` on `box` / `block` / image shorthand | warning; class added |
| step styles | `step-styles` | `.ss-<n>` | `style=n` on `steps` / `step`, `step-style` | warning |
| slide styles | `slide-styles` | `.sls-<n>` on the slide | `::slide{style=n}` | warning; class added |

A step style sets the look of the step states `past` and `current` (§10.1). A slide style is a set of token values (and CSS) for one slide: `::slide{style=inverse}` is the same as writing its colors as slide tokens one by one. The built-in theme `minimal` defines `title` `subtitle` `body` `lead` `caption` `statement` `kpi` (paragraph), `accent` `muted` `mark` (character), `callout` `card` `card-accent` `stamp` `caption` `avatar` `logo` (box), `dim` `highlight` `focus` (step), `inverse` `accent` `on-photo` (slide); `slider styleguide <theme>` shows every name of a theme.

### 7.2 Tokens

Tokens are named values (`color-accent`, `size-base`, `space-m`, `font-sans`), emitted as CSS custom properties (`--color-accent`). The engine defines these in every theme: `figure-min-height` (`4em`, §5.9), `figure-align` (`left`, §5.9) and `bg-dim` (`transparent`): a color laid over the slide background and under the content, to dim a photo (`::slide{bg=city.jpg bg-dim="rgb(0 0 0 / 0.5)"}`; minimal's `on-photo` slide style sets it). A deck overrides a token deck-wide with frontmatter `tokens:` and per slide with `::slide{color-accent="#e11d48"}`. Only names the theme defines can be overridden.

Cascade, low to high: engine defaults → theme tokens → theme styles → theme master and layouts → deck → slide → element. It is implemented with CSS layers (`@layer engine, plugin, theme, deck, slide`).

### 7.3 Master elements

The theme's `master.elements` (page number, text) are drawn on every slide whose master is shown (§6.1). Their `content` is a template read with the deck context (`{{slide.number}} / {{slide.total}}`, `{{section.title}}`); a `page-number` element without `content` shows `{{slide.label}}`. `{{#if}}` / `{{#each}}` work there as in components (minimal: `{{#if footer}}{{footer}}{{else}}{{section.title}}{{/if}}`).

### 7.4 Layout looks, slot templates, theme components

- The theme places each layout's slots (grid cells or px) and gives them a paragraph style, `fit`, `min-scale`, `fit-group`, `valign`
- A slot spec may have `content`, a template shown when the slot is empty
- Components in the theme's `components/` are found after the deck's (§9.1)
- Plugins may read a theme section (`diagram:`, `highlight:`, `mermaid:`; §8.2)

---

## 8. Plugin-defined names (layer 4)

The built-in plugins `math`, `highlight`, `diagram` and `mermaid` are on by default. A deck adds plugins with `plugins:` and disables one with `<name>: false` (§5.1). Writing plugins is in [plugins.md](plugins.md); the API is in design §7.1.

### 8.1 What a plugin can add

| Extension | Effect on the language |
|---|---|
| syntax (`remark`) | new tokens (math: `$…$`) |
| directives | names in row 5 (§4.1) or text row 2 (§4.2), each of one declared kind, with attribute hints |
| node ownership | a plugin converts every node of a Markdown type (`math`, `code`) or code blocks of one language (`code:mermaid`); the engine does not process their content |
| steps | a container directive with `steps` gets numbered list items (§10.1); the plugin puts `data-step` on its output |
| options | the frontmatter section `<name>:`, validated by the plugin (`plugin-options`) |
| theme section | a theme key the plugin reads (colors, sizes) |

Two plugins owning the same node type or directive name, or a plugin using a reserved name, is `plugin-conflict` (error). An exception in a plugin gives `plugin-error` and the default conversion.

### 8.2 Built-in plugins

**math** — `$…$` inline and `$$…$$` display math, rendered with KaTeX at build time. A paragraph that is only `$$…$$` (on one line) is display math too; `$$…$$` with other text in the paragraph stays inline. A display formula wider than where it is shrinks alone to that width (down to half size; past that, fit shrinks the slot), so the text around it keeps its size. Options: `math: { macros: { "\\R": "\\mathbb{R}" } }`; `\gdef` is shared within the deck. TeX errors give `math`.

**highlight** — code blocks highlighted with Shiki at build time; draws the code block attributes of §5.7. Unknown languages are plain (`highlight-lang`, info). Theme section `highlight: { tokens: { keyword: … } }`. Lines that wrap give `code-wrap` (render).

**diagram** — `:::diagram{type=…}`, diagrams from a bullet list:

| Type | Attributes | Structure |
|---|---|---|
| `process` | `dir=row\|column` | nodes in a row joined by arrows |
| `cards` | `cols` | a grid of cards |
| `matrix` | `cols`, `x`, `y` (axis labels) | a grid, row-major from the top left |
| `cycle` | — | nodes clockwise on an ellipse, joined in a loop |
| `hierarchy` | — | a nested list as a tree |

- Common attributes: `type`, `variant` (for themes), `steps` (per node; per top-level branch in `hierarchy`), `#id`, `.class`. Other attributes give `diagram-attr`
- Each top-level list item is a node: the first line is the label, the rest is the body. Other blocks give `diagram-content`. An unknown or missing type renders a plain list (`diagram-type`)
- Theme section `diagram: { color, palette: [...] }`

**mermaid** — ```` ```mermaid ```` blocks drawn with Mermaid in the browser. Text is drawn at `scale` (default 0.7) times the surrounding text and shrinks with fit. Theme section `mermaid: { theme, scale, variables }`. Errors: `mermaid-empty`, `mermaid-error`, `mermaid-load`.

---

## 9. Deck-defined names (layer 5)

### 9.1 Components

A component is a Markdown file `components/<name>.md` whose body is a logic-less template:

```markdown
<!-- components/callout.md -->
---
params:
  title: { required: true }
---
:::block{style=callout}
**{{title}}**

{{children}}
:::/block
```

Calls: `:::callout{title=Note} … :::/callout` (container), `::callout[…]{title=Note}` (leaf), `:badge[new]{color=red}` (text).

- **Resolution**: the deck's `components/` → the theme's `components/` → built-in (`agenda`). Reserved and slot names are never components (§4.1)
- **Parameters** are declared under `params:` with `default` and `required` (string values). A missing required parameter or an unknown one gives `component-param`
- **Template syntax**: `{{var}}`; `{{#each list}}…{{/each}}` (inside: the item's fields, `this`, `@index`, `@number`, `@first`, `@last`); `{{#if x}}…{{else}}…{{/if}}` (false for unset, `false`, `""`, `"false"` and an empty list); `{{children}}`. A line holding only block tags is removed. Template errors give `component-template` (error)
- **Scope**: names are looked up in the `each` item (innermost first), then the parameters and `children`, then the deck context. **A declared parameter is in scope even when unset**, so it hides a deck variable of the same name (read the deck's with `{{meta.<key>}}`)
- **Children**: a container call's content, or a leaf / text call's label. `{{children}}` alone in a paragraph becomes the child blocks; inside a sentence, the child's inline content (block content there gives `component-children`, info). A container call's label is not used (`component-label`)
- **Embedding**: values are escaped in text; in `key={{x}}` attribute positions they are quoted, and an unset or empty value removes `key=` entirely
- A text call whose expansion is block content gives `component-inline` (only the first paragraph is kept)
- Components are expanded per slide at P8 and may call other components; a cycle is `component-cycle` (error)
- Built-in: `agenda` (parameters `title`, default "Contents", and `depth`, default `0` = every level): a list of the sections with `data-state`, `data-level` and `data-depth`. `::agenda{depth=1}` lists the chapters only (`depth` 1 to 3; the engine hides the deeper items)

### 9.2 Deck context

The data read by `{{…}}`, built per slide at P7:

```ts
{
  ...meta,                                  // frontmatter keys at the top level
  meta,                                     // the whole frontmatter
  slide:   { index, number, total, id },
  section: { id, title, tocTitle, index, number, level, parent, slideIndex, page },
  outline: { sections: [{ ...section fields, state }] },
}
```

| Field | Value |
|---|---|
| `slide.index` | 0-based position in the output |
| `slide.number` / `slide.total` | page number (counting every shown slide) and the number of main slides (not hidden, not in the appendix) |
| `slide.label` | the page label: the number, or `A1`, `A2` … in the appendix (§5.2). The default content of a `page-number` master element |
| `slide.appendix` | `true` on appendix slides |
| `slide.id` | `::slide{#id}`, else `""` |
| `section.*` | the current (deepest) section; before the first section `index` is -1 and strings are empty |
| `section.chapter` | the level-1 section that contains the current one (the current one when it is level 1): `{{section.chapter.title}}` beside `{{section.title}}` |
| `section.ancestors` | the sections enclosing the current one, outermost first (for `{{#each}}` in components and master elements: a breadcrumb) |
| `outline.sections[].state` | `done` / `current` / `ancestor` (encloses the current one) / `upcoming` |

- **Sections** start at a non-hidden slide with `layout=section` or a `section` attribute. The title is the `section=` value, else the slide's title as written (before component expansion; none: `section-title`). `id` is the slide id or `section-<n>`; `tocTitle` is `toc=` or the title
- `level=n` makes a section a child of the previous section of level n-1 (a level more than one deeper than the open sections is clamped). `number` counts sections of the same level under the same parent; `parent` is the parent's id
- Each slide belongs to the section before it; slides inserted by an insert rule's `before:` belong to the section they are inserted before
- A frontmatter key named `meta`, `slide`, `section` or `outline` is reachable only as `{{meta.<key>}}`
- `{{…}}` inside `::slide{section="…"}` is replaced with frontmatter values only

### 9.3 Insert rules

```yaml
insert:
  - before: { layout: section }    # or after:
    slide: { layout: agenda }      # attributes of ::slide
    body: "::agenda"               # Markdown
```

- Exactly one of `before` / `after`, matching `layout` and / or `id` (both must match)
- The inserted slide takes the target's `hidden`, and is not a target of other rules
- Errors in a rule give `insert`, pointing at the frontmatter

---

## 10. Cross-cutting models

### 10.1 Steps

**State.** A slide has steps `0 … N`; step 0 is the state right after entering the slide. Each element has an interval `[show, until)` (default `[0, ∞)`) and is in one state at step `s`:

| Condition | Class | Visible |
|---|---|---|
| `s < show` | `step-future` | no (space is kept) |
| `s = show` | `step-current` | yes |
| `show < s < until` | `step-past` | yes |
| `s ≥ until` | `step-gone` | no (space is kept) |

Hidden elements keep their space, so fit does not change from step to step. `N` is the largest `show` or finite `until` on the slide, or the last step of a code highlight.

**Producers.** Steps are numbered per slide in source order (across slots), at P10. "Next" is the largest step so far + 1:

| Producer | Numbering | Output |
|---|---|---|
| `:::steps{at=n}` | top-level items of a direct child list, or each block: n, n+1, … (default next) | `data-step` on each |
| `:::step{at=n}` | the whole content: n (default next) | `div.step[data-step]` |
| `steps` / `steps=n` on another container (`cols`, `grid`, `diagram`, …) | its cells or top-level list items: n, n+1, … | on each cell or item (plugins: on their output) |
| `:::swap{at=n}` | layer 1 always shown; layers 2… get n, n+1, … (default next); each layer's `until` is the next layer's step | `.swap-layer`, no past / current |
| A1 / A2 `{data-step=n data-step-until=m}` | explicit | as written |
| code highlight `{a\|b\|c at=n}` | each `\|` after the first: n, n+1, … (default next) | a state sequence: lines light and dim, nothing hides |
| `until=m` | ends an interval; counts toward `N` but does not move "next" | `data-step-until` |

Layers of a swap must increase (`swap-order`).

**Step styles** give the states a look (`past` / `current`, §7.1): `style=` on `steps` / `step` applies to their elements; `step-style` on a slide or deck applies to the whole slide.

**Summary rendering.** Where a slide is seen as a whole (other slides, the overview, the default export `--steps=final`), it is shown at step N without `past` / `current` states. Intermediate swap layers appear only with `--steps=all`.

**Notes.** Inside `:::notes`, a paragraph or list item starting with `[step]` (the next step) or `[step:n]` starts the notes part for that step; text before the first marker is step 0. Notes do not add steps (`note-step`: a marker after the last step).

**Step map.** `slider steps` lists what shows, hides, swaps or changes at each step, with source lines. It also checks: `step-empty` (a step where nothing changes), `swap-follow` (info: a swap that changes only after every other step).

### 10.2 Where content goes

Every element of a slide ends up in exactly one of:

| Place | Decided by | Shrunk by fit |
|---|---|---|
| a slot's flow | slot assignment (§6.2) — the only rule that chooses a slot | yes |
| placed (outside the flow) | `:::box` with placement, image shorthand (§5.5) | no (except `fit=shrink`) |
| the notes | `notes` | — |

Inside a flow, `:::block` groups and flow containers divide (§5.4); neither changes the slot. `reserve` and `wrap` are how a placed box affects a flow.

**Fit.** A slot whose content overflows is scaled down (in steps of 0.05) to fit, down to the slot's `min-scale`. Slots with `fit-group` share the smallest scale of the same slot across the deck. Still overflowing at the lower bound gives `overflow` (render); `slider doctor --fit-below` lists shrunk slots (`fit-shrunk`, info).

### 10.3 Coordinates and the grid

- Positions are in **logical px** of the deck's size (1920×1080 for 16:9), independent of the screen; every output scales from it
- The **standard grid** (`grid:`, default 12×6) divides the content area (the slide inside the theme's margins), with the theme's gap. Slots of a layout and `col` / `row` boxes use it
- `%` is relative to the box's frame; `anchor` offsets are from the frame's edge, so they do not depend on the aspect ratio

---

## Appendix A. Diagnostics

Severity: **E** error, **W** warning, **I** info. Origin: **C** compile (`slider doctor`, the editor, every command), **R** render (the browser: dev overlay, export, `doctor`), **D** `doctor` only.

### Syntax and structure

| Code | Sev | Origin | Meaning | § |
|---|---|---|---|---|
| `frontmatter` | E | C | the frontmatter is not valid YAML | 2.2 |
| `setext-heading` | W | C | `---` right under a line of text (a setext heading, not a slide separator) | 2.2 |
| `directive-close-mismatch` | W | C | a closing line also closes containers opened inside | 2.3 |
| `directive-close-stray` | W | C | `:::/name` with no open `name` | 2.3 |
| `directive-unclosed` | W | C | a container is never closed | 2.3 |
| `directive-kind` | W | C | an engine, slot or plugin name written as another kind | 4.1 |
| `directive-position` | W | C | a slot or `notes` inside another container | 4.1 |
| `unknown-directive` | W | C | a directive name nothing defines | 4.1 |
| `block-attrs` | W | C | a `{…}` that was not read as attributes (not at the end of the paragraph: after an image or link inside it, or at the end of an inner line) | 2.4 |
| `template-attr` | W | C | `{{…}}` in an attribute value or URL (not replaced) | 2.5 |
| `template-block` | W | C | `{{#each}}` / `{{#if}}` in the deck text | 2.5 |
| `template-missing` | W | C | an undefined `{{name}}` | 2.5 |
| `undefined-reference` | W | C | a link or image reference with no definition | 2.2 |
| `unused-definition` | I | C | a link reference or footnote definition nobody uses | 2.2 |
| `undefined-footnote` | W | C | a footnote reference `[^id]` with no definition | 2.2 |
| `duplicate-footnote` | W | C | a footnote defined twice (the first is used) | 2.2 |
| `include-attr` | W | C | an `::include` attribute other than `src` | 5.3 |
| `include-not-found` | E | C | the included file does not exist | 5.3 |
| `include-cycle` | E | C | files include each other | 5.3 |
| `include-frontmatter` | E | C | an included file has frontmatter | 5.3 |

### Deck and slide settings

| Code | Sev | Origin | Meaning | § |
|---|---|---|---|---|
| `size` | W | C | invalid `size` | 5.1 |
| `grid` | W | C | invalid `grid` | 5.1 |
| `slide-directive-position` | W | C | `::slide` not the first block of the slide | 5.2 |
| `unknown-slide-attr` | W | C | a `::slide` attribute that is neither a setting nor a token | 5.2 |
| `unknown-layout` | W | C | a layout the engine does not have | 6.1 |
| `layout-param` | W | C | an invalid layout parameter | 6.1 |
| `unknown-slot` | W | C | a slot the layout does not have | 6.2 |
| `content-dropped` | W | C | content on a `blank` slide | 6.2 |
| `section-title` | W | C | a section start with no title | 9.2 |
| `section-level` | W | C | `level` on a slide that starts no section, or not an integer ≥ 1 | 9.2 |
| `insert` | W | C | an invalid insert rule | 9.3 |
| `image-missing` | W | C | an image file that does not exist (or differs in case) | — |

### Flow, placement and steps

| Code | Sev | Origin | Meaning | § |
|---|---|---|---|---|
| `block` | W | C | an attribute a `:::block` does not take | 5.4 |
| `flow-attr` | W | C | an invalid or unknown flow container attribute | 5.4 |
| `cols-count` | W | C | `ratio` parts ≠ cells | 5.4 |
| `flow-images` | W | C | several images in one paragraph inside a flow container | 5.4 |
| `swap-layers` | W | C | a swap with fewer than two layers | 5.4 |
| `box-in-flow` | W | C | `:::box` without placement (rendered as a block) | 5.5 |
| `box` | W | C | an invalid or unknown box attribute | 5.5 |
| `box-overlap` | W | R | a placed box covers slot text | 5.5 |
| `box-outside` | W | R | a box extends past the slide | 5.5 |
| `appendix-again` | W | C | `appendix` on a slide after the appendix started | 5.2 |
| `box-frame-missing` | W | R | `frame=#id` names no element of the slide | 5.5 |
| `box-overflow` | W | R | box content taller than its `h` | 5.5 |
| `box-reserve` | W | R | a reserving box overlaps no slot | 5.5 |
| `overflow` | W | R | a slot still overflows at its `min-scale` | 10.2 |
| `fit-shrunk` | I | D | a slot shrunk below `--fit-below` | 10.2 |
| `step-at` | W | C | `at` / `steps=n` not an integer ≥ 1 | 5.6 |
| `step-until` | W | C | `until` not after the step | 5.6 |
| `swap-order` | W | C | swap layers whose steps do not increase | 10.1 |
| `step-empty` | W | C | a step where nothing changes | 10.1 |
| `note-step` | W | C | a notes `[step:n]` after the last step | 10.1 |
| `swap-follow` | I | C | a swap that changes only after every other step | 10.1 |

### Theme and styles

| Code | Sev | Origin | Meaning | § |
|---|---|---|---|---|
| `theme-not-found` | E | C | the theme does not exist | 5.1 |
| `theme-schema` | E | C | `theme.yaml` does not match the schema | themes.md |
| `theme-extends` | E | C | a theme's `extends` names no theme, or the chain comes back to itself (the theme renders without that base) | themes.md |
| `theme-layout` | W | C | a layout or slot in the theme that the engine does not have | 6 |
| `theme-anchor` | W | C | an unknown `anchor` in the theme | 7.4 |
| `theme-css-missing` | W | C | the theme's `css` file does not exist | themes.md |
| `master-image` | W | C | a master image without `src`, or its file does not exist | themes.md |
| `font-missing` | E | C | a font file or stylesheet of the theme does not exist | themes.md |
| `font-local` | W | C | `local()` in a font stylesheet (removed) | themes.md |
| `css-asset-missing` | W | C | a `url()` in a font stylesheet does not exist | themes.md |
| `unknown-paragraph-style` | I | C | a class that is not a paragraph style | 7.1 |
| `unknown-char-style` | W / I | C | a text directive nothing defines (W); a class on a character style that is not one (I) | 4.2 |
| `unknown-box-style` | W | C | an undefined box style | 7.1 |
| `unknown-step-style` | W | C | an undefined step style | 7.1 |
| `unknown-slide-style` | W | C | an undefined slide style (`::slide{style=}`) | 7.1 |
| `unknown-token` | I | C | a deck token the theme does not define | 7.2 |
| `font-not-loaded` | W (E in `doctor`) | R | a font failed to load | — |
| `font-not-bundled` | W | R | text uses a font that is neither bundled nor declared | — |
| `font-system-missing` | W | R | a declared installed font is not installed | — |
| `font-glyph-missing` | W | D | characters missing from the bundled fonts | — |

### Components and plugins

| Code | Sev | Origin | Meaning | § |
|---|---|---|---|---|
| `component` | E | C | a component's frontmatter is invalid | 9.1 |
| `component-template` | E | C | a template syntax error | 9.1 |
| `component-cycle` | E | C | a component expands into itself | 9.1 |
| `component-conflict` | W | C | a component hides a plugin directive | 4.1 |
| `component-param` | W | C | a missing required or an unknown parameter | 9.1 |
| `component-label` | W | C | a label on a container call | 9.1 |
| `component-inline` | W | C | a text call produced block content | 9.1 |
| `component-children` | I | C | block children used inline | 9.1 |
| `plugin-not-found` | E | C | a plugin cannot be loaded | 8 |
| `plugin-invalid` | E | C | a module is not a plugin | 8 |
| `plugin-conflict` | E | C | plugins claim the same name or a reserved name | 8.1 |
| `plugin-options` | W | C | invalid plugin options (defaults used) | 8.1 |
| `plugin-asset-missing` | E | C | a plugin's stylesheet or client does not exist | 8.1 |
| `plugin-error` | E | C | a plugin transform threw | 8.1 |
| `plugin-client` | W | R | a plugin's browser code failed | 8.1 |
| *plugin name* | W | C | a plugin's own report without a code | 8.1 |
| `math` | W | C | a TeX error | 8.2 |
| `highlight-lang` | I | C | an unknown code language | 8.2 |
| `code-attr` | W / I | C | an invalid code block attribute | 5.7 |
| `code-wrap` | W | R | a code line wraps | 8.2 |
| `diagram-type` | W | C | unknown or missing diagram type | 8.2 |
| `diagram-attr` | W | C | an invalid or unknown diagram attribute | 8.2 |
| `diagram-content` | W | C | blocks other than list items, or no items | 8.2 |
| `diagram-edge` | W | R | a connector that cannot be drawn | 8.2 |
| `mermaid-empty` | W | C | an empty mermaid block | 8.2 |
| `mermaid-error` | W | R | a Mermaid syntax error | 8.2 |
| `mermaid-load` | W | R | the Mermaid library failed to load | 8.2 |

### Files (`doctor` only)

| Code | Sev | Meaning |
|---|---|---|
| `image-failed` | W (R) | an image failed to load in the browser |
| `remote-image` | W | an image loaded from the network |
| `unused-component` | I | a component of the deck nobody calls |
| `unused-file` | I | a file in the deck directory the deck does not use |
