/**
 * Foe AI, part 1: the battlefield as a grid. Cells are grid squares (top-left of a token's footprint). Walls come from
 * the scene's own Wall documents (open doors let you through, closed and secret doors don't), so this needs no canvas
 * and works on any scene. 5e movement: every step, straight or diagonal, is one square.
 */

/** A snapshot of the scene for one decision. tokens: [{id, actorId, name, cx, cy, size, side:'hero'|'foe'|'other', ...}] */
export function snapshot(scene, readToken) {
  const G = scene.grid?.size ?? 100;
  const walls = [];
  for (const w of scene.walls ?? []) {
    const c = w.c ?? []; if (c.length < 4) continue;
    const open = w.door > 0 && w.ds === 1;
    walls.push({ x1: c[0], y1: c[1], x2: c[2], y2: c[3], move: !open && (w.move ?? 20) !== 0, sight: !open && (w.sight ?? 20) !== 0 });
  }
  const tokens = [];
  for (const t of scene.tokens ?? []) { const r = readToken(t, G); if (r) tokens.push(r); }
  return { G, walls, tokens, byId: new Map(tokens.map(t => [t.id, t])) };
}

/** Does a token's footprint touch any cell of `cells` (a Set of "x,y")? */
export const onCells = (t, cells) => { if (!cells?.size) return false; for (let i = 0; i < t.size; i++) for (let j = 0; j < t.size; j++) if (cells.has(`${t.cx + i},${t.cy + j}`)) return true; return false; };

/** Do segments p1-p2 and p3-p4 properly cross? (touching at an end point counts, so corners can't be cut) */
export function crosses(ax, ay, bx, by, cx, cy, dx, dy) {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (Math.abs(d) < 1e-9) return false;
  const u = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d, v = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return u > 1e-6 && u < 1 - 1e-6 && v >= -1e-6 && v <= 1 + 1e-6;
}
export const blocked = (S, ax, ay, bx, by, kind = "move") => S.walls.some(w => w[kind] && crosses(ax, ay, bx, by, w.x1, w.y1, w.x2, w.y2));
/** Pixel centre of a footprint at cell (x, y). */
export const centreOf = (S, x, y, size = 1) => [(x + size / 2) * S.G, (y + size / 2) * S.G];
/** Edge-to-edge distance in squares between two footprints (5e: diagonals count 1). */
export function gap(ax, ay, as, bx, by, bs) {
  const dx = Math.max(0, bx - (ax + as - 1), ax - (bx + bs - 1)), dy = Math.max(0, by - (ay + as - 1), ay - (by + bs - 1));
  return Math.max(dx, dy);
}
export const gapT = (a, b, ax = a.cx, ay = a.cy) => gap(ax, ay, a.size, b.cx, b.cy, b.size);
/** Can a creature at cell (x, y) see / shoot the other token? (centre to centre, walls that block sight) */
export const sees = (S, a, b, ax = a.cx, ay = a.cy) => { const [x1, y1] = centreOf(S, ax, ay, a.size), [x2, y2] = centreOf(S, b.cx, b.cy, b.size); return !blocked(S, x1, y1, x2, y2, "sight"); };

/**
 * Every cell a token can reach this turn within `budget` squares, with the path, the squares spent, and which enemies'
 * reach it leaves on the way (opportunity attacks). `careful` makes it prefer paths that provoke fewer of them.
 */
export function reachable(S, me, budget, { careful = false, enemies = [] } = {}) {
  const size = me.size, key = (x, y) => `${x},${y}`;
  const occupied = new Map();   // cell -> token occupying it
  for (const t of S.tokens) { if (t.id === me.id || t.dead) continue; for (let i = 0; i < t.size; i++) for (let j = 0; j < t.size; j++) occupied.set(key(t.cx + i, t.cy + j), t); }
  const keepOff = me.works && S.forbid?.size ? S.forbid : null;
  const free = (x, y, end) => { for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) { const o = occupied.get(key(x + i, y + j)); if (o && (end || o.side !== me.side)) return false; if (keepOff?.has(key(x + i, y + j))) return false; } return true; };
  const reachOf = new Map(enemies.map(e => [e.id, e.reach ?? 1]));
  const threats = (x, y) => enemies.filter(e => !e.incap && gap(x, y, size, e.cx, e.cy, e.size) <= reachOf.get(e.id)).map(e => e.id);
  const start = key(me.cx, me.cy), out = new Map([[start, { x: me.cx, y: me.cy, steps: 0, cost: 0, prev: null, provokes: [] }]]);
  const open = [out.get(start)];
  while (open.length) {
    open.sort((a, b) => a.cost - b.cost || a.steps - b.steps); const cur = open.shift();
    if (cur.steps >= budget) continue;
    const here = threats(cur.x, cur.y);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy, k = key(nx, ny);
      if (!free(nx, ny, false)) continue;
      const [ax, ay] = centreOf(S, cur.x, cur.y, size), [bx, by] = centreOf(S, nx, ny, size);
      if (blocked(S, ax, ay, bx, by, "move")) continue;
      if (dx && dy && (blocked(S, ax, ay, bx, ay, "move") || blocked(S, ax, ay, ax, by, "move"))) continue;   // no squeezing past a corner
      const there = new Set(threats(nx, ny)), left = here.filter(id => !there.has(id));
      const provokes = [...new Set([...cur.provokes, ...left])];
      const cost = cur.cost + 1 + (careful ? left.length * 4 : 0);
      const prev = out.get(k);
      if (prev && (prev.cost < cost || (prev.cost === cost && prev.steps <= cur.steps + 1))) continue;
      const node = { x: nx, y: ny, steps: cur.steps + 1, cost, prev: key(cur.x, cur.y), provokes };
      out.set(k, node); open.push(node);
    }
  }
  for (const [k, n] of out) n.canEnd = k === start || free(n.x, n.y, true);
  return out;
}
/** The path (list of cells) to a reached node. */
export function pathTo(map, node) {
  const p = []; let n = node;
  while (n) { p.unshift({ x: n.x, y: n.y }); n = n.prev ? map.get(n.prev) : null; }
  return p;
}
/** Straight runs only: the corners of a path (for moving a token in a few smooth strides). */
export function corners(path) {
  if (path.length <= 2) return path.slice(1);
  const out = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], c = path[i + 1];
    if (!c || (b.x - a.x !== c.x - b.x) || (b.y - a.y !== c.y - b.y)) out.push(b);
  }
  return out;
}
/** The DMG flanking rule: an ally on the directly opposite side (or corner) of the target's space. */
export function flanks(S, me, mx, my, target, allies) {
  const tc = [target.cx + target.size / 2, target.cy + target.size / 2];
  const mine = [mx + me.size / 2, my + me.size / 2];
  if (gap(mx, my, me.size, target.cx, target.cy, target.size) > 1) return false;
  return allies.some(a => {
    if (a.id === me.id || a.incap || gap(a.cx, a.cy, a.size, target.cx, target.cy, target.size) > 1) return false;
    const ac = [a.cx + a.size / 2, a.cy + a.size / 2];
    // opposite: the ally and I are on opposite sides of the target's centre on each axis we differ in
    const ox = Math.sign(ac[0] - tc[0]), oy = Math.sign(ac[1] - tc[1]), mxs = Math.sign(mine[0] - tc[0]), mys = Math.sign(mine[1] - tc[1]);
    return (ox !== 0 || oy !== 0) && ox === -mxs && oy === -mys;
  });
}
