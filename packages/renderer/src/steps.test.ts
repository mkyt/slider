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
