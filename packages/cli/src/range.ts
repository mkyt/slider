/**
 * `--range 1,6-8`: slide numbers as shown in the presentation (1-based, hidden slides not
 * counted) → sorted 0-based indices. Throws with a readable message on bad input.
 */
export function parseRange(spec: string, count: number): number[] {
  const out = new Set<number>();
  const parts = spec.split(",").map((p) => p.trim());
  for (const part of parts) {
    const m = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(part);
    if (!part || !m || (!m[1] && !m[3]) || (!m[2] && m[3] !== undefined && m[1] !== undefined)) {
      throw new Error(`--range: cannot read "${part}" (expected numbers and ranges such as 1,6-8 or 10-)`);
    }
    const lo = m[1] ? Number(m[1]) : 1;
    const hi = m[2] ? (m[3] ? Number(m[3]) : count) : lo;
    if (lo < 1 || hi < lo) throw new Error(`--range: "${part}" is not a valid range`);
    if (lo > count) throw new Error(`--range: slide ${lo} does not exist (the deck has ${count})`);
    for (let n = lo; n <= Math.min(hi, count); n++) out.add(n - 1);
  }
  return [...out].sort((a, b) => a - b);
}
