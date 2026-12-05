# HACKING

A guide for people (and AI agents) working on slider. The deck language is specified in [docs/language.md](docs/language.md), the rest of the design (and the reasons for decisions) in [docs/design.md](docs/design.md); changes are recorded in [CHANGELOG.md](CHANGELOG.md). This file is the map: where things are, how data flows, and how to change things.

## Design principles

1. **Structure lives in the deck, looks live in the theme, and missing pieces never break rendering.** A deck only uses names (layouts, slots, styles, tokens). Anything unknown or missing produces a diagnostic (`Diagnostic`) and falls back; rendering never stops
2. **A small core; features are plugins.** Math, highlighting, diagrams and Mermaid use the same API as external plugins (dogfooding). Something belongs in core only if slides cannot work without it, or if every plugin depends on it
3. **One rendering path.** Preview, presentation, export and the editor preview all render the output of the same `renderPage` with the same renderer. No export-only or preview-only rendering code; the only differences are the `?mode=` / `?embed=` behaviors
4. **General mechanisms over ad-hoc special cases.** The table of contents is "deck context + logic-less template + insert rule"; there is no TOC-specific code

When in doubt, decide in this order. The reasons behind the main decisions are in the relevant sections of design.md.

## Repository layout

```
packages/
  core/              Node side: Markdown → hast + CSS (no DOM)
    src/compile.ts     the pipeline (compileDeck)
    src/theme.ts       theme schema, loading, CSS generation; LAYOUTS (the layout contract)
    src/plugin.ts      plugin API (types, resolution, conflict detection)
    src/components.ts  components (Markdown templates): resolution and expansion
    src/template.ts    {{var}} / each / if / children
    src/include.ts     ::include expansion and source mapping
    src/steps.ts       step numbering
    src/step-map.ts    step map (what happens at each step, from the output) and its checks
    src/block-attrs.ts block attributes {.lead #id k=v}
    src/fences.ts      pairing container fences before parsing (`:::/name`, innermost `:::`)
    src/page.ts        renderPage (assembles the HTML page; shared by dev / export / build)
    src/engine-css.ts  CSS of the engine layer (slide, slots, grid)
    components/        built-in components (agenda.md)
  renderer/          browser side (bundled by vite → dist/renderer.js)
    src/index.ts       DOM, scale, fit, steps, ready, window.slider API, window sync
    src/presenter.ts   presenter view (?mode=presenter)
    src/controls.ts    overview (o), go to (g), fullscreen (f), blackout (b), swipe
    src/print.ts       print-only structure: handout view, PDF outline marks
    src/dev.ts         warning overlay, live reload (dev only)
  cli/               the slider command
    src/index.ts       commander definitions
    src/server.ts      serveDeck (serving shared by dev and export), built-in plugins
    src/export.ts      PDF / PNG / PPTX / handout / notes with headless Chromium
    src/range.ts       --range parsing
    src/build.ts       static HTML (--bake-fit)
    src/doctor.ts      checks
    src/steps.ts       slider steps (the step map as text / JSON)
    src/mcp.ts         slider mcp (MCP server on stdio: tools over compile / doctor / render)
    src/slide-edit.ts  replacing / inserting / deleting one slide in a file by its span
    src/styleguide.ts  theme style guide deck
    src/init.ts        project scaffolding (copies templates/)
    src/paths.ts       where run-time assets are (renderer, editor, themes, templates, version). Look them up nowhere else
    src/browser.ts     launching Chromium (with guidance when missing), slider setup
    templates/         init templates (including AGENTS.md), example plugin, AI writing skill
                       (skills/slider-deck, also linked from the repository's .agents/skills/)
  app/               editor (Vite + Preact + CodeMirror 6 → dist/, served by the dev server at /@app/)
    src/boxdrag.ts     dragging / resizing placed boxes in the preview (DOM); boxedit.ts is its pure part
  plugin-math/       KaTeX
  plugin-highlight/  Shiki (css-variables theme)
  plugin-diagram/    :::diagram (process / cards / matrix / cycle / hierarchy)
  plugin-mermaid/    ```mermaid (rendered in the browser; the build copies mermaid.min.js into vendor/,
                     mermaid itself is a devDependency)
themes/minimal/      built-in theme (theme.yaml + extra.css; fonts from fontsource)
examples/demo.md     golden deck (uses every feature, including a CJK sample; export it and look after changes)
scripts/             pack.mjs (assembles the npm package), smoke.mjs (installs and runs it),
                     version.mjs (version and CHANGELOG)
