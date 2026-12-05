import type { Processor } from "unified";
import type { Code, Construct, Effects, Extension, State, TokenizeContext } from "micromark-util-types";
import type { CompileContext, Extension as FromMarkdownExtension, Token } from "mdast-util-from-markdown";

/**
 * Subscript `~x~` and superscript `^x^`, as in Pandoc (`H~2~O`, `10^-3^`).
 *
 * The text between the markers has no spaces or line breaks (write `\ ` for a space) and no
 * other markup; a backslash escapes the next punctuation character (`2\^10`). `~~x~~` stays
 * strikethrough (GFM's single-tilde strikethrough is turned off, see compile.ts). A lone `~` or
 * `^` (`~10 min`, `x^2`) is plain text. Inside code, math and footnote references (`[^1]`) the
 * markers are not read.
 *
 * mdast: `{ type: "subscript" | "superscript", children: [text] }` with `data.hName` = sub / sup.
 */
export function remarkSubSup(this: Processor) {
  const data = this.data() as { micromarkExtensions?: Extension[]; fromMarkdownExtensions?: FromMarkdownExtension[] };
  (data.micromarkExtensions ??= []).push(subSupSyntax);
  (data.fromMarkdownExtensions ??= []).push(subSupFromMarkdown);
}

const TILDE = 126;
const CARET = 94;
const BACKSLASH = 92;

type Kind = "subscript" | "superscript";

const isSpaceOrEnd = (code: Code) => code === null || code < 0 || code === 32;
// ASCII punctuation, as for CommonMark backslash escapes
const isPunctuation = (code: Code) =>
  code !== null && ((code >= 33 && code <= 47) || (code >= 58 && code <= 64) || (code >= 91 && code <= 96) || (code >= 123 && code <= 126));

function construct(marker: number, kind: Kind): Construct {
  return { name: kind, tokenize };

  function tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    const self = this;
    const markerType = `${kind}Marker` as never;
    const dataType = `${kind}Data` as never;

    const start: State = (code) => {
      // part of a run of markers (`~~` strikethrough, `^^`)
      if (self.previous === marker) return nok(code);
      effects.enter(kind as never);
      effects.enter(markerType);
      effects.consume(code);
      effects.exit(markerType);
      return first;
    };
    const first: State = (code) => {
      if (code === marker || isSpaceOrEnd(code)) return nok(code);
      effects.enter(dataType);
      return inside(code);
    };
    const inside: State = (code) => {
      if (isSpaceOrEnd(code)) return nok(code);
      if (code === marker) {
        effects.exit(dataType);
        effects.enter(markerType);
        effects.consume(code);
        effects.exit(markerType);
        effects.exit(kind as never);
        return ok;
      }
      if (code === BACKSLASH) {
        effects.consume(code);
        return escaped;
      }
      effects.consume(code);
      return inside;
    };
    const escaped: State = (code) => {
      if (isPunctuation(code) || code === 32) {
        effects.consume(code);
        return inside;
      }
      return inside(code);
    };
    return start;
  }
}

export const subSupSyntax: Extension = {
  text: { [TILDE]: construct(TILDE, "subscript"), [CARET]: construct(CARET, "superscript") },
};

function enter(kind: Kind) {
  return function (this: CompileContext, token: Token) {
    this.enter({ type: kind, data: { hName: kind === "subscript" ? "sub" : "sup" }, children: [] } as never, token);
  };
}

function exitData(this: CompileContext, token: Token) {
  const value = this.sliceSerialize(token).replace(/\\([!-/:-@[-`{-~ ])/g, "$1");
  this.enter({ type: "text", value } as never, token);
  this.exit(token);
}

function exit(this: CompileContext, token: Token) {
  this.exit(token);
}

export const subSupFromMarkdown: FromMarkdownExtension = {
  enter: { subscript: enter("subscript"), superscript: enter("superscript") },
  exit: { subscriptData: exitData, superscriptData: exitData, subscript: exit, superscript: exit },
};
