/**
 * Source positions across files (include, components, insert rules).
 *
 * mdast positions are relative to the file that was parsed. Nodes that come from another
 * file carry `position.file` (non-standard key); nodes without it belong to the deck file.
 */
import path from "node:path";
import { visit } from "unist-util-visit";
import type { Node, Position } from "unist";

export type FilePosition = Position & { file?: string };

export function fileOf(node: { position?: Position } | undefined, fallback: string): string {
  return (node?.position as FilePosition | undefined)?.file ?? fallback;
}

/** Mark every node of `tree` as coming from `file`. */
export function stampFile(tree: Node, file: string): void {
  visit(tree, (n) => {
    if (n.position) (n.position as FilePosition).file = file;
  });
}

/** Give every node of `tree` the same position (expansion results map to the call site). */
export function stampPosition(tree: Node, position: FilePosition | undefined): void {
  visit(tree, (n) => {
    if (position) n.position = { ...position };
    else delete n.position;
  });
}

const ABSOLUTE_URL = /^([a-z][a-z0-9+.-]*:|\/\/|#|\/)/i;

/**
 * Relative URLs in a file other than the deck are relative to that file. Rewrite them to be
 * relative to the deck directory, which is how the compiler resolves (and serves) them.
 */
export function rebaseUrl(url: string, fromDir: string, deckDir: string): string {
  if (!url || ABSOLUTE_URL.test(url) || fromDir === deckDir) return url;
  const m = /^([^?#]*)(.*)$/.exec(url)!;
  let clean: string;
  try {
    clean = decodeURIComponent(m[1]!);
  } catch {
    clean = m[1]!;
  }
  const rel = path.relative(deckDir, path.resolve(fromDir, clean)).split(path.sep).join("/");
  return encodeURI(rel) + m[2];
}

export function rebaseUrls(tree: Node, fromDir: string, deckDir: string): void {
  if (fromDir === deckDir) return;
  visit(tree, (n) => {
    if (n.type === "image" || n.type === "definition") {
      const x = n as Node & { url: string };
      x.url = rebaseUrl(x.url, fromDir, deckDir);
    } else if (n.type === "leafDirective" && (n as Node & { name: string }).name === "slide") {
      const attrs = (n as Node & { attributes?: Record<string, string | null | undefined> }).attributes;
      if (attrs?.bg && /\.(png|jpe?g|gif|svg|webp|avif)$/i.test(attrs.bg)) attrs.bg = rebaseUrl(attrs.bg, fromDir, deckDir);
    }
  });
}
