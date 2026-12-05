import { closeSync, openSync, readSync } from "node:fs";

/**
 * Pixel size of an image file from its header (PNG, JPEG, GIF, WebP, AVIF, SVG), without decoding
 * it. SVG gives its `width` / `height` in px, else the size of its `viewBox`. Undefined when the
 * format is unknown or the header cannot be read.
 */
export function imageSize(file: string): { width: number; height: number } | undefined {
  let buf: Buffer;
  try {
    buf = head(file, 256 * 1024);
  } catch {
    return undefined;
  }
  try {
    return parse(buf);
  } catch {
    return undefined;
  }
}

function head(file: string, max: number): Buffer {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(max);
    const n = readSync(fd, buf, 0, max, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function parse(b: Buffer): { width: number; height: number } | undefined {
  // PNG: IHDR right after the signature
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString("ascii", 12, 16) === "IHDR") {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  // GIF: logical screen size
  if (b.length >= 10 && b.toString("ascii", 0, 3) === "GIF") return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  // JPEG: the first start-of-frame marker
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1]!;
      if (marker === 0xff) {
        i++;
        continue;
      }
      const len = b.readUInt16BE(i + 2);
      const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (sof) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
    return undefined;
  }
  // WebP: lossy (VP8), lossless (VP8L) or extended (VP8X)
  if (b.length >= 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L") {
      const v = b.readUInt32LE(21);
      return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X") return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    return undefined;
  }
  // AVIF / HEIF: the `ispe` property box
  if (b.length >= 12 && b.toString("ascii", 4, 8) === "ftyp") {
    const i = b.indexOf("ispe");
    if (i > 0 && i + 16 <= b.length) return { width: b.readUInt32BE(i + 8), height: b.readUInt32BE(i + 12) };
    return undefined;
  }
  // SVG: the root element's width / height, else its viewBox
  const text = b.toString("utf8");
  const svg = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (svg) {
    const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(svg)?.[1];
    const px = (v: string | undefined) => (v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? Number.parseFloat(v) : undefined);
    const w = px(attr("width"));
    const h = px(attr("height"));
    const vb = attr("viewBox")?.trim().split(/[\s,]+/).map(Number);
    if (w && h) return { width: w, height: h };
    if (vb && vb.length === 4 && vb.every((x) => Number.isFinite(x)) && vb[2]! > 0 && vb[3]! > 0) {
      const [, , vw, vh] = vb as [number, number, number, number];
      if (w) return { width: w, height: (w * vh) / vw };
      if (h) return { width: (h * vw) / vh, height: h };
      return { width: vw, height: vh };
    }
  }
  return undefined;
}
