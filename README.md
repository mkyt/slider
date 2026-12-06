# slider

Write slides in Markdown, render them with Chromium, and export to HTML / PDF / PNG / PPTX.

[日本語](README.ja.md)

```markdown
---
theme: minimal
title: Talk title
---

::slide{layout=title}

# {{title}}

---

# Caching cut p95 latency by 40%

- 80% of reads hit the same keys
- 92% hit rate with a 60-second TTL {.lead}

:::diagram{type=process}
- Measure
- Hypothesize
- Verify
:::/diagram
```

- **Structure in the text, looks in the theme**: the deck only names layouts, slots and styles; colors, sizes and placement come from the theme (YAML + CSS)
- **Shrink on overflow** (fit), **step-by-step reveal**, **presenter view**, math (KaTeX), code highlighting (Shiki), diagram templates, Mermaid
- **Reuse** with includes, components and insert rules (even the table of contents is a Markdown template)
- **One rendering path**: preview, presentation and export render the same page with the same renderer, so what you see is what gets exported
- **Browser-based editor** (CodeMirror + live preview, jumping between source and slides, completion, dragging and resizing placed boxes with smart guides)
- **Degrades gracefully**: unknown syntax or missing theme definitions produce warnings, and rendering continues
- Good Japanese typesetting out of the box (bundled Noto Sans JP, phrase-aware line breaking)

## Install

Requires Node.js 22 or later.

**From npm** (not published yet):

```sh
npm install -g slider-cli
slider setup        # downloads the Chromium used for export (once; not needed with --browser chrome)
```

To pin the version per deck project, use `npm install -D slider-cli` (the Makefile written by `slider init` prefers `node_modules/.bin/slider`).

**From the repository** (requires pnpm):

```sh
git clone https://github.com/mkyt/slider.git && cd slider
pnpm install && pnpm build
pnpm slider setup                         # Chromium for export
cd packages/cli && pnpm add -g "link:$PWD"  # puts `slider` on PATH
```

The first time, `pnpm setup` adds pnpm's global bin directory to PATH (`pnpm add -g` refuses to run until it is). Since `slider` is a link to the checkout, a `pnpm build` takes effect right away.

With `--browser chrome`, export uses your installed Chrome instead of slider's Chromium.

## Getting started

```sh
slider init my-talk        # slides.md, Makefile, .gitignore, components/, AGENTS.md + AI writing skill + .mcp.json
cd my-talk
make dev                   # GUI editor (editor + live preview)
make show                  # slideshow (re-renders on save; press p for the presenter view)
make pdf                   # out/slides.pdf
make help                  # other targets
```

`slider init` options:

| Option | Meaning |
|---|---|
| `-t, --title` / `-a, --author` | frontmatter values (default: directory name / `git config user.name`) |
| `--deck <file>` | deck file name (default `slides.md`) |
| `--theme <name>` | a built-in theme, or a new local theme (`themes/<name>/`, built on minimal with `extends: minimal`) |
| `--plugin` | add an example deck-local plugin (`plugins/badge.mjs`) |
| `--no-ai` | skip the files for AI agents (`AGENTS.md`, `.agents/skills/slider-deck/`, `CLAUDE.md`, `.mcp.json`) |
| `-f, --force` | overwrite existing files (by default they are kept) |

## Commands

| Command | What it does |
|---|---|
| `slider init [dir]` | create a deck project |
| `slider setup` | download the Chromium used for export |
| `slider --version` | print the version |
| `slider dev deck.md [--open] [--edit]` | preview server (live reload, warning overlay); `--edit` opens the editor |
| `slider export deck.md --pdf --png --pptx [-o out] [--steps=all] [--scale 2]` | export (headless Chromium) |
| `slider export deck.md --handout --notes [--range 1,6-8]` | handout PDF (each slide with its notes, A4) and the notes as Markdown; `--range` limits any export to some slides |
| `slider build deck.md [-o dist] [--bake-fit]` | static HTML (`index.html` opens directly from disk) |
| `slider doctor deck.md [--no-render] [--fit-below 0.9]` | check: compile and render warnings, missing glyphs, remote images, unused files; `--fit-below` lists slots that fit shrank |
| `slider steps deck.md [--range 3-5] [--json]` | what happens at each step of each slide, with source lines (no browser) |
| `slider styleguide [theme] [-o styleguide.md]` | write a deck showing every layout and style of a theme |
| `slider mcp [deck] [--root dir]` | MCP server for AI agents (stdio): check and render slides ([docs/mcp.md](docs/mcp.md)) |

### Keys while presenting

| Key | Action |
|---|---|
| → / Space / PageDown / Enter | next step (or next slide) |
| ← / PageUp / Backspace | previous step |
| ↓ / ↑ | next / previous slide |
| Home / End | first / last |
| `o` / Esc | overview of all slides (arrows + Enter or a click to jump, Esc to go back) |
| `g` | go to a slide: number, `slide.step` (`5.2`) or a slide id |
| `f` | fullscreen |
| `b` / `.` | black out the screen (from the presenter view too) |
| swipe left / right | next / previous step (touch screens) |
| `p` | presenter view (next slide, notes, timer) in a new window |
| `w` | warning panel (dev only) |

## Syntax at a glance

