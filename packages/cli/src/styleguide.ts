import path from "node:path";
import { LAYOUTS, loadTheme, resolveThemeDir, type Diagnostic, type Theme } from "@slider/core";
import { builtinPlugins, builtinThemes } from "./server.js";

/**
 * Theme style guide (design §3.4): a deck that shows everything a theme styles — every layout
 * with every slot, every paragraph and char style, the Markdown elements, tokens, and the
 * outputs of the built-in plugins (diagram types, code, math, mermaid). For developing a theme
 * and as the golden deck of visual regression tests.
 *
 * It is plain Markdown: written to a file, then previewed / exported like any deck.
 */
export interface StyleguideOptions {
  /** Theme name (built-in or `themes/<name>` next to the output) or a theme directory */
  theme: string;
  /** Where the deck will be written (relative theme paths are made relative to it) */
  outFile: string;
}

export interface StyleguideResult {
  markdown: string;
  theme: Theme;
  diagnostics: Diagnostic[];
}

/** Present in every generated deck (so regenerating may overwrite it) */
export const STYLEGUIDE_MARK = "slider styleguide で生成";

/** Sample text that is long enough to show line height and wrapping. */
const SAMPLE = "吾輩は猫である。The quick brown fox jumps over the lazy dog.";

const MAIN_SLOTS = new Set(["body", "left", "right"]);

/** Placeholder image (inline SVG, no file needed) for the media layout. */
const PLACEHOLDER =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"><rect width="800" height="500" fill="#e5e7eb"/><path d="M0 0L800 500M800 0L0 500" stroke="#9ca3af" stroke-width="4"/><text x="400" y="260" font-family="sans-serif" font-size="48" text-anchor="middle" fill="#4b5563">800 × 500</text></svg>',
  );

export function styleguideMarkdown(opts: StyleguideOptions): StyleguideResult {
  const diagnostics: Diagnostic[] = [];
  const outDir = path.dirname(path.resolve(opts.outFile));
  const dir = resolveThemeDir(opts.theme, { deckDir: outDir, builtinThemes: builtinThemes() });
  if (!dir) throw new Error(`theme not found: ${opts.theme}`);
  const { theme } = loadTheme(dir, diagnostics);
  const builtin = builtinThemes()[opts.theme] && path.resolve(builtinThemes()[opts.theme]!) === path.resolve(dir);
  const themeRef = builtin ? opts.theme : relPath(outDir, dir);

  const slides: string[] = [];
  const add = (s: string) => slides.push(s.trim());

  add(`::slide{layout=title}

# ${theme.name} スタイルガイド

テーマの全レイアウト・スタイル・要素

::notes[${STYLEGUIDE_MARK}。テーマを変えたら書き出して前回と比べる(ビジュアル回帰)]`);

  // ---- layouts ---------------------------------------------------------------
  add(`::slide{layout=section toc="レイアウト"}

# レイアウト

全 ${Object.keys(LAYOUTS).length} 種と各スロット`);
  for (const [name, contract] of Object.entries(LAYOUTS)) {
    const params = Object.fromEntries(Object.entries(theme.layouts[name]?.params ?? {}).map(([k, v]) => [k, v.default]));
    const paramText = Object.entries(params)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => ` ${k}=${v}`)
      .join("");
    const body: string[] = [];
    for (const slot of contract.slots) {
      if (slot === "title") continue;
      // main slots get a paragraph and a list; heads, captions and the like a short line
      const content =
        slot === "media"
          ? `![placeholder](${PLACEHOLDER})`
          : MAIN_SLOTS.has(slot)
            ? `\`${slot}\` スロット — ${SAMPLE}\n\n- 箇条書き\n- もう一つ`
            : `\`${slot}\` スロット`;
      body.push(`:::${slot}\n${content}\n:::`);
    }
    const title = contract.slots.includes("title") ? `# layout: ${name}\n\n` : "";
    const params2 = contract.params.length ? `パラメータ: ${contract.params.map((p) => `\`${p}\``).join(", ")}` : "";
    add(`::slide{layout=${name}${paramText}}

${title}${body.join("\n\n")}
${params2 ? `\n::notes[${params2}]` : ""}${name === "blank" ? "\n::notes[blank: スロットなし]" : ""}`);
  }

  // ---- styles ----------------------------------------------------------------
  add(`::slide{layout=section toc="スタイル"}

