/**
 * The catacombs scene: building it, saving the course state, and drawing the state onto the canvas. Everything the module
 * draws carries flags[MID].managed so it can be redrawn without touching the GM's own work.
 */
import { MID, G, PAD, ASSET, IS5, setting, setSetting, SCENE_NAME } from "../config.mjs";
import * as K from "../core/course.mjs";
import { centre, isHero, tokenData, partyActors, partyTokens, links, rooms, noteData } from "./util.mjs";

export const loadState = () => { const s = setting("course"); return s ? foundry.utils.deepClone(s) : null; };
export async function saveState(st) { if (st.log.length > 200) st.log = st.log.slice(-200); await setSetting("course", st); }
export const courseScene = () => game.scenes.find(s => s.getFlag(MID, "course"));
export const sq = v => v * G;
export const WIDTH = K.COLS * K.TILE + 2 * PAD, HEIGHT = K.ROWS * K.TILE + 2 * PAD;
export const slotOfToken = t => { const [x, y] = centre(t); return K.slotAt(x / G, y / G, PAD); };

export async function ensureScene() {
  let scene = courseScene();
  if (scene) return scene;
  scene = await Scene.create({
    name: SCENE_NAME, navName: "The Catacombs", width: sq(WIDTH), height: sq(HEIGHT), padding: 0, backgroundColor: "#0b0907",
    grid: { size: G, type: CONST.GRID_TYPES.SQUARE, distance: IS5 ? 5 : 1, units: IS5 ? "ft" : "tiles", color: "#c9a227", alpha: 0.08 },
    tokenVision: true, fog: { exploration: true }, environment: { darknessLevel: 0, globalLight: { enabled: true } },
    initial: { x: sq(PAD + 3), y: sq(PAD + 15), scale: 0.6 }, flags: { [MID]: { course: true } }
  });
  return scene;
}

/* ------------------------------------------------------------------ drawing */
const managed = (coll, kind) => coll.filter(d => d.getFlag(MID, "managed") === kind);
function wallDoc(w) {
  const S = CONST.WALL_SENSE_TYPES, D = CONST.WALL_DOOR_TYPES, DS = CONST.WALL_DOOR_STATES;
  const c = w.c.map(v => Math.round(sq(v)));
  const base = { c, move: CONST.WALL_MOVEMENT_TYPES.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, door: D.NONE, ds: DS.CLOSED,
                 flags: { [MID]: { managed: "wall", kind: w.kind, slot: w.slot, side: w.side ?? null, reveal: w.reveal ?? null } } };
  if (w.kind === "door") base.door = D.DOOR;
  if (w.kind === "sealed" || w.kind === "riddle") { base.door = D.DOOR; base.ds = DS.LOCKED; }
  return base;
}
/** Foundry v14 places a tile by its anchor (the centre by default): work in top-left squares, convert at the end. */
const centred = o => ({ ...o, x: Math.round(o.x + o.width / 2), y: Math.round(o.y + o.height / 2), anchorX: 0.5, anchorY: 0.5 });
const TS = sq(K.TILE);

