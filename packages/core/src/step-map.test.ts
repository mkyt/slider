import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "./compile.js";

const root = path.resolve(import.meta.dirname, "../../..");
const builtinThemes = { minimal: path.join(root, "themes/minimal") };
const file = path.join(root, "examples/test.md");
const compile = (source: string) => compileDeck({ file, source, builtinThemes, sourceLines: true });
const brief = (d: Awaited<ReturnType<typeof compile>>, i = 0) => d.slides[i]!.stepEvents.map((e) => `${e.step} ${e.kind} ${e.label} @${e.src?.split(":")[1] ?? "-"}`);
const codes = (d: Awaited<ReturnType<typeof compile>>) => d.diagnostics.map((x) => x.code);

describe("step map (design §2.6)", () => {
  it("lists appearances, until and notes parts in step order with source lines", async () => {
    const src = "# T\n\n:::steps\n- one\n- two\n:::/steps\n\n:::step{until=2}\nfirst *text*\n:::/step\n\n:::notes\nintro\n\n[step] about one\n:::/notes\n";
    const d = await compile(src);
    expect(brief(d)).toEqual(['0 note notes "intro" @13', '1 show item "one" @4', '1 note notes "about one" @15', '2 show item "two" @5', '2 hide text "first text" @8']);
    expect(d.diagnostics).toEqual([]);
  });
  it("swap layers with images", async () => {
    const src = "# T\n\n:::steps\n- a\n- b\n:::/steps\n\n:::swap{at=2}\n![A](x/a.png){w=10}\n\n![B](x/b.png){w=10}\n:::/swap\n";
    const d = await compile(src);
    expect(brief(d)).toEqual(['1 show item "a" @4', '2 show item "b" @5', "2 swap image b.png @11"]);
  });
  it("warns about steps where nothing changes and note markers past the last step", async () => {
    const d = await compile("# T\n\n:::step{at=3}\nlate\n:::/step\n\n:::notes\n[step:5] too far\n:::/notes\n");
    expect(codes(d)).toEqual(["step-empty", "note-step"]);
    expect(d.diagnostics[0]!.message).toContain("steps 1–2 change nothing");
    expect(d.diagnostics[0]!.source?.line).toBe(3);
  });
  it("a swap after every other step is noted (it may have been meant to follow the list)", async () => {
    const d = await compile("# T\n\n:::steps\n- a\n- b\n:::/steps\n\n:::swap\nA\n\nB\n:::/swap\n");
    expect(d.slides[0]!.stepEvents.filter((e) => e.kind === "swap").map((e) => e.step)).toEqual([3]);
    expect(d.diagnostics.map((x) => [x.severity, x.code])).toEqual([["info", "swap-follow"]]);
  });
});
