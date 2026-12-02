import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "@slider/core";
import { baseCompileOptions } from "./server.js";
import { formatSteps, reportOf } from "./steps.js";

const root = path.resolve(import.meta.dirname, "../../..");
const file = path.join(root, "examples/test.md");

describe("slider steps", () => {
  it("lists the slides with steps, code highlights included, numbered as presented", async () => {
    const source = "# A\n\nno steps\n\n---\n\n::slide{hidden}\n\n# H\n\n:::step\nx\n:::/step\n\n---\n\n# Code\n\n```js {1|2}\nx\ny\n```\n\n:::step\nafter\n:::/step\n";
    const deck = await compileDeck({ ...baseCompileOptions(), file, source, sourceLines: true });
    const r = reportOf(deck, file);
    expect(r.slides.map((s) => [s.number, s.title, s.steps])).toEqual([[2, "Code", 2]]);
    expect(r.slides[0]!.events.map((e) => `${e.step} ${e.kind} ${e.label}`)).toEqual(["1 code code line 2", "2 show text \"after\""]);
    const text = formatSteps(r, root);
    expect(text).toContain("2. Code  2 steps  examples/test.md:17");
    expect(text).toMatch(/ {4}1 {2}\* code line 2 +examples\/test\.md:19/);
    expect(reportOf(deck, file, { all: true, range: "1" }).slides.map((s) => s.title)).toEqual(["A"]);
  });
});
