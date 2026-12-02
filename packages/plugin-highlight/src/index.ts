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
 *
 * Code block attributes (design §2.9): ```` ```ts {2-3|5|all at=3 lines=true start=12} ````.
 * The line highlight becomes `data-step-seq` on the <pre> and `data-seq-on` on each line; the
 * renderer puts `.seq-on` on the lines of the current state (lines without it are dimmed).
 * The client warns when a code line wraps (slides should not wrap code silently).
 */
import { fileURLToPath } from "node:url";
import { bundledLanguages, createCssVariablesTheme, createHighlighter, type Highlighter } from "shiki";
import { z } from "zod";
import type { Element, ElementContent } from "hast";
import type { Code } from "mdast";
import { codeLang, codeMeta, codeStepsOf, definePlugin, highlightLines, isHighlight } from "@slider/core";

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

const CODE_ATTRS = new Set(["at", "lines", "start"]);

type Report = (message: string, severity?: "warning" | "info") => void;

/** hast className: Shiki gives a string, hastscript an array */
function classList(el: Element): string[] {
  const c = el.properties.className ?? el.properties.class;
  return Array.isArray(c) ? c.map(String) : typeof c === "string" ? c.split(/\s+/).filter(Boolean) : [];
}

/** Apply the attribute block of a code node (§2.9) to the highlighted <pre>. */
export function applyCodeAttrs(pre: Element, node: Code, report: Report): void {
  const meta = codeMeta(node);
  if (!meta) return;
  for (const k of Object.keys(meta.attrs)) {
    if (!CODE_ATTRS.has(k)) report(`unknown code block attribute "${k}" (known: ${[...CODE_ATTRS].join(", ")})`);
  }
  if (meta.id) pre.properties.id = meta.id;
  const code = pre.children.find((c): c is Element => c.type === "element" && c.tagName === "code");
  const lines = (code?.children ?? []).filter((c): c is Element => c.type === "element" && classList(c).includes("line"));
  const classes = [...classList(pre), ...meta.classes];

  const lineNumbers = meta.attrs.lines;
  const start = meta.attrs.start;
  if (lineNumbers !== undefined && lineNumbers !== "true" && lineNumbers !== "false") report(`code block {lines=${lineNumbers}}: expected true or false`);
  let first = 1;
  if (start !== undefined) {
    const n = Number(start);
    if (Number.isInteger(n) && n >= 0) first = n;
    else report(`code block {start=${start}}: expected an integer >= 0`);
  }
  if (lineNumbers === "true" || (start !== undefined && lineNumbers !== "false")) {
    classes.push("has-line-numbers");
    const digits = String(first + Math.max(0, lines.length - 1)).length;
    if (code) code.properties.style = `counter-reset: line ${first - 1}; --line-number-digits: ${digits}`;
  }

  if (meta.highlight) {
    if (!isHighlight(meta.highlight)) {
      report(`code block {${meta.highlight.join("|")}}: a line highlight is line numbers and ranges separated by "," (2,4-5), steps separated by "|", or all / none`);
    } else {
      const steps = codeStepsOf(node);
      // in notes there are no steps: only the first state is shown
      const segments = steps ? meta.highlight : meta.highlight.slice(0, 1);
      const bad = new Set<number>();
      const sets = segments.map((seg) => highlightLines(seg, lines.length, (n) => bad.add(n)));
      if (bad.size) report(`code block highlight: line ${[...bad].sort((a, b) => a - b).join(", ")} is past the last line (${lines.length})`);
      classes.push("has-highlight");
      pre.properties["data-step-seq"] = [0, ...(steps ?? [])].join(" ");
      lines.forEach((line, i) => {
        const on = sets.flatMap((set, k) => (set.has(i + 1) ? [String(k)] : []));
        line.properties["data-seq-on"] = on.join(" ");
      });
    }
  }
  // Shiki sets `class` (a string); keep that key so the attribute order stays the same
  if ("class" in pre.properties) pre.properties.class = classes.join(" ");
  else pre.properties.className = classes;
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
    code: async (node: Code, ctx): Promise<ElementContent> => {
      const pre = await highlight(node.value, codeLang(node), (m) => ctx.report(m, { severity: "info", code: "highlight-lang", node }));
      applyCodeAttrs(pre, node, (m, severity = "warning") => ctx.report(m, { severity, code: "code-attr", node }));
      return pre;
    },
  },
  client: fileURLToPath(new URL("./client.js", import.meta.url)),
});
