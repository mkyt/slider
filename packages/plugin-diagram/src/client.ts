/**
 * Browser client of plugin-diagram: draws connectors (`data-edges="0>1 1>2"`) as an SVG overlay
 * after fit. Must stay self-contained (type-only imports): it is loaded as-is with import() or
 * inlined into a static build.
 *
 * Boxes are measured with getBoundingClientRect relative to the .dg box and divided by the
 * stage scale, i.e. in layout px: nested nodes (hierarchy) and translated nodes (cycle) work, and
 * the drawing stays valid when the stage is rescaled or the slide is cloned.
 *
 * Routes (`data-route` on .dg):
 * - straight (default): the line between the node centres, clipped to both boxes
 * - elbow: down from the bottom of the source, across, down to the top of the target (trees)
 *
 * An edge appears with the later of its two nodes (the largest data-step around them).
 */
import type { ClientDefinition } from "@slider/core";

const SVG = "http://www.w3.org/2000/svg";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Distance from the centre of `b` to its border along the unit vector (ux, uy). */
function exitDistance(b: Box, ux: number, uy: number): number {
  const tx = ux === 0 ? Infinity : b.w / 2 / Math.abs(ux);
  const ty = uy === 0 ? Infinity : b.h / 2 / Math.abs(uy);
  return Math.min(tx, ty);
}

const num = (v: number) => Math.round(v * 10) / 10;

/** Step of a node: its own data-step or that of an enclosing element inside the diagram. */
function stepOf(node: HTMLElement, root: HTMLElement): number {
  const s = node.closest<HTMLElement>("[data-step]");
  return s && root.contains(s) && s !== root ? Number(s.dataset.step) || 0 : 0;
}

/** Arrowhead with its tip at (tx, ty) pointing along (ux, uy). */
function arrowhead(tx: number, ty: number, ux: number, uy: number, len: number): string {
  const bx = tx - ux * len;
  const by = ty - uy * len;
  const wx = -uy * len * 0.5;
  const wy = ux * len * 0.5;
  return `M${num(tx)} ${num(ty)}L${num(bx + wx)} ${num(by + wy)}L${num(bx - wx)} ${num(by - wy)}Z`;
}

export default {
  selector: ".dg[data-edges]",
  measure(el, ctx) {
    el.querySelector(":scope > svg.dg-connectors")?.remove();
    if (el.offsetWidth === 0) return;
    const origin = el.getBoundingClientRect();
    const scale = origin.width / el.offsetWidth || 1;
    const nodes = new Map<string, HTMLElement>();
    for (const n of el.querySelectorAll<HTMLElement>(".dg-node[data-index]")) {
      if (n.closest(".dg") === el) nodes.set(n.dataset.index!, n);
    }
    const boxOf = (n: HTMLElement): Box => {
      const r = n.getBoundingClientRect();
      return { x: (r.left - origin.left) / scale - el.clientLeft, y: (r.top - origin.top) / scale - el.clientTop, w: r.width / scale, h: r.height / scale };
    };

    const svg = document.createElementNS(SVG, "svg");
    svg.classList.add("dg-connectors");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", `0 0 ${el.clientWidth} ${el.clientHeight}`);
    el.append(svg);

    const route = el.dataset.route === "elbow" ? "elbow" : "straight";
    const fontSize = parseFloat(getComputedStyle(el).fontSize);
    for (const edge of (el.dataset.edges ?? "").split(/\s+/).filter(Boolean)) {
      const [from, to] = edge.split(">");
      const a = nodes.get(from ?? "");
      const b = nodes.get(to ?? "");
      if (!a || !b) {
        ctx.warn("diagram-edge", `slide ${ctx.slide + 1}: diagram edge "${edge}" refers to a missing node`);
        continue;
      }
      const g = document.createElementNS(SVG, "g");
      g.classList.add("dg-edge");
      const step = Math.max(stepOf(a, el), stepOf(b, el));
      if (step > 0) g.dataset.step = String(step);
      const line = document.createElementNS(SVG, "path");
      line.classList.add("dg-connector");
      const head = document.createElementNS(SVG, "path");
      head.classList.add("dg-arrowhead");
      g.append(line, head);
      svg.append(g);

      // sizes come from CSS (stroke-width in em resolves to px here)
      const stroke = parseFloat(getComputedStyle(line).strokeWidth) || fontSize * 0.08;
      const len = Math.max(stroke * 4, fontSize * 0.5);
      const ba = boxOf(a);
      const bb = boxOf(b);

      if (route === "elbow") {
        const sx = ba.x + ba.w / 2;
        const sy = ba.y + ba.h;
        const tx = bb.x + bb.w / 2;
        const ty = bb.y;
        if (ty - sy < stroke * 2) {
          ctx.warn("diagram-edge", `slide ${ctx.slide + 1}: no room for the connector ${edge} (nodes too close)`);
          g.remove();
          continue;
        }
        const my = (sy + ty) / 2;
        const hidden = getComputedStyle(head).display === "none";
        const end = hidden ? ty : ty - len * 0.9;
        line.setAttribute("d", `M${num(sx)} ${num(sy)}V${num(my)}H${num(tx)}V${num(end)}`);
        head.setAttribute("d", arrowhead(tx, ty, 0, 1, len));
        continue;
      }

      const inset = fontSize * 0.25;
      const ax = ba.x + ba.w / 2;
      const ay = ba.y + ba.h / 2;
      const dx = bb.x + bb.w / 2 - ax;
      const dy = bb.y + bb.h / 2 - ay;
      const dist = Math.hypot(dx, dy);
      if (dist === 0) continue;
      const ux = dx / dist;
      const uy = dy / dist;
      const start = exitDistance(ba, ux, uy) + inset;
      const end = dist - exitDistance(bb, ux, uy) - inset;
      if (end - start < len) {
        ctx.warn("diagram-edge", `slide ${ctx.slide + 1}: no room for the connector ${edge} (nodes too close)`);
        g.remove();
        continue;
      }
      const p = (t: number) => [ax + ux * t, ay + uy * t] as const;
      const [sx, sy] = p(start);
      const [lx, ly] = p(end - len * 0.9);
      const [tx, ty] = p(end);
      line.setAttribute("d", `M${num(sx)} ${num(sy)}L${num(lx)} ${num(ly)}`);
      head.setAttribute("d", arrowhead(tx, ty, ux, uy, len));
    }
  },
} satisfies ClientDefinition<HTMLElement>;
