/**
 * The Clockwork Catacombs as pure data: no Foundry calls, so every rule can be tested in Node.
 *  - 29 tiles of 6 x 6 squares on a grid 7 wide (columns A-G) and 6 deep (rows 1-6). Slot keys "r,c".
 *  - Two rooms move. The Rotary Gear Chamber (R08) turns a quarter turn at a time in its slot. The Shuttle Workshop (R09)
 *    slides between its park (E4) and its dock (E3); whichever of those it isn't in is an empty socket.
 *  - Two tiles connect only where both touching sides have a doorway. A doorway onto a blank wall or an empty socket is a dead end.
 *  - The catacombs are dark beyond what has been revealed. Revealed rooms are kept by code, so a room that slides stays revealed.
 * Tile data (walls, edges, the Service Line) comes from the book's course data: data-tiles.mjs.
 */
import { TILES, PLAN, START, ROWS, COLS, SHUTTLE, ROTARY, LINE } from "./data-tiles.mjs";
export { TILES, PLAN, START, ROWS, COLS, SHUTTLE, ROTARY, LINE };

export const SIDES = ["N", "E", "S", "W"];
export const OPP = { N: "S", S: "N", E: "W", W: "E" };
export const DELTA = { N: [-1, 0], S: [1, 0], E: [0, 1], W: [0, -1] };
export const TILE = 6;
export const LETTERS = "ABCDEFG";
export const GRID = (r, c) => `${LETTERS[c]}${r + 1}`;
export const ROTARY_CODE = PLAN[ROTARY].code;
export const SHUTTLE_CODE = SHUTTLE.code;
/** The finale's complications and the repair that removes each. */
export const COMPLICATIONS = [
  { id: "request", name: "Uncommanded Request", removedBy: "regulator", fix: "the Regulator fitted (R05)" },
  { id: "pulse", name: "Pressure Pulse", removedBy: "relief", fix: "the relief repaired (R12)" },
  { id: "call", name: "Sentinel Call", removedBy: "engine", fix: "the engine repaired (R14)" }
];
export const KEYSTONES = { K01: "The Regulator", K02: "The Override Handle", K03: "The Memory Cylinder root strip", K04: "Maintenance Credentials" };

export const key = (r, c) => `${r},${c}`;
export const parse = k => k.split(",").map(Number);
export const label = k => GRID(...parse(k));
export const inGrid = k => { const [r, c] = parse(k); return r >= 0 && r < ROWS && c >= 0 && c < COLS; };
export const neighbour = (k, s) => { const [r, c] = parse(k), [dr, dc] = DELTA[s]; return key(r + dr, c + dc); };
export const rotSide = (s, r) => SIDES[(SIDES.indexOf(s) + ((r % 4) + 4)) % 4];
export const unrotSide = (s, r) => SIDES[(SIDES.indexOf(s) - (r % 4) + 8) % 4];
const HOME = Object.fromEntries(Object.entries(PLAN).map(([k, v]) => [v.code, k]));

export function createState({ seed = Date.now() } = {}) {
  return { version: 2, seed, rot: { [ROTARY_CODE]: 0 }, shuttle: "park", revealed: [PLAN[START].code], turn: 0, moves: 0,
           regulator: false, relief: false, engine: false, relays: { west: false, east: false }, keys: {}, progress: {},
           phase: "WALK", outcome: null, spawned: [], traps: {}, sentinelsCalled: 0, log: [] };
}

/* ------------------------------------------------------------------ where things are */
/** The code of the tile in slot k right now (null for an empty socket or off the plan). */
export function codeIn(st, k) {
  if (k === SHUTTLE.park) return st.shuttle === "park" ? SHUTTLE_CODE : null;
  if (k === SHUTTLE.dock) return st.shuttle === "dock" ? SHUTTLE_CODE : null;
  return PLAN[k]?.code ?? null;
}
/** The slot a tile occupies right now. */
export const slotIn = (st, code) => (code === SHUTTLE_CODE ? SHUTTLE[st.shuttle] : HOME[code]);
export const rotOf = (st, k) => st.rot[codeIn(st, k)] ?? 0;
export const isRevealed = (st, k) => { const c = codeIn(st, k); return !!c && st.revealed.includes(c); };
export const revealedSlots = st => st.revealed.map(c => slotIn(st, c));

