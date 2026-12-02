export { compileDeck, anchorCss, type CompileOptions } from "./compile.js";
export {
  definePlugin,
  defineClient,
  resolvePlugins,
  RESERVED_DIRECTIVES,
  type SliderPlugin,
  type TransformContext,
  type TransformHandler,
  type DirectiveSpec,
  type HastResult,
  type Schema,
  type ClientDefinition,
  type ClientContext,
} from "./plugin.js";
export { renderPage, type PageOptions } from "./page.js";
export { ThemeSchema, LAYOUTS, loadTheme, resolveThemeDir, splitColumns, parseRatio, type Theme } from "./theme.js";
export { parseAttrTokens, remarkBlockAttrs, type BlockAttrs } from "./block-attrs.js";
export { interpolate, renderTemplate } from "./template.js";
export type * from "./types.js";
export { stepOf, codeStepsOf } from "./steps.js";
export { stepMap, checkStepMap } from "./step-map.js";
export { codeMeta, codeLang, parseCodeMeta, isHighlight, highlightLines, type CodeMeta } from "./code-meta.js";
