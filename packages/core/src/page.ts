import type { CompiledDeck, RendererConfig } from "./types.js";

export interface PageOptions {
  /** URL of the renderer ES module */
  rendererUrl: string;
  /** URL of the deck stylesheet; inlined when omitted */
  cssUrl?: string;
  title?: string;
  /** Dev preview: SSE endpoint for live reload. Enables the warning overlay. */
  devEvents?: string;
  /** Inline the renderer module instead of loading it from `rendererUrl` (static build). */
  rendererSource?: string;
  /** URL of a plugin's client module. Default `/@plugin/<name>/client.js`. */
  pluginClientUrl?: (name: string) => string;
  /** Inline plugin client sources by plugin name (static build). */
  pluginSources?: Record<string, string>;
  /** Baked fit scales (`slider build --bake-fit`), see `RendererConfig.fit`. */
  fit?: Record<string, number>;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** The single HTML page used by dev preview, presentation and export alike. */
export function renderPage(deck: CompiledDeck, opts: PageOptions): string {
  const config: RendererConfig = { size: deck.size, slideCount: deck.slides.length, lang: deck.lang };
  const clients = deck.plugins.filter((p) => p.client);
  if (clients.length) {
    const urlOf = opts.pluginClientUrl ?? ((name: string) => `/@plugin/${encodeURIComponent(name)}/client.js`);
    config.plugins = clients.map(({ name }) =>
      opts.pluginSources?.[name] !== undefined ? { name, source: opts.pluginSources[name] } : { name, url: urlOf(name) },
    );
  }
  if (opts.fit) config.fit = opts.fit;
  if (deck.systemFonts?.length) config.systemFonts = deck.systemFonts;
  if (opts.devEvents) config.dev = { events: opts.devEvents, diagnostics: deck.diagnostics };
  const title = opts.title ?? (typeof deck.meta.title === "string" ? deck.meta.title : "slider");
  const css = opts.cssUrl
    ? `<link rel="stylesheet" href="${escapeHtml(opts.cssUrl)}">`
    : `<style>\n${deck.css}\n</style>`;
  return `<!doctype html>
<html lang="${escapeHtml(deck.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${css}
<script type="application/json" id="slider-config">${JSON.stringify(config).replace(/</g, "\\u003c")}</script>
${
  opts.rendererSource !== undefined
    ? `<script type="module">\n${opts.rendererSource.replace(/<\/script/gi, "<\\/script")}\n</script>`
    : `<script type="module" src="${escapeHtml(opts.rendererUrl)}"></script>`
}
</head>
<body>
${deck.html}
</body>
</html>
`;
}