export async function draw(st, { moves = [], scene = courseScene(), animate = true } = {}) {
  if (!scene) return;
  if (moves.length) await carryTokens(scene, moves, animate);
  const L = await links(), R = await rooms();
  // tiles: one per revealed room, kept by code so a room that slides keeps its tile
  const want = new Map(st.revealed.map(c => [c, K.slotIn(st, c)]));
  const ups = [], mk = [], del = [];
  for (const t of managed(scene.tiles, "tile")) {
    const code = t.getFlag(MID, "code");
    if (!want.has(code)) { del.push(t.id); continue; }
    const k = want.get(code), [ox, oy] = K.origin(k, PAD), x = Math.round(sq(ox) + TS / 2), y = Math.round(sq(oy) + TS / 2), rot = K.rotOf(st, k) * 90;
    if (t.x !== x || t.y !== y || t.rotation !== rot || t.getFlag(MID, "slot") !== k)
      ups.push({ _id: t.id, x, y, anchorX: 0.5, anchorY: 0.5, width: TS, height: TS, rotation: rot, [`flags.${MID}.slot`]: k });
    want.delete(code);
  }
  for (const [code, k] of want) {
    const [ox, oy] = K.origin(k, PAD);
    mk.push(centred({ texture: { src: ASSET(`tiles/${code}.webp`) }, x: sq(ox), y: sq(oy), width: TS, height: TS, rotation: K.rotOf(st, k) * 90, sort: 0,
                      flags: { [MID]: { managed: "tile", slot: k, code } } }));
  }
  if (del.length) await scene.deleteEmbeddedDocuments("Tile", del);
  if (ups.length) await scene.updateEmbeddedDocuments("Tile", ups, { animate: false });
  if (mk.length) await scene.createEmbeddedDocuments("Tile", mk);
  // walls: redrawn whole (doors that were open stay open where they still lead somewhere)
  const wasOpen = new Set(managed(scene.walls, "wall").filter(w => w.ds === CONST.WALL_DOOR_STATES.OPEN).map(w => w.c.join(":")));
  const old = managed(scene.walls, "wall").map(w => w.id);
  if (old.length) await scene.deleteEmbeddedDocuments("Wall", old);
  const nw = K.walls(st, PAD).map(wallDoc);
  for (const w of nw) if (w.door && w.ds === CONST.WALL_DOOR_STATES.CLOSED && wasOpen.has(w.c.join(":")) && !w.flags[MID].reveal) w.ds = CONST.WALL_DOOR_STATES.OPEN;
  if (nw.length) await scene.createEmbeddedDocuments("Wall", nw);
  // lights: a glow in every revealed tile, in its own colour
  const oldL = managed(scene.lights, "light").map(l => l.id);
  if (oldL.length) await scene.deleteEmbeddedDocuments("AmbientLight", oldL);
  const lights = st.revealed.map(code => { const k = K.slotIn(st, code), [ox, oy] = K.origin(k, PAD), t = K.TILES[code];
    return { x: sq(ox + 3), y: sq(oy + 3), config: { dim: IS5 ? 25 : 5, bright: IS5 ? 10 : 2, color: t.light, alpha: 0.3, animation: { type: "torch", speed: 1, intensity: 1 } },
             flags: { [MID]: { managed: "light", slot: k, code } } }; });
  if (lights.length) await scene.createEmbeddedDocuments("AmbientLight", lights);
  // journal pins on revealed rooms (kept by code: a pin rides its room)
  const have = new Map(managed(scene.notes, "pin").map(n => [n.getFlag(MID, "code"), n])), notes = [];
  for (const code of st.revealed) {
    const k = K.slotIn(st, code), uuid = L.rooms?.[code];
    const [ox, oy] = K.origin(k, PAD), x = Math.round(sq(ox + 5.3)), y = Math.round(sq(oy + 0.75));
    if (have.has(code)) { const n = have.get(code); if (n.x !== x || n.y !== y) await n.update({ x, y }); have.delete(code); continue; }
    const d = noteData(uuid, x, y, `${code} · ${R[code]?.name ?? ""}`, { managed: "pin", slot: k, code }); if (d) notes.push(d);
  }
  for (const n of have.values()) await n.delete();
  if (notes.length) await scene.createEmbeddedDocuments("Note", notes);
}

/** Tokens ride the room they stand on: turned with the Rotary, carried with the Shuttle. */
async function carryTokens(scene, moves, animate) {
  const ups = [];
  for (const t of scene.tokens) {
    const [x, y] = centre(t), k = K.slotAt(x / G, y / G, PAD), mv = moves.find(m => m.from === k); if (!mv) continue;
    const [nx, ny] = K.carryPoint(x / G, y / G, mv, PAD);
    ups.push({ _id: t.id, x: Math.round(sq(nx) - t.width * G / 2), y: Math.round(sq(ny) - t.height * G / 2) });
  }
  if (ups.length) await scene.updateEmbeddedDocuments("Token", ups, { animate, animation: { duration: 900 }, [MID]: { carry: true } });
}
/** Which tokens stand in a piece's doorways (they jam it). */
export function jammers(st, scene, k) {
  const [ox, oy] = K.origin(k, PAD), cells = K.doorwayCells(st, k);
  return scene.tokens.filter(t => { const [x, y] = centre(t), cx = Math.floor(x / G) - ox, cy = Math.floor(y / G) - oy; return cells.some(([a, b]) => a === cx && b === cy); });
}
export const tokensOn = (scene, k) => scene.tokens.filter(t => slotOfToken(t) === k);
/** Board cells on the Service Line and the safety landings ("x,y" in squares), for the foe AI. */
export const lineSet = () => { const st = loadState(); return st ? K.lineCells(st, PAD) : new Set(); };

