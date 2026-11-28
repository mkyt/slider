import path from "node:path";
import type { Diagnostic } from "@slider/core";

export function formatDiagnostic(d: Diagnostic, cwd: string): string {
  const loc = d.source ? `${path.relative(cwd, d.source.file)}${d.source.line ? `:${d.source.line}` : ""}` : "";
  const slide = d.slide !== undefined ? ` [slide ${d.slide + 1}]` : "";
  return `${d.severity}${slide} ${d.code}: ${d.message}${loc ? `  (${loc})` : ""}`;
}

export function formatRenderWarning(w: { code: string; message: string; slide?: number }): string {
  return `render${w.slide !== undefined && w.slide >= 0 ? ` [slide ${w.slide + 1}]` : ""} ${w.code}: ${w.message}`;
}
