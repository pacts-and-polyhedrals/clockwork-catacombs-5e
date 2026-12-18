import { MID, G, IS5, ALIAS } from "../config.mjs";
export const esc = v => foundry.utils.escapeHTML(String(v ?? ""));
export const gmIds = () => game.users.filter(u => u.isGM).map(u => u.id);
let LINKS = null, ROOMS = null, ACTORS = null;
const json = async f => (await fetch(`modules/${MID}/data/${f}`)).json();
export async function links() { LINKS ??= await json("links.json"); return LINKS; }
export async function rooms() { ROOMS ??= await json("rooms.json"); return ROOMS; }
export async function actorData() { ACTORS ??= await json("actors.json"); return ACTORS; }
export function link(uuid, label) { return uuid ? `@UUID[${uuid}]{${label}}` : esc(label); }

/** A button inside a chat card or the panel. Clicking it runs `action` on the leader GM with `args`. */
export function btn(label, action, args = {}, cls = "") {
  return `<button type="button" class="loe-btn ${cls}" data-loe-action="${esc(action)}" data-loe-args='${esc(JSON.stringify(args))}'>${esc(label)}</button>`;
}
export const row = (...b) => `<div class="loe-row">${b.filter(Boolean).join("")}</div>`;
/** A card whispered to every GM. */
export async function whisper(title, body, { flags = {}, kind = "gm" } = {}) {
  return ChatMessage.create({ speaker: { alias: ALIAS }, whisper: gmIds(),
    content: `<div class="loe-card acc-card loe-${kind}"><header>${esc(title)}<span class="loe-private">${IS5 ? "DM" : "Storyteller"} only</span></header>${body}</div>`, flags: { [MID]: flags } });
}
/** A card the whole table sees. Never put GM information in one of these. */
export async function announce(title, body, { kind = "public", flags = {} } = {}) {
  return ChatMessage.create({ speaker: { alias: ALIAS }, content: `<div class="loe-card acc-card loe-${kind}"><header>${esc(title)}</header>${body}</div>`, flags: { [MID]: flags } });
}
export const centre = t => [t.x + (t.width * G) / 2, t.y + (t.height * G) / 2];
export const isHero = t => t?.actor?.type === "character" || !!t?.actor?.hasPlayerOwner;
export const partyTokens = scene => (scene?.tokens ?? []).filter(t => isHero(t) && !t.getFlag(MID, "cast"));
/** The party: player-owned characters. */
export function partyActors() {
  const own = game.actors.filter(a => a.type === "character" && a.hasPlayerOwner);
  return own.length ? own : game.actors.filter(a => a.type === "character");
}
export async function actorByKey(key) { return game.actors.find(a => a.getFlag(MID, "key") === key) ?? null; }
/** Token data for the module actor `key`, its top-left at grid square (sx, sy) on the board. */
export async function tokenData(key, sx, sy, extra = {}) {
  const a = await actorByKey(key); if (!a) { console.warn(`${MID} | missing actor ${key}; install the adventure first.`); return null; }
  const td = await a.getTokenDocument({ x: Math.round(sx * G), y: Math.round(sy * G), ...extra });
  return td.toObject();
}
/** Pin a journal page to the map as a book icon (GM only: the adventure's journals have no player permission). */
export function noteData(uuid, x, y, text, flags = {}) {
  const m = /^JournalEntry\.([^.]+)(?:\.JournalEntryPage\.([^.]+))?/.exec(uuid ?? ""); if (!m) return null;
  return { entryId: m[1], pageId: m[2] ?? null, x: Math.round(x), y: Math.round(y), text, fontSize: 24, iconSize: 56,
           texture: { src: "icons/svg/book.svg", tint: "#c9a227" }, textAnchor: CONST.TEXT_ANCHOR_POINTS.BOTTOM, global: false, flags: { [MID]: flags } };
}
/** Harm an actor through its own system: 5e hit points (resistances apply), Imagi-Nations Health. */
export async function hurt(actor, n, type = "") {
  if (!actor || !(n > 0)) return;
  if (IS5) {
    if (typeof actor.applyDamage === "function") return actor.applyDamage([{ value: n, ...(type && CONFIG.DND5E?.damageTypes?.[type] ? { type } : {}) }]);
    const hp = actor.system?.attributes?.hp; if (hp) return actor.update({ "system.attributes.hp.value": Math.max(0, (hp.value ?? 0) - n) });
  } else {
    const h = actor.system?.health; if (h) return actor.update({ "system.health.value": Math.max(0, (h.value ?? 0) - n) });
  }
}
/** Apply a status (5e condition id, or an Imagi-Nations State id). */
export async function addStatus(actor, id) {
  if (!actor || !id) return;
  try { await actor.toggleStatusEffect(id, { active: true }); } catch (e) { console.warn(`${MID} | status ${id}`, e); }
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