/* ------------------------------------------------------------------ creatures */
/** Place a room's creatures (first visit only), scaled by party size. */
export async function spawnRoom(st, k, scene = courseScene()) {
  const code = K.codeIn(st, k), R = (await rooms())[code]; if (!R || st.spawned.includes(code)) return [];
  st.spawned.push(code);
  const n = Math.max(1, partyActors().length), mk = [];
  for (const s of R.spawns ?? []) {
    if (s.min && n < s.min) continue;
    if (s.max && n > s.max) continue;
    const [bx, by] = K.toBoard(st, k, s.cell[0] + 0.5, s.cell[1] + 0.5, PAD);
    const d = await tokenData(s.key, bx - 0.5, by - 0.5, { hidden: !!setting("spawnHidden") && !s.ally });
    if (!d) continue;
    d.flags = foundry.utils.mergeObject(d.flags ?? {}, { [MID]: { room: code, spawned: true, works: !!s.works, key: s.key } });
    if (s.ally) d.disposition = CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    mk.push(d);
  }
  if (mk.length) await scene.createEmbeddedDocuments("Token", mk);
  return mk;
}
/** Constructs of one room, or the whole works, stand down: neutral, and the foe AI leaves them alone. */
export async function standDown(scene, code = null) {
  const ups = scene.tokens.filter(t => t.getFlag(MID, "spawned") && (!code || t.getFlag(MID, "room") === code) && t.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE)
    .map(t => ({ _id: t.id, disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL, [`flags.${MID}.aiOff`]: true, [`flags.${MID}.stoodDown`]: true }));
  if (ups.length) await scene.updateEmbeddedDocuments("Token", ups);
  return ups.length;
}

/* ------------------------------------------------------------------ beginning */
const PARTY_CELLS = [[0, 2], [0, 3], [1, 2], [1, 3], [2, 3], [2, 4], [1, 4], [0, 4]];   // off the lift, onto the Service Line
export async function begin({ seed = Date.now() } = {}) {
  const scene = await ensureScene();
  for (const [coll, name] of [[scene.tiles, "Tile"], [scene.walls, "Wall"], [scene.lights, "AmbientLight"], [scene.notes, "Note"]]) {
    const ids = coll.filter(d => d.getFlag(MID, "managed") || d.getFlag("pp-trap-forge", "trap")?.category === "The Clockwork Catacombs").map(d => d.id);
    if (ids.length) await scene.deleteEmbeddedDocuments(name, ids);
  }
  const oldT = scene.tokens.filter(t => t.getFlag(MID, "spawned") || t.getFlag(MID, "cast")).map(t => t.id);
  if (oldT.length) await scene.deleteEmbeddedDocuments("Token", oldT);
  const st = K.createState({ seed });
  await saveState(st);
  await draw(st, { scene });
  // the party at Reception, off the lift; Brasswick and Tick by the desk
  const have = new Set(scene.tokens.map(t => t.actorId)), toks = [];
  for (const [i, a] of partyActors().entries()) {
    if (have.has(a.id)) continue;
    const [cx, cy] = PARTY_CELLS[i % PARTY_CELLS.length], [bx, by] = K.toBoard(st, K.START, cx, cy, PAD);
    toks.push((await a.getTokenDocument({ x: sq(bx), y: sq(by) })).toObject());
  }
  const R = (await rooms())[K.PLAN[K.START].code];
  for (const s of R.cast ?? []) {
    const [bx, by] = K.toBoard(st, K.START, s.cell[0], s.cell[1], PAD);
    const d = await tokenData(s.key, bx, by, { disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY }); if (d) { d.flags = foundry.utils.mergeObject(d.flags ?? {}, { [MID]: { cast: s.key } }); toks.push(d); }
  }
  if (toks.length) await scene.createEmbeddedDocuments("Token", toks);
  await scene.activate();
  return st;
}
export { partyTokens, isHero };