/** Sides of a tile that have a doorway, in world directions. */
export function openSides(st, k) {
  const t = TILES[codeIn(st, k)]; if (!t) return new Set();
  return new Set(t.edges.split("").map(e => rotSide(e, rotOf(st, k))));
}
export function connected(st, a, side) {
  const b = neighbour(a, side);
  if (!inGrid(b) || !codeIn(st, a) || !codeIn(st, b)) return false;
  return openSides(st, a).has(side) && openSides(st, b).has(OPP[side]);
}
export function reachable(st, from = START, { revealedOnly = false } = {}) {
  const seen = new Set([from]), stack = [from];
  while (stack.length) {
    const k = stack.pop();
    for (const s of SIDES) {
      const n = neighbour(k, s);
      if (seen.has(n) || !connected(st, k, s) || (revealedOnly && !isRevealed(st, n))) continue;
      seen.add(n); stack.push(n);
    }
  }
  return seen;
}

/**
 * Someone opened the door on world side `side` of slot k.
 * Returns {kind: "room"|"blank"|"empty"|"edge"|"known", key, code}. A tile is revealed only if its facing side has a doorway.
 */
export function reveal(st, k, side) {
  const at = neighbour(k, side);
  if (!inGrid(at)) return { kind: "edge", key: at };
  const code = codeIn(st, at);
  if (!code) return { kind: "empty", key: at };
  if (st.revealed.includes(code)) return { kind: "known", key: at, code };
  if (!openSides(st, at).has(OPP[side])) return { kind: "blank", key: at, code };
  st.revealed.push(code);
  st.log.push({ t: "reveal", key: at, code });
  return { kind: "room", key: at, code, first: !st.spawned.includes(code) };
}

/* ------------------------------------------------------------------ the moving rooms */
/** The doorway squares (tile-local, world orientation) on each open side of slot k: a creature there jams the room. */
export function doorwayCells(st, k) {
  const out = [];
  for (const s of openSides(st, k)) {
    if (s === "N") out.push([2, 0], [3, 0]);
    if (s === "S") out.push([2, 5], [3, 5]);
    if (s === "W") out.push([0, 2], [0, 3]);
    if (s === "E") out.push([5, 2], [5, 3]);
  }
  return out;
}
/** Turn the Rotary a quarter turn (dir 1 clockwise, -1 anticlockwise). Returns the move. */
export function rotate(st, dir = 1) {
  st.rot[ROTARY_CODE] = ((st.rot[ROTARY_CODE] ?? 0) + dir + 4) % 4;
  st.moves++; st.log.push({ t: "rotate", dir });
  return { code: ROTARY_CODE, from: ROTARY, to: ROTARY, turn: dir };
}
/** Slide the Shuttle to its other socket. Returns the move. */
export function slide(st) {
  const from = slotIn(st, SHUTTLE_CODE);
  st.shuttle = st.shuttle === "park" ? "dock" : "park";
  st.moves++; st.log.push({ t: "slide", to: st.shuttle });
  return { code: SHUTTLE_CODE, from, to: slotIn(st, SHUTTLE_CODE), turn: 0 };
}
/** The Request Dial: what a d6 asks for (null on 1-3, or once the Regulator is fitted). */
export const dialRequest = (st, roll) => (st.regulator ? null : roll >= 6 ? "slide" : roll >= 4 ? "rotate" : null);
/** Which of the four shapes the moving rooms are in, and whether the diagnostic lane R07-R08-R09-R10 is open. */
export function shape(st) {
  const r = st.rot[ROTARY_CODE] ?? 0;
  const lane = connected(st, ROTARY, "N") && connected(st, ROTARY, "E") && connected(st, SHUTTLE.dock, "E");
  return { rotary: r, shuttle: st.shuttle, lane };
}

