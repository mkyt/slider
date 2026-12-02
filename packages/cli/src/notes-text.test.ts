import { describe, expect, it } from "vitest";
import { notesToText } from "./notes-text.js";

describe("notesToText", () => {
  it("paragraphs, nested lists and inline markup", () => {
    const html = "<p>Say: <strong>slowly</strong>\nmore</p>\n<ul>\n<li>First\n<ul><li>Nested</li></ul></li>\n<li>Second</li>\n</ul>";
    expect(notesToText(html)).toBe("Say: slowly more\n• First\n  • Nested\n• Second");
  });
  it("math shows its TeX source", () => {
    const html =
      '<p>Formula <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html">x2</span></span> here</p>';
    expect(notesToText(html)).toBe("Formula $x^2$ here");
  });
});

describe("notes as Markdown (export --notes)", () => {
  it("keeps paragraphs apart, lists together and code fenced", async () => {
    const { notesToText } = await import("./notes-text.js");
    const html = "<p>One</p>\n<p>Two</p>\n<ul>\n<li><p>a</p></li>\n<li>b<ul><li>c</li></ul></li>\n</ul>\n<pre><code>x = 1\n</code></pre>\n<p>End</p>";
    expect(notesToText(html, { markdown: true })).toBe("One\n\nTwo\n\n- a\n- b\n  - c\n\n```\nx = 1\n```\n\nEnd");
  });
  it("one heading per navigable slide, numbered as presented", async () => {
    const { notesMarkdown } = await import("./notes-text.js");
    const slide = (title: string, notes?: string, hidden = false) => ({ hidden, notes, slots: title ? [{ name: "title", html: `<h1>${title}</h1>` }] : [] });
    const deck = { meta: { title: "Talk" }, slides: [slide("Intro", "<p>Hello</p>"), slide("Secret", "<p>x</p>", true), slide("Main"), slide("", "<p>Bye</p>")] };
    expect(notesMarkdown(deck as never)).toBe("# Talk: speaker notes\n\n## 1. Intro\n\nHello\n\n## 2. Main\n\n_(no notes)_\n\n## 3\n\nBye\n");
    expect(notesMarkdown(deck as never, [1])).toBe("# Talk: speaker notes\n\n## 2. Main\n\n_(no notes)_\n");
  });
});

describe("loose lists", () => {
  it("keep the text on the bullet's line", () => {
    expect(notesToText("<ul>\n<li>\n<p>a</p>\n<p>more</p>\n</li>\n<li><p>b</p></li>\n</ul>")).toBe("• a\nmore\n• b");
  });
});
