/**
 * The catacombs' traps. In 5e worlds with Trap Forge active they are laid as hidden Trap Forge tiles, which trigger,
 * roll and apply themselves. Otherwise (and always in Imagi-Nations) they are the module's own hidden zones: when a hero
 * walks into one, the module asks that hero for the trap's save or check and applies the result.
 */
import { MID, G, PAD, IS5, ASSET, setting } from "../config.mjs";
import * as K from "../core/course.mjs";
import { rooms, announce, whisper, hurt, addStatus, esc, centre, isHero } from "./util.mjs";
import { askCheck } from "./checks.mjs";

const TF = "pp-trap-forge";
export const useTF = () => IS5 && !!game.modules.get(TF)?.active && !!setting("useTrapForge");
const boardRect = (st, k, [x, y, w, h]) => {
  const [a, b] = K.toBoard(st, k, x, y, PAD), [c, d] = K.toBoard(st, k, x + w, y + h, PAD);
  return [Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)];
};

/** A room appeared for the first time: lay its traps. */
export async function layTraps(st, k, scene) {
  const code = K.codeIn(st, k), R = (await rooms())[code]; if (!R?.traps?.length) return;
  for (const t of R.traps) {
    const rect = boardRect(st, k, t.rect);
    if (t.manual) { st.traps[t.id] = { room: code, rect, manual: true, armed: true }; continue; }
    if (useTF()) {
      const spec = { name: t.name, category: "The Clockwork Catacombs", damage: t.damage, damageType: t.damageType, save: t.save, customSave: "", dc: t.dc,
        success: t.half ? "half" : "none", failureEffect: t.condition ? t.condition : "", triggerText: t.text, sizeX: rect[2], sizeY: rect[3], art: `modules/${TF}/assets/tiles/${t.art}`,
        hidden: true, reveal: true, reset: t.reset === "repeat" ? "cooldown" : "once", cooldown: t.reset === "repeat" ? 60 : 0, targets: "pcs", minElevation: "", maxElevation: "",
        level: "", destinationOnly: false, triggerArea: "auto", av: "auto", vfxOn: true, sfxOn: true, sound: "", revealArt: "", gain: 0.8, direction: 0,
        trapwrightOwner: "", trapwrightSide: 0, trapwrightExpires: null, armed: true, lastAt: 0, spent: false, then: null };
      await scene.createEmbeddedDocuments("Tile", [{ name: t.name, x: Math.round(rect[0] * G), y: Math.round(rect[1] * G), anchorX: 0, anchorY: 0, width: rect[2] * G, height: rect[3] * G,
        texture: { src: spec.art, anchorX: 0, anchorY: 0 }, hidden: true, alpha: 0.55, sort: 40, flags: { [TF]: { trap: spec }, [MID]: { trap: t.id } } }]);
      st.traps[t.id] = { room: code, rect, tf: true, armed: true };
    } else st.traps[t.id] = { room: code, rect, armed: true, spent: false, lastAt: 0 };
  }
}

/** A hero token moved: did it walk into one of the module's own trap zones? Returns true if something triggered. */
export async function onHeroMove(st, token) {
  if (!isHero(token)) return false;
  const [x, y] = centre(token), sx = x / G, sy = y / G, R = await rooms();
  for (const [id, z] of Object.entries(st.traps ?? {})) {
    if (z.tf || z.manual || !z.armed || z.spent) continue;
    const [rx, ry, rw, rh] = z.rect; if (sx < rx || sx >= rx + rw || sy < ry || sy >= ry + rh) continue;
    const def = R[z.room].traps.find(t => t.id === id);
    if (def.reset === "repeat" && Date.now() - (z.lastAt || 0) < 60000) continue;
    z.lastAt = Date.now(); if (def.reset !== "repeat") z.spent = true;
    await revealMarker(token.parent, id, z, def);
    await announce(def.name, `<p>${esc(def.text)}</p>`);
    await askCheck({ title: `${def.name}: ${token.name}`, text: IS5 ? "" : def.imagiText ?? "", actorId: token.actorId, check: def.check, purpose: { type: "trap", id } });
    return true;
  }
  return false;
}
async function revealMarker(scene, id, z, def) {
  if (!scene || scene.tiles.some(t => t.getFlag(MID, "trapMark") === id)) return;
  const [x, y, w, h] = z.rect;
  await scene.createEmbeddedDocuments("Tile", [{ texture: { src: ASSET(`markers/${def.marker}.webp`) }, x: Math.round((x + w / 2) * G), y: Math.round((y + h / 2) * G),
    anchorX: 0.5, anchorY: 0.5, width: w * G, height: h * G, sort: 30, alpha: 0.9, flags: { [MID]: { managed: "trapmark", trapMark: id } } }]);
}
/** The trap's save or check came back. */
export async function trapResult(st, purpose, ok, actorId) {
  const R = await rooms(), z = st.traps?.[purpose.id]; if (!z) return;
  const def = R[z.room].traps.find(t => t.id === purpose.id), a = game.actors.get(actorId);
  const halved = ok && IS5 && def.half && def.damage;
  if (ok && !halved) return announce(def.name, `<p>${esc(a?.name ?? "The hero")} ${esc(def.dodge ?? "gets clear")}.</p>`);
  const formula = IS5 ? def.damage : def.harm;
  let n = 0;
  if (formula) { const roll = await new Roll(formula).evaluate(); n = halved ? Math.floor(roll.total / 2) : roll.total; await roll.toMessage({ speaker: { alias: def.name }, flavor: `${def.name}: ${a?.name ?? ""}${halved ? " (half)" : ""}` }); await hurt(a, n, def.damageType); }
  if (halved) return announce(def.name, `<p>${esc(a?.name ?? "The hero")} ${esc(def.dodge ?? "gets clear")}, but still takes ${n} damage.</p>`);
  const st_ = IS5 ? def.condition : def.state;
  if (st_) await addStatus(a, st_);
  return announce(def.name, `<p>${esc(a?.name ?? "The hero")} ${esc(def.fail)}${n ? ` (${n} ${IS5 ? "damage" : "harm"})` : ""}.</p>`);
}
/** A trap someone sets off by what they do (the test wheel, the cradle, the needle, the panel, the finale's complications): ask each caught hero. */
export async function fire(st, id, actorIds = []) {
  const R = await rooms(), z = st.traps?.[id]; if (!z) return whisper("Not yet", "<p>That room hasn't been revealed yet.</p>");
  const def = R[z.room].traps.find(t => t.id === id);
  if (!z.armed) return whisper(def.name, "<p>Switched off: nothing happens.</p>");
  if (def.reset !== "repeat") z.armed = false;
  await announce(def.name, `<p>${esc(def.text)}</p>`);
  for (const aid of actorIds) {
    const a = game.actors.get(aid); if (!a) continue;
    await askCheck({ title: `${def.name}: ${a.name}`, text: "", actorId: aid, check: def.check, purpose: { type: "trap", id } });
  }
  return true;
}
/** Switch a trap off (a locked wheel, the HOLD stud, a disarmed needle). */
export async function disarm(st, id, scene) {
  const z = st.traps?.[id]; if (!z) return false;
  z.armed = false;
  if (z.tf) { const t = scene?.tiles.find(t => t.getFlag(MID, "trap") === id); if (t) await t.update({ [`flags.${TF}.trap.armed`]: false }); }
  return true;
}
export const trapIdsIn = (st, code) => Object.entries(st.traps ?? {}).filter(([, z]) => z.room === code).map(([id]) => id);
