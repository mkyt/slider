/** What the dev server sends the editor (see packages/cli/src/server.ts). */
import type { CompiledDeck, Diagnostic, Vocabulary } from "@slider/core";

export type { Diagnostic, Vocabulary };

/** `/@deck.json`: the compiled deck without html / css */
export type DeckJson = Omit<CompiledDeck, "html" | "css">;

/** `GET /@file?path=` */
export interface FileJson {
  path: string;
  rel: string;
  text: string;
  version: string;
}

/** `GET /@files`: editable dependencies of the deck */
export interface FilesJson {
  deck: string;
  dir: string;
  files: { path: string; rel: string }[];
}

/** SSE `build` */
export interface BuildMessage {
  id: string;
  changed: string[];
  error?: string;
  ms?: number;
}

/** Render warning of the preview (`slider.ready`) */
export interface RenderWarning {
  code: string;
  message: string;
  slide?: number;
  slot?: string;
}

/** The renderer API inside the preview iframe (subset of SliderApi) */
export interface PreviewApi {
  ready: Promise<{ warnings: RenderWarning[] }>;
  current(): number;
  step(): number;
  count(): number;
  goto(slide: number, step?: number): void;
}
