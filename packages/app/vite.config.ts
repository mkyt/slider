import { defineConfig } from "vite";

// Built into dist/ and served by `slider dev` at /@app/ (no Vite dev server at runtime).
export default defineConfig({
  base: "/@app/",
  // CodeMirror + lezer-markdown: one ~600 kB chunk is fine for a local tool
  build: { outDir: "dist", emptyOutDir: true, sourcemap: true, target: "es2022", chunkSizeWarningLimit: 1000 },
});