/* ------------------------------------------------------------------ the finale */
export const complications = st => COMPLICATIONS.filter(c => !st[c.removedBy]);
export const canRestore = st => !!(st.keys.K03 && st.keys.K04);
export const shutDown = st => st.relays.west && st.relays.east;

/* ------------------------------------------------------------------ geometry (in squares) */
export const origin = (k, pad) => { const [r, c] = parse(k); return [pad + c * TILE, pad + r * TILE]; };
const rotPt = (x, y, r) => { for (let i = 0; i < ((r % 4) + 4) % 4; i++) [x, y] = [TILE - y, x]; return [x, y]; };
/** A tile-local point in base orientation -> board squares, for slot k with its current turn. */
export function toBoard(st, k, x, y, pad) { const [ox, oy] = origin(k, pad), [a, b] = rotPt(x, y, rotOf(st, k)); return [ox + a, oy + b]; }
export function slotAt(x, y, pad) {
  const c = Math.floor((x - pad) / TILE), r = Math.floor((y - pad) / TILE), k = key(r, c);
  return inGrid(k) ? k : null;
}
/** Where a point (squares) travels when its room moves: turned by move.turn quarter turns about its slot, then carried to move.to. */
export function carryPoint(x, y, move, pad) {
  const [ox, oy] = origin(move.from, pad); let lx = x - ox, ly = y - oy;
  const q = ((move.turn % 4) + 4) % 4;
  for (let i = 0; i < q; i++) [lx, ly] = [TILE - ly, lx];
  const [tx, ty] = origin(move.to, pad);
  return [tx + lx, ty + ly];
}
/** Board cells (squares) on the Service Line or a safety landing, in every revealed room. */
export function lineCells(st, pad) {
  const out = new Set();
  for (const code of st.revealed) {
    const k = slotIn(st, code);
    for (const [x, y] of LINE[code] ?? []) { const [bx, by] = toBoard(st, k, x + 0.5, y + 0.5, pad); out.add(`${Math.floor(bx)},${Math.floor(by)}`); }
  }
  return out;
}
function doorSeg(ox, oy, side) {
  if (side === "N") return [ox + 2, oy, ox + 4, oy];
  if (side === "S") return [ox + 2, oy + TILE, ox + 4, oy + TILE];
  if (side === "W") return [ox, oy + 2, ox, oy + 4];
  return [ox + TILE, oy + 2, ox + TILE, oy + 4];
}
/**
 * Every wall on the board, in squares: {c:[x1,y1,x2,y2], kind:"solid"|"door", slot, side, reveal?}.
 * A "door" into darkness carries the slot it reveals. A doorway onto a blank wall, an empty socket or the edge is solid.
 */
export function walls(st, pad) {
  const out = [];
  for (const code of st.revealed) {
    const k = slotIn(st, code), t = TILES[code], [ox, oy] = origin(k, pad), r = rotOf(st, k);
    for (const [x1, y1, x2, y2] of t.walls) {
      const [a, b] = rotPt(x1, y1, r), [c, d] = rotPt(x2, y2, r);
      out.push({ c: [ox + a, oy + b, ox + c, oy + d], kind: "solid", slot: k });
    }
    for (const side of openSides(st, k)) {
      const nb = neighbour(k, side), seg = doorSeg(ox, oy, side);
      if (!inGrid(nb) || !codeIn(st, nb)) { out.push({ c: seg, kind: "solid", slot: k, side }); continue; }
      if (isRevealed(st, nb)) { if (!openSides(st, nb).has(OPP[side])) out.push({ c: seg, kind: "solid", slot: k, side }); }
      else out.push({ c: seg, kind: "door", slot: k, side, reveal: nb });
    }
  }
  // the same doorway seen from both tiles produces one wall; a solid wall beats a door
  const rank = { solid: 2, door: 1 }, best = new Map();
  for (const w of out) {
    const [x1, y1, x2, y2] = w.c, id = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)].join(":");
    const have = best.get(id); if (!have || rank[w.kind] > rank[have.kind]) best.set(id, w);
  }
  return [...best.values()];
}
