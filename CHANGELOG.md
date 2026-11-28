# Changelog

User-visible changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/) (before 1.0.0, minor versions may break compatibility; the plugin API in particular is provisional).

Specification: [docs/design.md](docs/design.md). Release procedure: [docs/releasing.md](docs/releasing.md).

## [Unreleased]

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