# スタイル

段落スタイル・文字スタイル・トークン`);
  const para = Object.keys(theme["paragraph-styles"]);
  for (const [i, chunk] of chunks(para, 6).entries()) {
    add(`# 段落スタイル${chunks(para, 6).length > 1 ? ` (${i + 1})` : ""}

${chunk.map((s) => `\`.${s}\` ${SAMPLE} {.${s}}`).join("\n\n")}`);
  }
  const chars = Object.keys(theme["char-styles"]);
  if (chars.length) {
    add(`# 文字スタイル

${chars.map((c) => `- \`:${c}[…]\` — 本文の中の :${c}[${c} のサンプル Sample] です`).join("\n")}`);
  }
  const tokens = Object.entries(theme.tokens);
  if (tokens.length) {
    const rows = tokens.map(([k, v]) => {
      const swatch = /^color-/.test(k) ? `<span style="display:inline-block;width:1.6em;height:0.9em;vertical-align:middle;border:1px solid #8884;background:var(--${k})"></span>` : "";
      return `| \`--${k}\` | \`${String(v).replace(/\|/g, "\\|")}\` | ${swatch} |`;
    });
    add(`# トークン

| トークン | 値 | |
|---|---|---|
${rows.join("\n")}`);
  }

  // ---- elements --------------------------------------------------------------
  add(`::slide{layout=section toc="要素"}

# Markdown の要素`);
  add(`# 見出しとリスト

## 見出し 2
### 見出し 3

- 箇条書き **強調** と *斜体* と \`inline code\` と [リンク](https://example.com)
  - 入れ子の項目
    - さらに入れ子
- ~~取り消し~~

1. 番号付き
2. 二つ目`);
  add(`# 表・引用

| 項目 | 説明 | 数値 |
|:---|:---|---:|
| alpha | ${SAMPLE.slice(0, 9)} | 1.0 |
| beta | 二行目 | 22.5 |
| gamma | 三行目 | 333 |

> 引用ブロック。${SAMPLE}
>
> — 出典 {.caption}`);

  const plugins = builtinPlugins();
  add(`# コードと数式

\`\`\`ts
// comment
export function greet(name: string): string {
  const n = 42;
  return \`hello \${name} \${n}\`;
}
\`\`\`

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
$$

インライン数式 $E = mc^2$`);

  add(`# 段階表示

:::steps
- 一つ目(step 1)
- 二つ目(step 2)
- 三つ目(step 3)
:::

::notes[未到達の要素の見え方(.step-future)はテーマで変えられる]`);

  // ---- plugins: diagram types, mermaid -------------------------------------------
  const types = plugins.diagram?.directives?.diagram?.attributes?.type ?? [];
  if (types.length) {
    add(`::slide{layout=section toc="図"}

# 図(diagram)

全 ${types.length} 型`);
    for (const pair of chunks(types, 2)) {
      const parts = pair.map((t, i) => {
        const block = `:::diagram{type=${t}${t === "matrix" ? ' x="効果 →" y="手間 →"' : ""}}\n${diagramSample(t)}\n:::`;
        return i === 0 ? block : `::::right\n${block}\n::::`;
      });
      add(`::slide{layout=${pair.length > 1 ? "two-col" : "content"}}

# diagram: ${pair.join(" / ")}

${parts.join("\n\n")}`);
    }
  }
  add(`# Mermaid

\`\`\`mermaid
flowchart LR
  A[開始] --> B{分岐}
  B -->|yes| C[処理]
  B -->|no| D[終了]
  C --> D
\`\`\``);

  const fm = `---
theme: ${themeRef}
title: ${theme.name} スタイルガイド
author: slider styleguide
date: ""
---`;
  return { markdown: `${fm}\n\n${slides.join("\n\n---\n\n")}\n`, theme, diagnostics };
}

function diagramSample(type: string): string {
  if (type === "hierarchy") return "- ルート\n  - 子 A\n    - 孫 1\n    - 孫 2\n  - 子 B";
  if (type === "matrix") return "- 後回し\n- 計画して\n- 片手間で\n- 今すぐ";
  return "- 収集\n  ログを集める\n- 解析\n- 報告\n- 改善";
}

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

function relPath(from: string, to: string): string {
  const r = path.relative(from, to).split(path.sep).join("/");
  return r.startsWith(".") ? r : `./${r}`;
}
