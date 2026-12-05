# MCP server

`slider mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io/) server on stdio. An AI agent connected to it can read a deck slide by slide, replace, insert and delete slides, check the deck, list its steps, and **look at a rendered slide** — without knowing the command line, and in clients that cannot run commands or edit files (Claude Desktop, for example).

The MCP server and the [AI writing skill](../packages/cli/templates/skills/slider-deck/SKILL.md) work together: the skill says *what* to write (the language, the guidelines), the server gives the tools to *do* it. The server also serves the skill's text (`get_guide`, and the resources `slider://guide/workflow` and `slider://guide/reference`), so an agent without the skill files still gets the guide.

## Setup

The server is part of the `slider` command (npm package `slider-cli`); nothing else to install. Rendering (`render_slide`, `check_deck`) needs the Chromium that `slider setup` downloads, or an installed Chrome with `--browser chrome`.

```sh
slider mcp [deck] [--root <dir>] [--browser <channel>]
```

| Option | Meaning |
|---|---|
| `deck` | the deck used when a tool call does not name one (convenient for a project with one deck) |
| `--root <dir>` | the directory deck paths are resolved against. The server reads and writes only inside it. Default: the working directory |
| `--browser <channel>` | use an installed browser for rendering, e.g. `chrome` |

Register it with your agent. Run the agent in the deck project, or pass `--root` (clients such as Claude Desktop start servers in an unrelated directory).

**Claude Code** (in the deck project):

```sh
claude mcp add slider -- slider mcp slides.md
```

or commit a `.mcp.json` to the project:

```json
{
  "mcpServers": {
    "slider": { "command": "slider", "args": ["mcp", "slides.md"] }
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`), **Cursor** (`.cursor/mcp.json`) and other clients with the same format:

```json
{
  "mcpServers": {
    "slider": { "command": "slider", "args": ["mcp", "--root", "/path/to/my-talk", "slides.md"] }
  }
}
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.slider]
command = "slider"
args = ["mcp", "--root", "/path/to/my-talk", "slides.md"]
```

Without a global install, use `npx`: `"command": "npx", "args": ["-y", "slider-cli", "mcp", …]`, or the project's `node_modules/.bin/slider`.

## Tools

Slides are numbered from **1 in source order, hidden slides and slides made by insert rules included** — the order of `deck_outline`. `page` is the number as presented (hidden slides have none). Every tool takes an optional `deck` (a `.md` path relative to the root).

| Tool | What it does |
|---|---|
| `get_guide` | the writing guide: `topic: "workflow"` (how to plan, write and check; layouts; common mistakes) or `"reference"` (the whole language) |
| `deck_outline` | every slide: number, page, title, layout, steps, the file lines it is written in, problem count; the theme, size and sections |
| `deck_vocabulary` | the names this deck can use: layouts with their slots and parameters, components, character / paragraph / box / step styles, plugin directives, tokens |
| `read_slide` | one slide's Markdown, its file and lines, the file's `version`, and its compile problems |
| `write_slide` | replace one slide's Markdown (several slides separated by `---` split it) |
| `insert_slide` | insert slides after slide `after` (`0` = at the start) |
| `delete_slide` | delete a slide and one `---` next to it |
| `render_slide` | render one slide in headless Chromium and return the PNG, with its render warnings (overflow, fonts) and the slots fit shrank. `step`: `"final"` (default, every step shown), a step number, or `"all"`; `width` (default 1280) |
| `list_steps` | what appears, hides, swaps or moves at each step, with source lines and step problems (as `slider steps`) |
| `check_deck` | `slider doctor`: compile and render problems, missing glyphs, remote images, unused files. `render: false` skips Chromium; `fit_below: 0.9` lists slots shrunk below 90% |

The edit tools return the compile problems of the slides they wrote. Render problems (text still overflowing after shrinking, fonts) appear only when rendering: call `render_slide` after an edit, and `check_deck` before finishing.

A typical session: `get_guide` (once) → `deck_outline` → `read_slide` → `write_slide` → `render_slide` → … → `check_deck`.

## How slides are edited

A slide is the text between the `---` breaks around it (`SlideOutput.span` in the compile result): its `::slide{…}`, body, notes and any `::include` line. `write_slide` replaces exactly those lines and leaves the rest of the file byte for byte; the server writes one blank line after the break before the slide and one before the next break.

- **Included files**: a slide written in an `::include`d file is edited in that file. A slide that starts in one file and ends in another (the deck's text before an `::include` whose file contains breaks) has no lines of its own: `deck_outline` shows `lines: null`, and the edit tools refuse it. Edit the files directly in that case
- **Generated slides**: slides made by an insert rule (a table of contents from the frontmatter's `insert:`) are not editable here either; change the rule or the component
- **Concurrent changes**: `read_slide` returns the `version` of the slide's file (a hash of its content). Pass it to `write_slide` / `insert_slide` / `delete_slide`: if the file changed since (a person typing in the editor, another tool), the edit is refused and the agent reads the slide again. `slider dev` picks up the server's writes like any other save, so a person previewing sees each edit
- **Where it writes**: only deck files and their includes inside the root, with the extensions the GUI editor edits (`.md`, `.yaml`, …)

Tool calls run one at a time, so edits never interleave.

## Protocol notes

- JSON-RPC 2.0, newline-delimited, over stdio; stdout carries only protocol messages (logs go to stderr)
- Capabilities: `tools`, `resources` (the two guides). Protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` (the client's version is used when it is one of these)
- Tool annotations mark the read-only tools (`readOnlyHint`) and the edit tools (`destructiveHint`)
- The browser is started on the first render and kept until the client disconnects (a render takes about half a second after that)
