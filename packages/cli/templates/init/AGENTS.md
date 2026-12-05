<!-- slider-deck: this block was written by slider init. Instructions for AI agents (Codex, Cursor, Copilot, Gemini, Claude, ...) -->
## slider deck

This directory is a slider deck (a slide tool written in Markdown). The deck is `%%DECK%%` (together with its `::include` files, `components/` and `themes/`).

**Before writing or editing the deck, always read these two files:**

- [.agents/skills/slider-deck/SKILL.md](.agents/skills/slider-deck/SKILL.md) — workflow, writing guidelines, common mistakes
- [.agents/skills/slider-deck/reference.md](.agents/skills/slider-deck/reference.md) — syntax reference

Key points:

- One message per slide. The title states the message as a sentence. 3–5 bullets
- No colors, sizes, coordinates or raw HTML. Refer to layout, slot and style names (the names in the theme's `theme.yaml`)
- When text overflows, cut or split it instead of relying on shrinking
- Columns or cards inside a slot: `:::cols` / `:::grid`; a cell of several blocks is wrapped in `:::block`; figures replaced step by step: `:::swap`
- Edit the files with your own tools. If the `slider` MCP server is connected, use it to outline, render and check the deck (`deck_outline`, `render_slide`, `render_overview`, `check_deck`); see the skill
- Check after writing: `make doctor` (aim for zero warnings) and `make png`, then look at the images in `out/`. Without `make`: `slider doctor %%DECK%%` / `slider export %%DECK%% --png -o out`. After writing steps: `make steps` (`slider steps %%DECK%%`) lists what happens at each step
<!-- /slider-deck -->
