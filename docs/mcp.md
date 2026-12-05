# MCP server

`slider mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io/) server on stdio. An AI agent connected to it can outline a deck, read one slide, check the deck, list its steps, and **look at a rendered slide** without knowing the command line.

**The server does not change files.** A deck is plain text, and the agent edits it with its own file tools: its harness already handles reading, changing and permissions. The server is for what the files alone do not give, so it is meant for agents that can edit files.

The MCP server and the [AI writing skill](../packages/cli/templates/skills/slider-deck/SKILL.md) work together: the skill says *what* to write (the language, the guidelines), the server gives the tools to see the result. The server also serves the skill's text (`get_guide`, and the resources `slider://guide/workflow` and `slider://guide/reference`), so an agent without the skill files still gets the guide.

## Setup

The server is part of the `slider` command (npm package `slider-cli`); nothing else to install. Rendering (`render_slide`, `check_deck`) needs the Chromium that `slider setup` downloads, or an installed Chrome with `--browser chrome`.

```sh
slider mcp [deck] [--root <dir>] [--browser <channel>]
```

| Option | Meaning |
|---|---|
| `deck` | the deck used when a tool call does not name one (convenient for a project with one deck) |
| `--root <dir>` | the directory deck paths are resolved against. The server reads only decks inside it. Default: the working directory |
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
| `deck_vocabulary` | the names this deck can use: layouts with their slots and parameters, components, character / paragraph / box / step / slide styles, plugin directives, tokens |
| `read_slide` | one slide's Markdown, its file and lines, and its compile problems |
| `render_slide` | render one slide in headless Chromium and return the PNG, with its render warnings (overflow, fonts) and the slots fit shrank. `step`: `"final"` (default, every step shown), a step number, or `"all"`; `width` (default 1280) |
| `list_steps` | what appears, hides, swaps or moves at each step, with source lines and step problems (as `slider steps`) |
| `check_deck` | `slider doctor`: compile and render problems, missing glyphs, remote images, unused files. `render: false` skips Chromium; `fit_below: 0.9` lists slots shrunk below 90% |

Render problems (text still overflowing after shrinking, fonts) appear only when rendering: call `render_slide` after an edit, and `check_deck` before finishing.

A typical session: `get_guide` (once) → `deck_outline` → edit the files → `render_slide` → … → `check_deck`.

A slide's lines are the text between the `---` breaks around it (`SlideOutput.span` in the compile result), in the file it is written in, which may be an `::include`d one. Slides made by an insert rule, and slides that start in one file and end in another, have none (`lines: null`).

## Protocol notes

- JSON-RPC 2.0, newline-delimited, over stdio; stdout carries only protocol messages (logs go to stderr)
- Capabilities: `tools`, `resources` (the two guides). Protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` (the client's version is used when it is one of these)
- All tools are annotated as read-only (`readOnlyHint`)
- The browser is started on the first render and kept until the client disconnects (a render takes about half a second after that)
