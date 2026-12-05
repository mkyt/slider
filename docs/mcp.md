# MCP server

`slider mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io/) server on stdio. An AI agent connected to it can outline a deck, read one slide, check the deck, list its steps, and **look at a rendered slide** without knowing the command line.

**The server does not change files.** A deck is plain text, and the agent edits it with its own file tools: its harness already handles reading, changing and permissions. The server is for what the files alone do not give, so it is meant for agents that can edit files.

The MCP server and the [AI writing skill](../packages/cli/templates/skills/slider-deck/SKILL.md) work together: the skill says *what* to write (the language, the guidelines), the server gives the tools to see the result. The server also serves the skill's text (`get_guide`, and the resources `slider://guide/workflow` and `slider://guide/reference`), so an agent without the skill files still gets the guide.

## Setup

The server is part of the `slider` command (npm package `slider-cli`); nothing else to install. Rendering (`render_slide`, `render_overview`, `check_deck`) needs the Chromium that `slider setup` downloads, or an installed Chrome with `--browser chrome`.

```sh
slider mcp [deck] [--root <dir>] [--browser <channel>]
```

| Option | Meaning |
|---|---|
| `deck` | optional: the deck used when a tool call does not name one. Leave it out when the folder holds several decks |
| `--root <dir>` | the directory deck paths are resolved against. The server reads only decks inside it. Default: the working directory |
| `--browser <channel>` | use an installed browser for rendering, e.g. `chrome` |

Register it with your agent. Run the agent in the deck project, or pass `--root` (clients such as Claude Desktop start servers in an unrelated directory).

The registration names no deck: the server serves every deck under its root, and the agent names one in each tool call (`list_decks` lists them). One registration therefore covers a folder with several decks, such as versions of a lecture (`lecture.md`, `lecture-short.md`, `2025/lecture.md`). In a project with a single deck you may add its path (`slider mcp slides.md`) so that calls can leave `deck` out.

A project made with `slider init` already registers the server in `.mcp.json` (the `.mcp.json` below).

**Claude Code** (in the deck project):

```sh
claude mcp add slider -- slider mcp
```

or commit a `.mcp.json` to the project:

```json
{
  "mcpServers": {
    "slider": { "command": "slider", "args": ["mcp"] }
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`), **Cursor** (`.cursor/mcp.json`) and other clients with the same format:

```json
{
  "mcpServers": {
    "slider": { "command": "slider", "args": ["mcp", "--root", "/path/to/my-talks"] }
  }
}
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.slider]
command = "slider"
args = ["mcp", "--root", "/path/to/my-talks"]
```

Without a global install, use `npx`: `"command": "npx", "args": ["-y", "slider-cli", "mcp", …]`, or the project's `node_modules/.bin/slider`.

## Tools

Slides are numbered from **1 in source order, hidden slides and slides made by insert rules included** — the order of `deck_outline`. `page` is the number as presented (hidden slides have none). Every tool takes an optional `deck` (a `.md` path relative to the root).

| Tool | What it does |
|---|---|
| `list_decks` | the decks under the root and two folder levels below it: path (the `deck` to pass) and frontmatter title; `default` marks the deck given to `slider mcp` |
| `get_guide` | the writing guide: `topic: "workflow"` (how to plan, write and check; layouts; common mistakes), `"reference"` (the whole language) or `"themes"` (writing a theme: [themes.md](themes.md)) |
| `deck_outline` | every slide: number, page, title, layout, steps, the file lines it is written in, problem count; the theme, size and sections |
| `deck_vocabulary` | the names this deck can use: layouts with their slots and parameters (`themed`: whether the theme places the layout; otherwise the engine's default placement is used), components, character / paragraph / box / step / slide styles with their declarations, plugin directives, tokens with their values for this deck (engine default → theme → frontmatter) |
| `read_slide` | one slide's Markdown, its file and lines, and its compile problems |
| `render_slide` | render one slide in headless Chromium and return the PNG, with its render warnings (overflow, fonts) and the slots fit shrank. `step`: `"final"` (default, every step shown), a step number, or `"all"`; `width` (default 1280) |
| `render_overview` | several slides (each with every step shown) as one PNG: a grid of thumbnails numbered in source order, slides with text still overflowing framed in red. `slides` (e.g. `"1-16"`, default all, at most 48 per call), `cols` (default 4), `width` (default 1600). Hidden slides are left out |
| `list_images` | image files in the deck's directory and below, with their size in pixels and bytes and whether the deck uses them; paths relative to the deck. `dir` limits the search to one folder, `unused: true` lists only unused images |
| `list_steps` | what appears, hides, swaps or moves at each step, with source lines and step problems (as `slider steps`) |
| `check_deck` | `slider doctor`: compile and render problems, missing glyphs, remote images, unused files. `render: false` skips Chromium; `fit_below: 0.9` lists slots shrunk below 90%. Errors and warnings come first; notes repeated with the same code 3 or more times (such as many `unused-file`) are folded into one entry with a count and examples (`group: false` lists each). `severity: "warning"` leaves out notes (`"error"`: errors only); `slides: "3-5"` keeps findings of those slides |

Render problems (text still overflowing after shrinking, fonts) appear only when rendering: call `render_slide` after an edit, `render_overview` to review many slides at once, and `check_deck` before finishing.

Arguments are checked against each tool's schema: an unknown argument (`render_slide{range: …}`) or a value of the wrong type is an error that names the accepted ones, never silently ignored. Without a `deck` (and no deck given to `slider mcp`), the error lists the decks found under the root, as `list_decks` does.

A typical session: `get_guide` (once) → `deck_outline` → edit the files → `render_slide` → … → `check_deck`.

A slide's lines are the text between the `---` breaks around it (`SlideOutput.span` in the compile result), in the file it is written in, which may be an `::include`d one. Slides made by an insert rule, and slides that start in one file and end in another, have none (`lines: null`).

## Protocol notes

- JSON-RPC 2.0, newline-delimited, over stdio; stdout carries only protocol messages (logs go to stderr)
- Capabilities: `tools`, `resources` (the guides). Protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` (the client's version is used when it is one of these)
- All tools are annotated as read-only (`readOnlyHint`)
- The browser is started on the first render and kept until the client disconnects (a render takes about half a second after that)
