# Writing plugins

A plugin **adds syntax and decides its output** (HTML, CSS, browser-side processing). The built-in math (`plugin-math`), highlighting (`plugin-highlight`), diagrams (`plugin-diagram`) and Mermaid (`plugin-mermaid`) use the same API.

> **The API is provisional (unstable).** It will be frozen after an external plugin has shown it is sufficient (design.md §7.1). Changes are recorded here and in the CHANGELOG.

The specification is [design.md §7](design.md#7-plugins); the types are in `packages/core/src/plugin.ts`.

## First: do you need a plugin?

| You want to | Use |
|---|---|
| repeat a fixed shape of Markdown (quotes, callouts, a table of contents) | a **component** (`components/<name>.md`: a template with variables, each, if and children only) |
| change the look | a **theme** (theme.yaml + CSS, [themes.md](themes.md)) |
| add syntax, transform with computation, use an external library, render in the browser | a **plugin** |

## A minimal example

Put it next to the deck (a deck-local plugin). `slider init --plugin` creates the same thing.

```js
// plugins/badge.mjs
import { fileURLToPath } from "node:url";

export default {
  name: "badge",
  directives: { badge: { kind: "text", attributes: { tone: ["info", "warn", "ok"] } } },
  transform: {
    async directive(node, ctx) {
      const tone = node.attributes?.tone ?? "info";
      return {
        type: "element",
        tagName: "span",
        properties: { className: ["badge", `badge-${tone}`] },
        children: await ctx.toHast(node.children),
      };
    },
  },
  assets: { css: [fileURLToPath(new URL("./badge.css", import.meta.url))] },
};
```

```yaml
# frontmatter of slides.md
plugins: [./plugins/badge.mjs]
```

```markdown
New feature :badge[new] and :badge[beta]{tone=warn}
```

- A plugin is **a plain object, the default export**. `definePlugin()` is an identity function for typing; it is optional
- `slider dev` picks up changes to deck-local plugins and re-imports them (bypassing the ESM cache)
- Write JavaScript (Node imports it directly) with the **`.mjs`** extension (if the `package.json` next to the deck says `"type": "commonjs"`, a `.js` file is loaded as CommonJS and fails). For TypeScript, compile to JS, or rely on Node's type stripping (Node 22.18+ / 24) and point to a `.mts` file
- If the deck project has slider installed (`npm install -D slider-cli`), import the API (`definePlugin`, `stepOf`, `LAYOUTS`, types) from the package: `import { definePlugin, stepOf } from "slider-cli"`. With only a global install or a repository checkout this import fails; write the object as is and read what `stepOf` reads directly (see below)

## Enabling

| Frontmatter | Meaning |
|---|---|
| `plugins: [./plugins/x.mjs]` | a path relative to the deck |
| `plugins: [some-package]` | a package resolvable from the deck (`node_modules`) |
| `plugins: [math]` | a built-in name (built-ins are enabled by default, so this is rarely needed) |
| `<name>: { ... }` | plugin options (validated by `options`) |
| `<name>: false` | disable (built-ins too) |

## The plugin object

```ts
interface SliderPlugin<Options, ThemeSection> {
  name: string;                                   // name of the frontmatter / theme section and of /@plugin/<name>/
  remark?: Pluggable[];                           // syntax extensions (remark-math etc.); apply to the whole deck
  directives?: Record<string, DirectiveSpec>;     // directives the plugin owns
  transform?: Record<string, TransformHandler>;   // mdast → hast
  options?: Schema<Options>;                      // validates the frontmatter `<name>:`
  themeSchema?: { key: string; schema: Schema<ThemeSection> };  // validates the theme's `<key>:`
  assets?: { css?: string[] };                    // CSS for the plugin layer (absolute paths)
  themeCss?: (theme: ThemeSection) => string;     // CSS generated from the theme section (theme layer)
  client?: string;                                // browser module (absolute path)
}
```

### directives

```js
directives: {
  diagram: { kind: "container", attributes: { type: ["process", "cycle"], steps: [] } },
}
```

- `kind`: `container` (`:::name` … `:::/name`) / `leaf` (`::name[...]{...}`) / `text` (`:name[...]{...}`)
- `attributes` are completion hints for the editor (arrays of values; empty means free-form). They are **not validated** (report problems with `ctx.report` in the transform)
- Names you cannot use: the reserved names `slide` `notes` `include` `box` `block` `cols` `grid` `swap` `steps` `step` and slot names. Two plugins owning the same name is an error (no last-one-wins). A component with the same name takes precedence (with a warning)

### transform

Keys are **mdast node types**; values are `(node, ctx) => hast | hast[] | undefined` (may be async).

| Key | Receives |
|---|---|
| `directive` | the directives the plugin owns via `directives` (`node.name`, `node.attributes`, `node.children`) |
| `code:<lang>` | code blocks of that language only (` ```mermaid ` etc.); takes precedence over `code` |
| `code`, `math`, `inlineMath`, `image`, `link`, … | every node of that type |

- **The subtree of an owned node belongs to the plugin** (core does not process its contents). To convert the children normally, use `await ctx.toHast(node.children)` (template variables, paragraph / character styles and other plugins included)
- Returning `undefined` falls back to core's default conversion
- Two plugins owning the same node type is an error. `code` and `code:<lang>` are different keys and can coexist
- An exception becomes a `plugin-error` diagnostic and the node gets the default conversion (the deck keeps rendering)
- Transforms run sequentially in source order. `ctx.state` is scratch space shared per compile and per plugin (used for sharing KaTeX `\gdef` definitions)

Write hast as objects, or use `h()` from `hastscript` (add it as a dependency for a packaged plugin). Raw HTML is `{ type: "raw", value: html }` (plugin-math does this with KaTeX's output).

### ctx (TransformContext)

| Member | Contents |
|---|---|
| `options` | the validated frontmatter `<name>:` (the result of validating `{}` if absent) |
| `theme` | the validated theme section |
| `state` | scratch space (above) |
| `deck` | deck context: `meta` (frontmatter), `slide { index, number, total, id }`, `section`, `outline.sections[]` (`state: done\|current\|upcoming`) |
| `deckDir` | the deck's directory (absolute) |
| `report(message, { severity?, code?, node? })` | report a diagnostic. With `node`, it points at that source position (correct inside included files too). `code` defaults to the plugin name |
| `addFile(file)` | a file the output depends on (watched by `slider dev`). Always register data files the plugin reads |
| `asset(file)` | serve a file to the browser and get its URL relative to the page (`/@asset/…` in dev / export; copied into `assets/` by build). Only files asked for are served / copied |
| `toHast(nodes)` | convert mdast children through the normal pipeline |

### options and themeSchema

Anything with `safeParse(value)` works (zod or hand-written).

```js
options: z.object({ tone: z.enum(["info", "warn"]).default("info") }).strict(),
themeSchema: { key: "badge", schema: z.object({ color: z.string().optional() }).strict() },
themeCss: (t) => (t.color ? `.badge { --badge-color: ${t.color}; }` : ""),
```

When validation fails, slider warns and continues with the result of `safeParse({})` (the schema's defaults).

### CSS

- `assets.css` goes into the **plugin layer** (below the theme). Write the plugin's default look there, with tokens (`var(--color-accent)`) for colors and em for sizes
- `themeCss` goes into the **theme layer**: CSS generated from the theme section (palettes etc.)
- Relative `url()`s in the CSS are served as assets
- Slot fit shrinks `font-size`, so **sizes in em** make diagrams shrink with the text. Take colors from CSS variables on the element (`--badge-color` etc.) so themes can change them

## Browser side (client)

Anything that needs DOM measurement (diagram connectors, Mermaid, overflow checks) is done in a client.

```js
// plugins/stamp-client.js — a self-contained ES module (no imports except type-only ones)
export default {
  selector: ".stamp",                    // called for each matching element in the stage
  async mount(el, ctx) {                 // after fonts and images load, before fit: build DOM
    el.textContent = "…";
  },
  async measure(el, ctx) {               // after fit: measure, draw connectors, warn
    if (el.scrollWidth > el.clientWidth) ctx.warn("stamp-overflow", `slide ${ctx.slide + 1}: …`);
  },
};
```

```js
// plugins/stamp.mjs
client: fileURLToPath(new URL("./stamp-client.js", import.meta.url)),
```

- `ready()` waits for every mount / measure promise, and export captures after that, so **always await asynchronous rendering**
- `ctx`: `slide` (the slide's data-index), `mode` (`present` / `export` / …), `warn(code, message)` (a render warning, shown in the dev overlay, the editor's problem panel and export output)
- Exceptions become `plugin-client` warnings; rendering continues
- Serving: dev / export `import()` `/@plugin/<name>/client.js`. `slider build` (opened from `file://`) embeds the source in the page and imports it from a blob URL, which is why **clients cannot import other files**. For a large library, call `ctx.asset(file)` in the transform, pass the URL in an attribute, and load it with a `<script>` in the client (as plugin-mermaid does)
- Think in logical px: the stage is scaled with `transform: scale()`. Divide `getBoundingClientRect()` values by the stage scale (see plugin-diagram's client); `offsetWidth` and friends are unaffected
- mount may add elements with `data-step` (the renderer re-applies the step state)

## Supporting steps

When a container directive has a `steps` attribute (`:::badge-list{steps}`), core numbers the top-level items of its direct child list (the directive itself stays). The number is `listItem.data.sliderStep` in mdast (`stepOf(item)` just reads it). Put `data-step` on the output element and the renderer hides it until that step.

```js
const step = item.data?.sliderStep;
properties: { className: ["node"], ...(step ? { "data-step": String(step) } : {}) }
```

Besides hiding and showing, an element can **change state** with the steps (as code line highlights do, design §2.9): give it `data-step-seq="0 3 4"` (the step where each state begins) and give its descendants `data-seq-on="0 2"` (the states they are "on" in). At every step the renderer puts `.seq-on` on the descendants that are on in the current state (and `data-seq-state` on the element); style the rest in the plugin CSS. The largest number in `data-step-seq` counts towards the slide's steps. Take the numbers from core so that they line up with the other steps (code blocks: `codeStepsOf(code)`).

## Checking

- Write while watching `slider dev deck.md --open` (plugin, CSS and client changes re-render)
- Diagnostics: `slider doctor deck.md`
- Tests: run `compileDeck` and look at `deck.html` / `deck.diagnostics` (the built-in plugins' `src/index.test.ts` are examples). To include the client, look at the images from `slider export --png`

```ts
import { compileDeck } from "slider-cli";
const deck = await compileDeck({ file, source: "---\nplugins: [./badge.mjs]\n---\n\n:badge[x]\n", plugins: {}, defaultPlugins: [] });
expect(deck.html).toContain('class="badge badge-info"');
```

## Making a plugin built-in

1. Create `packages/plugin-<name>/` (start from `plugin-diagram`: `package.json` with `files`, `tsconfig.json`, `src/index.ts`, `src/client.ts`, CSS)
2. Add it to the dependencies of `packages/cli/package.json`, the references of `packages/cli/tsconfig.json` and the root `typecheck` script
3. Add it to `builtinPlugins()` in `packages/cli/src/server.ts` (enabled by default)
4. Specify it in design.md §7, show it in `examples/demo.md`, and add its variants to `styleguide.ts` if it has any
