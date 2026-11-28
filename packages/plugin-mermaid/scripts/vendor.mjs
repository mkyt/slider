// Copy the one file of mermaid the client loads (dist/mermaid.min.js, UMD) and its license
// into vendor/, so `mermaid` (≈120 MB with dependencies) is only a devDependency.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve("mermaid/package.json"));
const out = new URL("../vendor/", import.meta.url);
mkdirSync(out, { recursive: true });
copyFileSync(path.join(pkgDir, "dist/mermaid.min.js"), new URL("mermaid.min.js", out));
copyFileSync(path.join(pkgDir, "LICENSE"), new URL("LICENSE.mermaid", out));
