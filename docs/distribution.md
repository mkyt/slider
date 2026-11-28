# Distribution

How slider is made usable outside this repository: the options considered and the decision. The procedure itself is in [releasing.md](releasing.md).

## Decision

| Stage | Method | When |
|---|---|---|
| **0** | Clone the repository, build, and `pnpm add -g "link:$PWD"` (in `packages/cli`) to put `slider` on PATH | development |
| **1** | **Publish one npm package, `slider-cli`** (the internal workspace packages bundled inside). Deck projects can pin the version in `devDependencies` | now (prepared; see releasing.md) |
| **2** | A **Docker image** for export (Node + bundled fonts + a fixed Chromium) | once export runs in CI or visual regression tests start |

A single binary (Node SEA / `bun build --compile`) and Homebrew are rejected (see below).

## Constraints

- Nine workspace packages (`core` `renderer` `cli` `app` 4 × `plugin-*` `theme-minimal`), all `private`, referencing each other with `workspace:*`
- At run time the CLI reads **files**: the renderer bundle (`dist/renderer.js`), the editor (`app/dist/`), themes (`theme.yaml` + CSS + fontsource fonts), plugin CSS and clients, KaTeX CSS, Mermaid's UMD bundle, the init templates. They are found by package name (`require.resolve("@slider/…")`) or relative to each package (`import.meta.url`)
- Export, doctor and `--bake-fit` drive Chromium through Playwright. The browser is not part of the npm package: `slider setup` downloads it (≈ 380 MB, headless shell ≈ 200 MB), or `--browser chrome` uses an installed Chrome
- Size: a production install of the CLI (`pnpm --filter @slider/cli deploy --prod`) was **201 MB / 213 packages**; the largest parts are Playwright (+ core) 33 MB, Shiki ≈ 17 MB, plugin-mermaid 14 MB (5.3 MB of which is the bundled `mermaid.min.js`), Noto Sans JP 6 MB, fontkit 6 MB, KaTeX 4 MB
  - Mermaid ships only its UMD file in `vendor/`; the `mermaid` package is a devDependency. Before that, Mermaid and its dependencies (d3, cytoscape, langium, …) made it **598 MB / 334 packages**
- Node 22 or later
- Name: the command is `slider`. The npm name `slider` is taken by an unrelated package (which has no command), so the package is `slider-cli`

## Options

### A. Clone + global link (stage 0)

```sh
git clone https://github.com/mkyt/slider.git && cd slider && pnpm install && pnpm build
pnpm slider setup
cd packages/cli && pnpm add -g "link:$PWD"  # the first time, `pnpm setup` puts pnpm's global bin on PATH
```

- pnpm 12 removed `pnpm link --global`; `pnpm add -g` with the `link:` protocol makes the same symlink
- Pros: nothing extra to do; changes take effect right away (after `pnpm build`)
- Cons: a build after every pull; every deck uses the same version (an old deck that breaks with a new version goes unnoticed); manual setup on other machines
- The Makefile from `slider init` looks for `node_modules/.bin/slider` first, then `slider` on PATH, so decks need no change when moving to stage 1

### B. Publish each workspace package

Publish `@scope/slider-core` etc. separately with `pnpm publish -r` (`workspace:*` is replaced by real versions on publish).

- Pros: the structure is published as is; external plugins can depend on the core package for types and `stepOf`
- Cons: nine versions to manage. Internal interfaces (the config JSON and page structure between core, renderer and cli) become public boundaries and get harder to change, while the plugin API is still provisional

### C. One package (stage 1, chosen)

One package for publishing, with the internal packages inside it. **Implemented** (`scripts/pack.mjs`; procedure in [releasing.md](releasing.md)).

```
<pkg>/
  bin/ dist/ templates/          the CLI (the `files` of packages/cli)
  node_modules/@slider/*         the internal packages, bundled as they are (bundleDependencies)
  api.js / api.d.ts              the plugin API (`export * from "@slider/core"`)
  package.json                   dependencies: the union of the internal packages' third-party dependencies
```

The first idea was to merge the Node side into one file with esbuild, but **bundling the internal packages as packages** won: every package finds its own assets (CSS, client, vendor files, components, themes) relative to `import.meta.url` or by package name, so keeping the package shapes means no code changes, whereas merging into one file breaks all those relative paths. The CLI's asset lookups are collected in `packages/cli/src/paths.ts`, so the same code runs in the workspace and in the published package.

- Pros: `npm i -g slider-cli` / `npx slider-cli` is all it takes. One version. The internal split can change freely. With `npm i -D slider-cli` in a deck project, deck-local plugins can `import { stepOf } from "slider-cli"`
- Cons: an assembly step for publishing (`pnpm release:pack`); the third-party dependency ranges of the internal packages must agree (pack checks)
- Size (0.1.0): tarball 1.9 MB, 96 MB after npm install
- Chromium: `playwright` is a dependency, the browser is not (no postinstall download). `slider setup` installs the Chromium matching the bundled Playwright. When it is missing, export and doctor point to `slider setup` or `--browser chrome` and exit. Trying an installed Chrome by default was rejected: mismatched versions cause rendering differences

#### Pinning the version per deck

After publishing, `slider init --pin` could create a `package.json` with `devDependencies: { "slider-cli": "^x.y.z" }`. Since the Makefile prefers `node_modules/.bin/slider`, that deck is always exported with the pinned version, and old decks can be re-exported as they looked back then.

### D. Single binary (Node SEA / `bun build --compile`)

- Needs a virtual file system for the assets (renderer, editor, themes, fonts, Mermaid) and a rewrite of all the `require.resolve`-based lookups
- Chromium is still separate (the binary alone cannot export)
- Little benefit for a CLI like this. **Rejected**

### E. Docker image (stage 2)

```dockerfile
FROM mcr.microsoft.com/playwright:v1.65.1-noble   # Chromium and its system libraries
RUN npm i -g slider-cli@x.y.z
WORKDIR /deck
ENTRYPOINT ["slider"]
```

- Fixes the export environment (Chromium version, fonts, OS rendering): the "OS differences → fix with Docker in CI" item of design.md §8.1
- Visual regression tests (comparing style guide PNGs with reference images) run inside it
- Not for everyday dev (the preview runs in the host's browser)

### F. Homebrew tap

It would only wrap the npm package and handle Node and Chromium twice. **Rejected** (npm is enough).

## Checklist

- [x] One place for asset lookups (`cli/src/paths.ts`)
- [x] Package assembly (`scripts/pack.mjs`) and checking it as a user would (`scripts/smoke.mjs`)
- [x] Copy `mermaid.min.js` into `vendor/` in the plugin-mermaid build and load it from there
- [x] Guidance when Chromium is missing, and `slider setup`
- [x] `slider --version`, CHANGELOG, a version bump script
- [x] Name (`slider-cli`, command `slider`) and license (MIT)
- [x] First publish (0.1.0)
- [x] Publishing from GitHub Actions with npm trusted publishing (`.github/workflows/release.yml`)
- [ ] Freeze the plugin API (after writing one external plugin; design.md §7.1)
