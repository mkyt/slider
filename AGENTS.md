# slider

A text-based slide tool: write in Markdown + YAML frontmatter + remark-directive, render with Chromium, export to HTML / PDF / PNG / PPTX.

This file holds the instructions for all coding agents (AGENTS.md). `CLAUDE.md` only imports it (`@AGENTS.md`), so write instructions here.

## Read

- [docs/language.md](docs/language.md) — the specification of the deck language (syntax, name resolution, vocabulary by layer, diagnostics)
- [docs/design.md](docs/design.md) — the design document: architecture, and the reasons and rejected alternatives behind decisions. Read the relevant section before design work
- [HACKING.md](HACKING.md) — repository layout, pipeline, workflow, conventions
- As needed: [docs/themes.md](docs/themes.md) / [docs/plugins.md](docs/plugins.md) (extending), [docs/mcp.md](docs/mcp.md) (the MCP server), [docs/distribution.md](docs/distribution.md) (distribution options), [docs/releasing.md](docs/releasing.md) (releases)

## Rules

- When the language changes (syntax, names, attributes, diagnostics), update `docs/language.md`, and record the reason and rejected alternatives in `docs/design.md`. Other specification changes go into `docs/design.md`
- User-visible changes (syntax, commands, options, API, rendering) go into `## [Unreleased]` in `CHANGELOG.md`
- When a command or check changes, see whether the MCP server's tools (`packages/cli/src/mcp.ts`, `docs/mcp.md`) should follow
- When syntax or features change, also update the AI writing skill `packages/cli/templates/skills/slider-deck/` (linked from `.agents/skills/slider-deck`) and the README (`README.md`; `README.ja.md` when practical)
- Documentation, comments, identifiers and commit messages are in English
- Check: `pnpm install && pnpm build && pnpm typecheck && pnpm test`. For rendering changes, export `examples/demo.md` and look at the result
- Commit directly on main

### Design principles (details in design.md)

1. Structure lives in the deck, looks live in the theme, and missing pieces never break rendering (warn + fall back)
2. A small core; features are plugins (the built-in features dogfood the plugin API)
3. One rendering path (preview, presentation and export use the same renderer and the same serving code)
4. General mechanisms over ad-hoc special cases (deck context + logic-less templates + insert rules). New syntax only when every combination of existing rules is clearly more verbose for a common case; otherwise document the existing form and warn on the likely mistake

## Tech stack

TypeScript / Node.js LTS / pnpm workspaces / Vite / unified (remark) / KaTeX / Shiki / Playwright (Chromium) / pptxgenjs / CodeMirror 6 + Preact (editor) / Vitest
