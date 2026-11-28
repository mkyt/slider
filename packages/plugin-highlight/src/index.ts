/**
 * plugin-highlight: fenced code blocks highlighted with Shiki at build time.
 *
 * Uses Shiki's css-variables theme: tokens are `--shiki-token-*` custom properties, so the
 * colours come from the slider theme (design §7). Theme section:
 *
 *   highlight:
 *     tokens: { keyword: var(--color-accent), comment: "#888", background: "#f6f6f6" }
 *
 * Deck frontmatter `highlight: false` disables it (plain <pre><code>).
 * The client warns when a code line wraps (slides should not wrap code silently).
 */
import { fileURLToPath } from "node:url";
import { bundledLanguages, createCssVariablesTheme, createHighlighter, type Highlighter } from "shiki";
import { z } from "zod";
import type { Element, ElementContent } from "hast";
import type { Code } from "mdast";
import { definePlugin } from "@slider/core";

const TOKEN_NAMES = [
  "foreground",
  "background",
  "keyword",
  "comment",
  "string",
  "string-expression",
  "constant",
  "function",
  "parameter",
  "punctuation",
  "link",
] as const;

const ThemeSection = z
  .object({
    tokens: z.partialRecord(z.enum(TOKEN_NAMES), z.union([z.string(), z.number()])).default({}),
  })
  .strict();
type ThemeSection = z.infer<typeof ThemeSection>;

const Options = z.object({}).strict();
type Options = z.infer<typeof Options>;

const THEME = "css-variables";
const PLAIN = new Set(["", "text", "txt", "plain", "plaintext"]);

let highlighter: Promise<Highlighter> | undefined;
function getHighlighter(): Promise<Highlighter> {
  highlighter ??= createHighlighter({
    themes: [createCssVariablesTheme({ name: THEME, variablePrefix: "--shiki-", fontStyle: true })],
    langs: [],
  });
  return highlighter;
}

/** Highlight `code` as `lang`; unknown languages fall back to plain text (reported). */
export async function highlight(code: string, lang: string, report: (m: string) => void = () => {}): Promise<Element> {
  const hl = await getHighlighter();
  let use = lang.toLowerCase();
  if (PLAIN.has(use)) use = "text";
  else if (!(use in bundledLanguages)) {
    report(`unknown code language "${lang}"; rendered as plain text`);
    use = "text";
  } else if (!hl.getLoadedLanguages().includes(use)) {
    await hl.loadLanguage(use as keyof typeof bundledLanguages);
  }
  const root = hl.codeToHast(code, { lang: use, theme: THEME });
  const pre = root.children.find((c): c is Element => c.type === "element" && c.tagName === "pre");
  if (!pre) throw new Error("shiki returned no <pre>");
  delete pre.properties.tabindex;
  pre.properties["data-lang"] = use === "text" ? undefined : use;
  return pre;
}

export default definePlugin<Options, ThemeSection>({
  name: "highlight",
  options: Options,
  themeSchema: { key: "highlight", schema: ThemeSection },
  assets: { css: [fileURLToPath(new URL("../highlight.css", import.meta.url))] },
  themeCss: (theme) => {
    const entries = Object.entries(theme.tokens);
    if (!entries.length) return "";
    const name = (k: string) => (k === "foreground" || k === "background" ? `--shiki-${k}` : `--shiki-token-${k}`);
    return `  .shiki {\n${entries.map(([k, v]) => `    ${name(k)}: ${v};`).join("\n")}\n  }\n`;
  },
  transform: {
    code: async (node: Code, ctx): Promise<ElementContent> =>
      highlight(node.value, node.lang ?? "", (m) => ctx.report(m, { severity: "info", code: "highlight-lang", node })),
  },
  client: fileURLToPath(new URL("./client.js", import.meta.url)),
});
