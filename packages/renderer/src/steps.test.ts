import { describe, expect, it } from "vitest";
import { formatPosition, parsePosition } from "./steps.js";

describe("position hash", () => {
  it("parses #slide and #slide.step (1-based slide)", () => {
    expect(parsePosition("#3")).toEqual({ index: 2, step: 0 });
    expect(parsePosition("#3.2")).toEqual({ index: 2, step: 2 });
    expect(parsePosition("")).toBeUndefined();
    expect(parsePosition("#0")).toBeUndefined();
    expect(parsePosition("#x")).toBeUndefined();
  });
  it("formats without .0", () => {
    expect(formatPosition(2, 0)).toBe("#3");
    expect(formatPosition(2, 1)).toBe("#3.1");
  });
});

describe("state sequences", () => {
  it("is the last state whose step has been reached", async () => {
    const { seqState } = await import("./steps.js");
    expect(seqState([0, 3, 4], 0)).toBe(0);
    expect(seqState([0, 3, 4], 2)).toBe(0);
    expect(seqState([0, 3, 4], 3)).toBe(1);
    expect(seqState([0, 3, 4], 9)).toBe(2);
    expect(seqState([2], 0)).toBe(0);
  });
});

describe("applyStep", () => {
  // a tiny stand-in for the DOM: elements with dataset and classList
  const node = (step: number, until?: number, own: string[] = []) => {
    const cls = new Set<string>(own);
    return {
      dataset: { step: String(step), stepUntil: until === undefined ? undefined : String(until) },
      classList: { toggle: (c: string, on: boolean) => (on ? cls.add(c) : cls.delete(c)), contains: (c: string) => cls.has(c) },
      closest: () => null,
      cls,
    };
  };
  const slide = (els: ReturnType<typeof node>[]) =>
    ({ dataset: {}, querySelectorAll: (q: string) => (q === "[data-step]" ? els : []) }) as unknown as HTMLElement;

  it("future, current, past and gone (until)", async () => {
    const { applyStep } = await import("./steps.js");
    const a = node(1), b = node(2), c = node(0, 2);
    applyStep(slide([a, b, c]), 1);
    expect([...a.cls]).toEqual(["step-current"]);
    expect([...b.cls]).toEqual(["step-future"]);
    expect([...c.cls]).toEqual(["step-past"]);
    applyStep(slide([a, b, c]), 2);
    expect([...a.cls]).toEqual(["step-past"]);
    expect([...b.cls]).toEqual(["step-current"]);
    expect([...c.cls]).toEqual(["step-gone"]);
  });
  it("swap layers: shown or hidden, never past / current", async () => {
    const { applyStep } = await import("./steps.js");
    const a = node(0, 1, ["swap-layer"]), b = node(1, undefined, ["swap-layer"]);
    applyStep(slide([a, b]), 1);
    expect([...a.cls]).toEqual(["swap-layer", "step-gone"]);
    expect([...b.cls]).toEqual(["swap-layer"]);
  });
  it("summary: no past / current", async () => {
    const { applyStep } = await import("./steps.js");
    const a = node(1), b = node(2, 3);
    applyStep(slide([a, b]), 2, { summary: true });
    expect([...a.cls]).toEqual([]);
    expect([...b.cls]).toEqual([]);
  });
});
