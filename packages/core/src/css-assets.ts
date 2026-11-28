import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import type { AssetMap, Diagnostic } from "./types.js";
import { createHash } from "node:crypto";

const URL_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;

/**
 * Read a stylesheet and rewrite its relative `url(...)` references to served
 * asset URLs (registering each referenced file in `assets`).
 * `local()` font sources are rejected: they pick up OS fonts and break
 * reproducibility between machines.
 */
/** Asset map being filled during a compile, plus the URL prefix assets are served under. */
export interface AssetSink {
  map: AssetMap;
  /** e.g. "/@asset/" (server) or "assets/" (static build) */
  prefix: string;
}

export function cssWithAssets(file: string, assets: AssetSink, diagnostics: Diagnostic[]): string {
  const css = readFileSync(file, "utf8");
  if (/\blocal\(/.test(css)) {
    diagnostics.push({
      severity: "warning",
      code: "font-local",
      message: `${file}: local() font sources are ignored; bundle woff2 files instead`,
      source: { file },
    });
  }
  const dir = path.dirname(file);
  return css
    .replace(/local\([^)]*\)\s*,?/g, "")
    .replace(URL_RE, (whole, _q, ref: string) => {
      if (/^(data:|https?:|\/|#)/.test(ref)) return whole;
      const clean = ref.split(/[?#]/)[0]!;
      const abs = path.resolve(dir, decodeURIComponent(clean));
      if (!existsSync(abs)) {
        diagnostics.push({ severity: "warning", code: "css-asset-missing", message: `${file}: ${ref} not found`, source: { file } });
        return whole;
      }
      return `url(${JSON.stringify(registerAsset(assets, abs))})`;
    });
}

export function registerAsset(assets: AssetSink, absPath: string): string {
  const dirId = createHash("sha1").update(path.dirname(absPath)).digest("hex").slice(0, 10);
  const url = `${assets.prefix}${dirId}/${encodeURIComponent(path.basename(absPath))}`;
  assets.map[url] = absPath;
  return url;
}
