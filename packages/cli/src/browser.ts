import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { chromium, type Browser } from "playwright";

/**
 * Headless Chromium for export / doctor / build --bake-fit. The browser itself is not part of
 * the npm package: `slider setup` downloads the Chromium build matching the bundled Playwright,
 * or `--browser chrome` uses an installed Chrome.
 */
const require = createRequire(import.meta.url);

/** A browser that is not installed (as opposed to one that crashed). Printed without a stack. */
export class BrowserMissingError extends Error {
  override name = "BrowserMissingError";
}

export async function launchBrowser(channel?: string): Promise<Browser> {
  try {
    return await chromium.launch(channel ? { channel } : {});
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    if (/executable doesn't exist|distribution '.*' is not found/i.test(msg)) {
      const first = msg.split("\n")[0]!.replace(/^browserType\.launch: /, "");
      throw new BrowserMissingError(
        channel
          ? `browser channel "${channel}" not found (${first}).\n  Install it, or drop --browser to use slider's Chromium (\`slider setup\`).`
          : `Chromium for export is not installed (${first}).\n  Run \`slider setup\` to download it (≈ 200 MB, once per Playwright version),\n  or use an installed Chrome with --browser chrome.`,
      );
    }
    throw e;
  }
}

export function playwrightVersion(): string {
  return (require("playwright/package.json") as { version: string }).version;
}

/** `slider setup`: run the bundled Playwright's installer for Chromium. Resolves to its exit code. */
export function installChromium(opts: { withDeps?: boolean } = {}): Promise<number> {
  const cli = path.join(path.dirname(require.resolve("playwright/package.json")), "cli.js");
  const args = [cli, "install", ...(opts.withDeps ? ["--with-deps"] : []), "chromium"];
  return new Promise((resolve) => {
    spawn(process.execPath, args, { stdio: "inherit" })
      .on("error", () => resolve(1))
      .on("exit", (code) => resolve(code ?? 1));
  });
}
