/**
 * `::include{src=path other=params}` (design §2.7). Expanded on the mdast before slides are
 * split, so an included file may contain `---` and become several slides.
 *
 * - `src` is relative to the including file; relative image URLs inside are rebased
 * - frontmatter in an included file is an error (deck settings live in the root only)
 * - cycles are detected; included files become watch dependencies
 * - other attributes are parameters: `{{name}}` in the included text is replaced (names
 *   that are not parameters are left for the normal template pass)
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Root, RootContent } from "mdast";
import type { LeafDirective } from "mdast-util-directive";
import { visit } from "unist-util-visit";
import type { Diagnostic } from "./types.js";
import { fileOf, rebaseUrls, stampFile } from "./source-map.js";
import { stringify } from "./template.js";

export interface IncludeEnv {
  /** Parse Markdown with the deck's processor (plugins' syntax, block attrs). */
  parse: (src: string, srcFile?: string) => Promise<Root>;
  deckDir: string;
  /** Root deck file (fallback for nodes without a file). */
  file: string;
  diagnostics: Diagnostic[];
  files: Set<string>;
  /** file → source text (slide splitting looks at the raw `---`) */
  sources: Map<string, string>;
}

type Parent = { children: RootContent[] };

export async function expandIncludes(parent: Parent, env: IncludeEnv, stack: string[] = [env.file]): Promise<void> {
  for (let i = 0; i < parent.children.length; i++) {
    const node = parent.children[i]!;
    if (node.type === "leafDirective" && node.name === "include") {
      const nodes = await loadInclude(node, env, stack);
      parent.children.splice(i, 1, ...nodes);
      i += nodes.length - 1;
      continue;
    }
    if ("children" in node && Array.isArray(node.children)) await expandIncludes(node as Parent, env, stack);
  }
}

async function loadInclude(node: LeafDirective, env: IncludeEnv, stack: string[]): Promise<RootContent[]> {
  const from = fileOf(node, env.file);
  const at = { file: from, line: node.position?.start.line, column: node.position?.start.column };
  const fail = (code: string, message: string) => {
    env.diagnostics.push({ severity: "error", code, message, source: at });
    return [];
  };
  const { src, ...params } = node.attributes ?? {};
  if (!src) return fail("include", "`::include` needs `src=path`");

  const abs = path.resolve(path.dirname(from), src);
  env.files.add(abs);
  if (stack.includes(abs)) {
    const chain = [...stack.slice(stack.indexOf(abs)), abs].map((f) => path.relative(env.deckDir, f)).join(" → ");
    return fail("include-cycle", `include cycle: ${chain}`);
  }
  if (!existsSync(abs) || !statSync(abs).isFile()) return fail("include-not-found", `included file not found: ${src}`);

  const text = readFileSync(abs, "utf8");
  env.sources.set(abs, text);
  const tree = await env.parse(text, abs);
  stampFile(tree, abs);

  const children: RootContent[] = [];
  for (const n of tree.children) {
    if (n.type === "yaml") {
      env.diagnostics.push({
        severity: "error",
        code: "include-frontmatter",
        message: `frontmatter is not allowed in an included file (deck settings belong to the root deck): ${src}`,
        source: { file: abs, line: 1 },
      });
      continue;
    }
    children.push(n);
  }
  const holder: Root = { type: "root", children };
  rebaseUrls(holder, path.dirname(abs), env.deckDir);

  const names = Object.keys(params);
  if (names.length) {
    const re = new RegExp(String.raw`\{\{\s*(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")).join("|")})\s*\}\}`, "g");
    const sub = (s: string) => s.replace(re, (_, k: string) => stringify(params[k] ?? ""));
    visit(holder, (n) => {
      if (n.type === "text") n.value = sub(n.value);
      else if (n.type === "containerDirective" || n.type === "leafDirective" || n.type === "textDirective") {
        for (const [k, v] of Object.entries(n.attributes ?? {})) if (typeof v === "string") n.attributes![k] = sub(v);
      }
    });
  }

  await expandIncludes(holder, env, [...stack, abs]);
  return holder.children;
}
