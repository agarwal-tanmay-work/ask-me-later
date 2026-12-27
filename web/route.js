// How a line gets from one station to another.

export const LEAD = 14; // how far it runs straight before it turns
export const BEND = 24; // the size of the 45 degree corners
const ROUND = 9;

/** Straight, turn, straight, turn, straight: the way lines run on every transit map since 1931. */
export function route(a, b, upright) {
  const [ax, ay, bx, by] = upright ? [a.y, a.x, b.y, b.x] : [a.x, a.y, b.x, b.y];
  const d = by - ay, sign = Math.sign(d), far = Math.abs(d);
  const c = Math.min(BEND, far / 2, Math.max(2, (bx - ax - LEAD) / 2 - 2));
  const pts = far < 0.5
    ? [[ax, ay], [bx, by]]
    : [[ax, ay], [ax + LEAD, ay], [ax + LEAD + c, ay + sign * c], [ax + LEAD + c, by - sign * c], [ax + LEAD + 2 * c, by], [bx, by]];
  const at = ([x, y]) => (upright ? `${y.toFixed(1)} ${x.toFixed(1)}` : `${x.toFixed(1)} ${y.toFixed(1)}`);
  let out = `M${at(pts[0])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, q, r] = [pts[i - 1], pts[i], pts[i + 1]];
    const l1 = Math.hypot(q[0] - p[0], q[1] - p[1]), l2 = Math.hypot(r[0] - q[0], r[1] - q[1]);
    if (l1 < 0.5 || l2 < 0.5) continue;
    const k1 = Math.min(ROUND, l1 / 2) / l1, k2 = Math.min(ROUND, l2 / 2) / l2;
    out += `L${at([q[0] + (p[0] - q[0]) * k1, q[1] + (p[1] - q[1]) * k1])}Q${at(q)} ${at([q[0] + (r[0] - q[0]) * k2, q[1] + (r[1] - q[1]) * k2])}`;
  }
  return `${out}L${at(pts.at(-1))}`;
}
