/**
 * Anchors: the reference point of a frame that `x y` offset from (boxes and master elements).
 *
 * The names are `top-left` `top` `top-right` `left` `center` `right` `bottom-left` `bottom`
 * `bottom-right`. Spelled-out centers (`bottom-center`, `center-left`, `center-center`) and either
 * order (`left-top`) are accepted as aliases, since a silent fallback to `top-left` is hard to spot.
 */
export type Anchor = [v: "top" | "center" | "bottom", h: "left" | "center" | "right"];

export const ANCHOR_NAMES = "top-left, top, top-right, left, center, right, bottom-left, bottom, bottom-right";

/** The anchor `s` names, or undefined when it is not one. */
export function readAnchor(s: string): Anchor | undefined {
  const parts = s.trim().toLowerCase().split("-");
  if (parts.length > 2) return undefined;
  let v: Anchor[0] | undefined;
  let h: Anchor[1] | undefined;
  for (const p of parts) {
    if (p === "top" || p === "bottom") {
      if (v) return undefined;
      v = p;
    } else if (p === "left" || p === "right") {
      if (h) return undefined;
      h = p;
    } else if (p !== "center") return undefined;
  }
  return [v ?? "center", h ?? "center"];
}

/** Like `readAnchor`, with unknown values read as `top-left`. */
export function parseAnchor(s: string): Anchor {
  return readAnchor(s) ?? ["top", "left"];
}
