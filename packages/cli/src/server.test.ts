import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { serveDeck, type DeckServer } from "./server.js";

const root = path.resolve(import.meta.dirname, "../../..");

/** Read SSE events from the dev server until `pred` matches. */
async function waitForEvent(url: string, pred: (event: string, data: string) => boolean, onOpen: () => void) {
  const ac = new AbortController();
  const res = await fetch(url, { signal: ac.signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  let opened = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("stream closed");
      buf += value;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = /^event: (.*)$/m.exec(chunk)?.[1] ?? "";
        const data = /^data: (.*)$/m.exec(chunk)?.[1] ?? "";
        if (event === "hello" && !opened) {
          opened = true;
          onOpen();
        }
        if (pred(event, data)) return { event, data };
      }
    }
  } finally {
    ac.abort();
  }
}

describe("dev server", () => {
  let server: DeckServer | undefined;
  let dir: string | undefined;
  afterEach(async () => {
    await server?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("rebuilds and pushes reload when the deck changes", { timeout: 15_000 }, async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "slider-dev-"));
    const file = path.join(dir, "deck.md");
    cpSync(path.join(root, "examples/assets"), path.join(dir, "assets"), { recursive: true });
    writeFileSync(file, "# one\n\n---\n\n::slide{hidden}\n\n# hidden\n");
    server = await serveDeck({ file, dev: true });

    const page = await (await fetch(server.url)).text();
    expect(page).toContain('"dev":{"events":"/@events"');

    const reload = waitForEvent(
      new URL("/@events", server.url).href,
      (e) => e === "reload",
      () => setTimeout(() => writeFileSync(file, readFileSync(file, "utf8").replace("# one", "# two")), 300),
    );
    await reload;
    const deck = await server.deck();
    expect(deck.slides[0]!.slots[0]!.html).toContain("two");
    expect(deck.slides).toHaveLength(2); // hidden slide kept in dev
  });

  it("non-dev serving has no events endpoint or dev config", async () => {
    server = await serveDeck({ file: path.join(root, "examples/demo.md") });
    const page = await (await fetch(server.url)).text();
    expect(page).not.toContain('"dev"');
    expect((await fetch(new URL("/@events", server.url))).status).toBe(404);
  });

  it("serves plugin clients listed in the page config", async () => {
    server = await serveDeck({ file: path.join(root, "examples/demo.md") });
    const page = await (await fetch(server.url)).text();
    expect(page).toContain('"plugins":[{"name":"math","url":"/@plugin/math/client.js"},{"name":"highlight","url":"/@plugin/highlight/client.js"},{"name":"diagram","url":"/@plugin/diagram/client.js"},{"name":"mermaid","url":"/@plugin/mermaid/client.js"}]');
    const res = await fetch(new URL("/@plugin/highlight/client.js", server.url));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
    expect(await res.text()).toContain("pre.shiki");
    expect((await fetch(new URL("/@plugin/math/client.js", server.url))).status).toBe(200);
    expect((await fetch(new URL("/@plugin/nope/client.js", server.url))).status).toBe(404);
  });

  it("GUI file API: read, save with version check, only deck files", { timeout: 15_000 }, async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "slider-dev-"));
    const file = path.join(dir, "deck.md");
    writeFileSync(file, "# one\n\n::include{src=part.md}\n");
    writeFileSync(path.join(dir, "part.md"), "two\n");
    writeFileSync(path.join(dir, "other.md"), "not a dependency\n");
    server = await serveDeck({ file, dev: true });
    const api = (q: string) => new URL(`/@file?path=${encodeURIComponent(q)}`, server!.url);

    const files = (await (await fetch(new URL("/@files", server.url))).json()) as { files: { rel: string }[] };
    expect(files.files.map((f) => f.rel)).toEqual(["deck.md", "part.md"]);
    expect((await fetch(api("other.md"))).status).toBe(403);
    expect((await fetch(api("../../etc/hosts"))).status).toBe(403);

    const got = (await (await fetch(api("part.md"))).json()) as { text: string; version: string };
    expect(got.text).toBe("two\n");

    // the page carries source positions in dev
    expect(await (await fetch(server.url)).text()).toContain('data-src="part.md:1"');

    const build = waitForEvent(new URL("/@events", server.url).href, (e) => e === "build", async () => {
      const put = await fetch(api("part.md"), { method: "PUT", headers: { "x-slider-base": got.version }, body: "three\n" });
      expect(put.status).toBe(200);
    });
    const msg = JSON.parse((await build).data) as { changed: string[] };
    expect(msg.changed).toContain(path.join(dir, "part.md")); // fsevents may also report the freshly written deck.md
    expect(readFileSync(path.join(dir, "part.md"), "utf8")).toBe("three\n");

    // stale base → 409 with the disk content, file untouched
    const stale = await fetch(api("part.md"), { method: "PUT", headers: { "x-slider-base": got.version }, body: "four\n" });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { text: string }).text).toBe("three\n");
    expect(readFileSync(path.join(dir, "part.md"), "utf8")).toBe("three\n");

    // a foreign Host header (DNS rebinding) is refused
    // (fetch drops a custom Host header, so use http.get)
    const status = await new Promise<number>((resolve, reject) => {
      http.get(api("part.md"), { headers: { host: "evil.example" } }, (res) => (res.resume(), resolve(res.statusCode!))).on("error", reject);
    });
    expect(status).toBe(403);
  });

  it("serves the GUI only in dev", async () => {
    server = await serveDeck({ file: path.join(root, "examples/demo.md") });
    expect((await fetch(new URL("/@app/", server.url))).status).toBe(404);
    expect((await fetch(new URL("/@file?path=demo.md", server.url))).status).toBe(404);
  });
});
