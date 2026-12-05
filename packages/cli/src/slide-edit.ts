/**
 * Editing one slide of a deck file as text, by its source span (`SlideOutput.span`: the lines
 * between the `---` breaks around it). Used by `slider mcp`. Pure functions on the file text, so
 * the result keeps everything else byte for byte; the caller recompiles to find the new spans.
 *
 * Layout of the text written: a blank line after the break before the slide, the slide's
 * Markdown without leading / trailing blank lines, a blank line before the next break.
 */
export interface Span {
  start: number;
  end: number;
}

export class SlideEditError extends Error {}

/** Lines of `text` without the final newline, and whether there was one. */
function splitLines(text: string): { lines: string[]; eol: boolean } {
  const lines = text.split("\n");
  const eol = lines.length > 1 && lines.at(-1) === "";
  if (eol) lines.pop();
  return { lines, eol };
}

function join(lines: string[], eol: boolean): string {
  return lines.join("\n") + (eol || lines.length ? "\n" : "");
}

/** The Markdown of a slide (blank lines around it trimmed, line endings normalized). */
export function bodyLines(markdown: string): string[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && !lines[0]!.trim()) lines.shift();
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  return lines;
}

const BREAK = /^-{3,}\s*$/;

/** The slide's text as written (without the blank lines around it). */
export function slideText(text: string, span: Span): string {
  const { lines } = splitLines(text);
  return bodyLines(lines.slice(span.start - 1, span.end).join("\n")).join("\n");
}

export interface EditResult {
  text: string;
  /** Lines (1-based, inclusive) of the new text that hold what was written */
  start: number;
  end: number;
}

function check(lines: string[], span: Span) {
  if (span.start < 1 || span.end > lines.length || span.start > span.end + 1) {
    throw new SlideEditError(`slide lines ${span.start}-${span.end} are outside the file (${lines.length} lines); the file changed, read it again`);
  }
}

function nonEmpty(markdown: string): string[] {
  const body = bodyLines(markdown);
  if (!body.length) throw new SlideEditError("the Markdown is empty (to remove a slide, delete it)");
  return body;
}

/**
 * Replace the slide with `markdown`. The Markdown may hold several slides separated by `---`
 * lines (with blank lines around them): the slide is then split.
 */
export function replaceSlide(text: string, span: Span, markdown: string): EditResult {
  const { lines, eol } = splitLines(text);
  check(lines, span);
  const body = nonEmpty(markdown);
  const lead = span.start > 1 ? [""] : [];
  const trail = span.end < lines.length ? [""] : [];
  const out = [...lines.slice(0, span.start - 1), ...lead, ...body, ...trail, ...lines.slice(span.end)];
  const start = span.start + lead.length;
  return { text: join(out, eol), start, end: start + body.length - 1 };
}

/** Insert `markdown` as a new slide after (or before) the slide at `span`. */
export function insertSlide(text: string, span: Span, markdown: string, where: "after" | "before"): EditResult {
  const { lines, eol } = splitLines(text);
  check(lines, span);
  const body = nonEmpty(markdown);
  if (where === "after") {
    let end = span.end;
    while (end >= span.start && !lines[end - 1]!.trim()) end--;
    const hasNext = span.end < lines.length;
    const add = ["", "---", "", ...body, ...(hasNext ? [""] : [])];
    const out = [...lines.slice(0, end), ...add, ...lines.slice(span.end)];
    const start = end + 4;
    return { text: join(out, eol), start, end: start + body.length - 1 };
  }
  let start = span.start;
  while (start <= span.end && !lines[start - 1]!.trim()) start++;
  const lead = span.start > 1 ? [""] : [];
  const add = [...lead, ...body, "", "---", ""];
  const out = [...lines.slice(0, span.start - 1), ...add, ...lines.slice(start - 1)];
  const first = span.start + lead.length;
  return { text: join(out, eol), start: first, end: first + body.length - 1 };
}

/** Remove the slide and one of the breaks around it. */
export function deleteSlide(text: string, span: Span): EditResult {
  const { lines, eol } = splitLines(text);
  check(lines, span);
  let out: string[];
  let at: number;
  if (span.end < lines.length && BREAK.test(lines[span.end]!)) {
    // the slide and the break after it; the next slide's leading blank line stays
    out = [...lines.slice(0, span.start - 1), ...lines.slice(span.end + 1)];
    at = span.start;
  } else if (span.start > 1 && BREAK.test(lines[span.start - 2]!)) {
    // the last slide of the file: the break before it, and blank lines left at the end
    out = lines.slice(0, span.start - 2);
    while (out.length && !out.at(-1)!.trim()) out.pop();
    at = out.length;
  } else {
    throw new SlideEditError("this slide has no `---` break next to it (it is the only slide of its file); edit the file instead");
  }
  return { text: join(out, eol), start: at, end: at - 1 };
}