| To write | Syntax |
|---|---|
| slide break | a line with only `---` |
| layout | `::slide{layout=two-col ratio=2:1}` (at the top of the slide) |
| slot | `:::right` … `:::/right` (the first heading goes to the title automatically) |
| line break | a line break (kept as is; `breaks: false` in the frontmatter joins lines) |
| paragraph / character style | `Paragraph {.lead}` / `:accent[emphasis]` |
| dark slide, text on a photo | `::slide{style=inverse}`, `::slide{bg=photo.jpg style=on-photo}` (theme `slide-styles`) |
| speaker notes | `::notes[...]` / `:::notes` … `:::/notes` |
| step-by-step reveal | `:::steps` + a list, `:::step{at=2 until=4}`, `:::steps{style=dim}` (dim past steps; theme `step-styles`), `[step]` in notes |
| code line highlight | ` ```ts {2-3\|5\|all} ` (one step per `\|`), ` ```ts {2,4 lines=true start=10} ` |
| diagram | `:::diagram{type=process\|cards\|matrix\|cycle\|hierarchy}` + a list, ` ```mermaid ` |
| math | `$...$` / `$$...$$` |
| enlarge a figure in its slot | `![](fig.png){upscale align=center}` (preserves aspect ratio and room for the caption) |
| figure with a caption | `![Caption text](fig.png)` on its own line (the alt text is the caption). Figures also shrink to fit inside `:::step` |
| footnote / citation | `text[^1]` + `[^1]: Smith 2020.` (the note goes to the bottom of the slide) |
| part of an image | `![](fig.png){crop=0,50,50,0}` (% cut from top, right, bottom, left) |
| sub / superscript | `H~2~O`, `10^-3^` (strikethrough is `~~…~~`) |
| variables | `{{title}}`, `{{slide.number}}`, `{{section.title}}` |
| start a chapter at any slide | `::slide{section="Chapter 2"}` (later slides inherit `{{section.title}}`) |
| a section inside a chapter | `::slide{section="2.1 Method" level=2}` (indented in `::agenda`) |
| split files | `::include{src=sections/02.md}` |
| components | write `components/<name>.md`, call it with `:::name{...}` |
| place a figure | `![](fig.png){x=1120 y=360 w=640}` (`anchor`, `col=8..12 row=2..5`, `reserve=right`, `wrap=right`); `:::box{x y w}` … `:::/box` for anything else |
| label on a figure | `![](fig.png){#fig}` + `:::box{frame=#fig x=62% y=20%}` … `:::/box` (follows the figure) |
| framed block | `:::block{style=callout}` … `:::/block` |
| columns / cards inside a slot | `:::cols{ratio=2:1}` … `:::/cols`, `:::grid{cols=3}` … `:::/grid` (cells: the items of a list, else each block; a cell of several blocks is a `:::block`) |
| replace in place at each step | `:::swap` + a list of figures (one shows at a time) |
| close a block | `:::/name` closes the innermost open `name` (recommended; a bare `:::` closes the innermost block), so blocks nest without counting colons |

Layouts: `title` / `section` / `content` (default) / `two-col` / `compare` / `media` (e.g. `side=left ratio=2:1`) / `statement` / `agenda` / `blank`. Details in the [syntax reference](packages/cli/templates/skills/slider-deck/reference.md) and the [language reference](docs/language.md). A full example: [examples/demo.md](examples/demo.md).

## Writing with AI agents

`slider init` adds writing instructions to the deck project in a form that is not tied to one agent.

| File | Purpose |
|---|---|
| `.agents/skills/slider-deck/` (`SKILL.md` + `reference.md`) | the skill: syntax, writing guidelines, how to check the result. Agent Skills format (Markdown with frontmatter), readable as a plain document by agents without skill support |
| `AGENTS.md` | the instruction file read by Codex, Cursor, GitHub Copilot, Gemini CLI and others. It tells the agent to read the skill and summarizes the rules. An existing `AGENTS.md` gets one section appended, once |
| `CLAUDE.md` | just `@AGENTS.md` (Claude Code does not read AGENTS.md by itself). Left alone if it exists |
| `.claude/skills/slider-deck` | symlink to `.agents/skills/slider-deck` (picked up as a Claude Code skill; copied where symlinks are not available) |
| `.mcp.json` | registers the [MCP server](#mcp-server) (`slider mcp`, no deck: it serves every deck in the folder) for Claude Code and other clients that read the file. An existing `.mcp.json` gets the `slider` server added; its other servers are kept |

The agent reads the skill, writes the deck, and checks it with `slider doctor` and the images from `slider export --png`. The skill's source is [packages/cli/templates/skills/slider-deck/](packages/cli/templates/skills/slider-deck/SKILL.md); this repository uses the same layout.

### MCP server

`slider mcp` gives agents tools that work slide by slide: an outline of the deck, rendering a slide to an image the agent can look at, listing steps, and the checks of `slider doctor`. The server changes no files: agents edit the deck with their own tools. It also serves the skill's text, for agents without the skill files. For Claude Code:

```sh
claude mcp add slider -- slider mcp
```

(a project made with `slider init` already has it in `.mcp.json`). The server serves every deck in the folder (`list_decks`), so one registration covers several decks, such as versions of a lecture.

Other clients and the tools: [docs/mcp.md](docs/mcp.md).

## Documentation

| Document | Contents |
|---|---|
| [docs/themes.md](docs/themes.md) | writing themes |
| [docs/plugins.md](docs/plugins.md) | writing plugins |
| [docs/mcp.md](docs/mcp.md) | the MCP server for AI agents |
| [HACKING.md](HACKING.md) | for developers: layout, pipeline, workflow, tests |
| [docs/language.md](docs/language.md) | language reference (syntax, names, diagnostics) |
| [docs/design.md](docs/design.md) | design document (architecture and the reasons for decisions) |
| [docs/releasing.md](docs/releasing.md) | release procedure |
| [docs/distribution.md](docs/distribution.md) | distribution options considered |
| [CHANGELOG.md](CHANGELOG.md) | changes |

## Limitations

- Rendering assumes Chromium (other browsers get a warning in the preview)
- PPTX export pastes one image per slide (not editable)
- The plugin API is provisional and may change

## License

[MIT](LICENSE)
