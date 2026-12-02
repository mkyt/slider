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
