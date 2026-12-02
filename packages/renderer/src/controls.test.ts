import { describe, expect, it } from "vitest";
import { overviewGrid, parseGoto } from "./controls.js";

describe("go to", () => {
  const ids = ["", "intro", "", "end"];
  it("reads 1-based slide numbers and slide.step", () => {
    expect(parseGoto("3", ids)).toEqual({ index: 2, step: 0 });
    expect(parseGoto(" 2.4 ", ids)).toEqual({ index: 1, step: 4 });
    expect(parseGoto("#4", ids)).toEqual({ index: 3, step: 0 });
  });
  it("reads slide ids", () => {
    expect(parseGoto("intro", ids)).toEqual({ index: 1, step: 0 });
    expect(parseGoto("#end", ids)).toEqual({ index: 3, step: 0 });
  });
  it("rejects out-of-range numbers and unknown ids", () => {
    expect(parseGoto("0", ids)).toBeUndefined();
    expect(parseGoto("5", ids)).toBeUndefined();
    expect(parseGoto("nope", ids)).toBeUndefined();
    expect(parseGoto("", ids)).toBeUndefined();
  });
});

describe("overview grid", () => {
  it("fits ~320px thumbnails per row", () => {
    expect(overviewGrid(1280, 1920, 20).cols).toBe(3);
    expect(overviewGrid(1920, 1920, 20).cols).toBe(5);
  });
  it("never has more columns than slides, and at least one", () => {
    const g = overviewGrid(1920, 1920, 2);
    expect(g.cols).toBe(2);
    expect(g.k).toBeCloseTo((1920 - 24 * 3) / 2 / 1920);
    expect(overviewGrid(200, 1920, 5).cols).toBe(1);
  });
});