CHANGELOG.md         user-visible changes (add to Unreleased)
docs/                language.md (language spec), design.md (architecture, decisions), themes.md, plugins.md, mcp.md, distribution.md, releasing.md
```

## Pipeline

```
deck.md
 │ core: compileDeck (packages/core/src/compile.ts)
 ├─ frontmatter → resolve theme (theme.ts) and plugins (plugin.ts)
 ├─ parse with remark (gfm, directive, plugin remark plugins, block attributes)
 ├─ expand ::include (include.ts; nodes keep position.file)
 ├─ split slides (`---` at the root), read ::slide
 ├─ insert rules → outline (deck context)
 ├─ per slide: expand components → number steps → assign slots
 ├─ plugin transforms (owned node types and directives) → hast
 └─ theme CSS (@layer engine, plugin, theme, deck, slide)
 ↓ CompiledDeck { html, css, slides, diagnostics, files, assets, vocabulary, outline }
 │ core: renderPage → HTML page (config JSON in #slider-config)
 │ cli: serveDeck serves /, /@deck.css, /@renderer/*, /@asset/*, /@plugin/*, /@deck/*
 ↓
 renderer (browser): ready()
   fonts.ready → decode images → client mount → fit (binary search, 0.05 steps, fit-group)
   → client measure → step state → window.__sliderReady = { fitScales, warnings }
 ↓
 display (dev / presentation / presenter view / editor iframe), export (Playwright waits for __sliderReady)
```

- **Two kinds of diagnostics**: compile diagnostics (core's `Diagnostic`, with a source position) and render warnings (the renderer's `RenderWarning`, with a slide number). The dev overlay, the editor's problem panel, doctor and export all show both in the same form
- **What `slider dev` watches is the compile result's `files`.** Every file you read (images, components, plugin files) must go into `files` (plugins use `ctx.addFile`); otherwise dev misses changes
- **Asset URLs**: theme / library assets are `/@asset/<dir hash>/<file>`, files under the deck are `/@deck/<relative path>`. `build` copies them into `assets/` and `deck/` with relative URLs. Add assets through `registerAsset` / `ctx.asset`, never by writing URLs

## Workflow

```sh
pnpm install
pnpm build          # all packages (core / plugins with tsc, renderer / app with vite)
pnpm typecheck
pnpm test           # vitest (packages/*/src/**/*.test.ts)
pnpm slider setup   # once: Chromium for export

pnpm dev            # build + preview examples/demo.md
pnpm edit           # build + editor
pnpm demo           # build + export the demo to PDF / PNG (examples/out/)
pnpm slider <cmd>   # run the built CLI (e.g. pnpm slider doctor examples/demo.md)
```

- Packages reference each other's **dist** (`exports` points to `dist/`). After changing core, run `pnpm build` before testing or running the CLI (`tsc -b` rebuilds references incrementally)
- renderer / app changes need a vite build (the dev server serves the built bundles; Vite is not used at run time)
- Verify with unit tests plus a look at the exported `examples/demo.md`. After theme or rendering changes, also export `pnpm slider styleguide minimal -o examples/out/styleguide.md`

### Tests

| Where | What |
|---|---|
| `core/src/*.test.ts` | compilation (slots, templates, include, components, steps, reference definitions) |
| `renderer/src/*.test.ts` | pure functions of the step state and the controls (go to, overview grid) |
| `plugin-*/src/index.test.ts` | transform output |
| `cli/src/*.test.ts` | serving, notes to text, styleguide, doctor, init, release readiness |
| `app/src/app.test.ts` | source mapping, completion, box editing (attribute blocks, coordinates, snapping) |

Things that need Chromium (fit, render warnings, export) are not unit tested; they are checked by exporting the demo and the style guide. There are no visual regression tests yet.

## Making changes

### Adding syntax

1. First check whether **an existing general mechanism** covers it (components, plugins, themes). Adding to core is the last resort
2. If you add it, write the specification in language.md first (and the reason in design.md §2)
3. Directive names must not collide with reserved names (`RESERVED_DIRECTIVES`) or slot names
4. Invalid input produces a diagnostic and a fallback, never an exception that stops rendering
5. For editor completion, expose it through `vocabulary` (compile.ts) or `DirectiveSpec.attributes`

### Adding a plugin

See [docs/plugins.md](docs/plugins.md). To make it built-in, create `packages/plugin-<name>/` and add it to `builtinPlugins()` in `cli/src/server.ts`, to the cli dependencies and `tsconfig.json` references, and to the root `typecheck` script.

### Themes and layouts

See [docs/themes.md](docs/themes.md). **Layout kinds and slot names are an engine contract** (`LAYOUTS` in theme.ts). Adding one affects every theme, editor completion and the style guide, so change language.md §6 and design.md §3.1 first.

### CLI commands

Add them with commander in `cli/src/index.ts`, with the implementation as a function in its own file (so tests can call it). Commands that need Chromium use `openDeckPage()` from `export.ts` (serve + launch + wait for ready).

## Conventions

- **Add user-visible changes to `## [Unreleased]` in `CHANGELOG.md`** (syntax, commands, options, API, rendering). Releases: [docs/releasing.md](docs/releasing.md)
- When you add a file read at run time (an asset), add it to `files` in that package's `package.json` (the published package only contains `files`). Look it up from the CLI through `paths.ts`
- **When the specification changes, update language.md (the language) or design.md (the rest)**, and record the reasons and rejected alternatives in design.md (the code cannot tell them). A new diagnostic code goes into language.md Appendix A
- Commit directly on main
- When adding dependencies, mind pnpm's `minimumReleaseAge`: adding a version released very recently makes pnpm silently add an exclusion to `pnpm-workspace.yaml`. Don't keep the exclusion; use a version old enough instead
- Documentation, comments, identifiers and commit messages are in English (`README.ja.md` is the only Japanese document)
- Browser code (renderer, plugin clients) may assume Chromium, but must also work from `file://` (`slider build`): no module imports, CORS applies

## Known pitfalls

- KaTeX HTML and CSS must come from **the same version** (rehype-katex bundles its own KaTeX, which broke subscripts)
- mdast-util-to-hast only sees reference definitions inside the tree it is given (after splitting slides, `[text][id]` would not resolve → core passes the definitions to every slot)
- `file://` cannot load module scripts or `import()` → build inlines CSS and the renderer; plugin clients are loaded from blob URLs
- Mermaid's SVG carries its own `font-size: 16px` (its size is set by the em width of the outer div)
- pptxgenjs types are treated as CJS (`(mod.default ?? mod)`)
- Per-character system font fallback depends on the first font in the list (so the glyph check reads cmaps instead of comparing renderings)
- Running `pnpm --filter … deploy --prod` inside the repository prunes the root node_modules to production dependencies (`pnpm install` restores them)
