import { describe, expect, it } from "vitest";
import { parseRange } from "./range.js";

describe("--range", () => {
  it("reads numbers and ranges (1-based) into sorted 0-based indices", () => {
    expect(parseRange("1,6-8", 10)).toEqual([0, 5, 6, 7]);
    expect(parseRange(" 3 , 1 ,3", 10)).toEqual([0, 2]);
  });
  it("open ranges run to the start or the end; the end is clamped", () => {
    expect(parseRange("8-", 10)).toEqual([7, 8, 9]);
    expect(parseRange("-2", 10)).toEqual([0, 1]);
    expect(parseRange("9-20", 10)).toEqual([8, 9]);
  });
  it("rejects what it cannot read", () => {
    expect(() => parseRange("", 10)).toThrow(/cannot read/);
    expect(() => parseRange("a", 10)).toThrow(/cannot read/);
    expect(() => parseRange("1 2", 10)).toThrow(/cannot read/);
    expect(() => parseRange("5-3", 10)).toThrow(/not a valid range/);
    expect(() => parseRange("0", 10)).toThrow(/not a valid range/);
    expect(() => parseRange("11", 10)).toThrow(/does not exist/);
  });
});
