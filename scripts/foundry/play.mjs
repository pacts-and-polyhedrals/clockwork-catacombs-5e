/**
 * Running the catacombs: doors, the Request Dial, the Rotary and the Shuttle, keystones and repairs, the sentinels' phases,
 * the finale, checks and handouts. Every handler runs on the leader GM (net.mjs), one at a time.
 */
import { MID, G, PAD, IS5, ALIAS } from "../config.mjs";
import * as K from "../core/course.mjs";
import { registerHandler, requireGM } from "./net.mjs";
import { loadState, saveState, courseScene, draw, spawnRoom, standDown, jammers, tokensOn, begin } from "./board.mjs";
import { esc, btn, row, whisper, announce, rooms, links, partyActors, isHero, tokenData } from "./util.mjs";
import { askCheck, checkText } from "./checks.mjs";
import { layTraps, onHeroMove, trapResult, disarm, fire } from "./traps.mjs";

const gm = fn => async d => { requireGM(d.userId); return fn(d); };
const NAME = { rotary: "the Rotary Gear Chamber (R08)", shuttle: "the Shuttle Workshop (R09)" };
const cap = s => s[0].toUpperCase() + s.slice(1);
const RIDE = { label: "Riding the move", d5: { kind: "save", key: "dex", dc: 12 }, imagi: { stat: "skill", band: "medium" } };
const FLAGNAME = { regulator: "The Regulator is fitted", relief: "The relief is repaired", engine: "The engine is repaired",
                   "relay:east": "The East Relay is isolated", "relay:west": "The West Relay is isolated",
                   "key:K01": "K01 · The Regulator found", "key:K02": "K02 · The Override Handle taken", "key:K03": "K03 · The root strip taken",
                   "key:K04": "K04 · The credentials stamped CURRENT", "key:rubbing": "A rubbing of the plate", "key:schematic": "The relay schematic" };

/* ------------------------------------------------------------------ room cards */
export async function roomCard(code, { again = false } = {}) {
  const R = (await rooms())[code], L = await links(), st = loadState(); if (!R) return;
  const g = R.glance;
  let h = R.readaloud;
  h += `<table class="acc-glance"><tr><th>Doors</th><td>${g.doors}</td></tr><tr><th>Creatures</th><td>${g.foes}</td></tr><tr><th>Traps</th><td>${g.traps}</td></tr><tr><th>Treasure</th><td>${g.loot}</td></tr></table>`;
  h += `<p class="loe-link">@UUID[${L.rooms[code]}]{Open ${code} in the journal}</p>`;
  h += row(btn("Read aloud to the table", "acc.readAloud", { code }, "primary"));
  if (R.checks?.length) {
    h += `<h4>Checks</h4>` + row(...R.checks.map((c, i) => btn(`${c.label} · ${checkText(c)}${c.need ? ` (×${c.need})` : ""}`, "acc.ask", { code, i })));
    const notes = R.checks.filter(c => c.text).map(c => `<li><b>${esc(c.label)}.</b> ${esc(c.text)}</li>`).join("");
    if (notes) h += `<ul class="small">${notes}</ul>`;
  }
  if (R.actions?.length) h += `<h4>In this room</h4>` + row(...R.actions.map(a => btn(a.label, a.action, a.args ?? {})));
  if (R.move === "rotary") h += `<h4>The rotary lever (R07)</h4>` + row(btn("↻ quarter turn clockwise", "acc.rotate", { dir: 1 }), btn("↺ anticlockwise", "acc.rotate", { dir: -1 }));
  if (R.move === "shuttle") h += `<h4>The shuttle plate</h4>` + row(btn("Slide the shuttle (Override Handle fitted)", "acc.slide", { needs: "K02" }));
  if (code === "R20" && st) h += finaleBlock(st);
  return whisper(`${code} · ${R.name}${again ? "" : " appears"}`, h, { kind: "room" });
}
function finaleBlock(st) {
  const left = K.complications(st);
  let h = `<h4>The finale</h4><p class="small">Restore needs K03 and K04 (${K.canRestore(st) ? "<b>both carried</b>" : "not yet"}). Relays isolated: West ${st.relays.west ? "✔" : "✘"}, East ${st.relays.east ? "✔" : "✘"}.</p>`;
  h += left.length ? `<p class="small">Complications left (count 20, never the same twice running): ${left.map(c => esc(c.name)).join(", ")}.</p>` : `<p class="small">Every complication is removed.</p>`;
  const b = [];
  if (left.find(c => c.id === "request")) b.push(btn("Uncommanded Request", "acc.fire", { id: "request" }));
  if (left.find(c => c.id === "pulse")) b.push(btn("Pressure Pulse", "acc.fire", { id: "pulse" }));
  if (left.find(c => c.id === "call")) b.push(btn(`Sentinel Call (${st.sentinelsCalled}/2)`, "acc.call"));
  return h + (b.length ? row(...b) : "");
}

/* ------------------------------------------------------------------ moving the rooms */
async function moveRoom(st, which, { dir = 1, why = "by hand" } = {}) {
  const scene = courseScene();
  const k = which === "rotary" ? K.ROTARY : K.slotIn(st, K.SHUTTLE_CODE);
  const jam = scene ? jammers(st, scene, k) : [];
  if (jam.length) {
    await announce("Two bells… and a grinding stop", `<p>${esc(cap(NAME[which]))} jams: ${esc(jam.map(t => t.name).join(", "))} ${jam.length > 1 ? "are" : "is"} standing in its doorway.</p>`);
    return false;
  }
  const riders = scene ? tokensOn(scene, k) : [];
  const move = which === "rotary" ? K.rotate(st, dir) : K.slide(st);
  await saveState(st); await draw(st, { moves: [move] });
  const seen = st.revealed.includes(move.code), heroes = riders.filter(isHero);
  const what = which === "rotary" ? `turns a quarter turn ${dir > 0 ? "clockwise" : "anticlockwise"}` : `slides ${st.shuttle === "dock" ? "north into its dock" : "south to its park"}`;
  await announce("Two bells, and the doorways flash amber", seen ? `<p>${esc(cap(NAME[which]))} ${what}.${riders.length ? " Everyone in it goes with it." : ""}</p>`
                                                                : `<p>Somewhere in the catacombs, something heavy moves with a grinding of gears.</p>`);
  const sh = K.shape(st);
  await whisper("A room moved", `<p>${esc(cap(NAME[which]))} ${what} (${esc(why)}). Rotary: ${["home", "turned once ↻", "turned twice", "turned three times"][sh.rotary]}; Shuttle: ${sh.shuttle === "dock" ? "docked (E3)" : "parked (E4)"}.`
    + `${sh.lane ? " <b>The diagnostic lane R07–R08–R09–R10 is open.</b>" : ""}</p>`);
  for (const t of heroes) await askCheck({ title: `Riding the move: ${t.name}`, text: IS5 ? "Or fall prone. Nobody is hurt." : "Or be Off-Balance. Nobody is hurt.", actorId: t.actorId, check: RIDE, purpose: { type: "ride" } });
  return true;
}

/* ------------------------------------------------------------------ keystones, repairs, relays, endings */
async function setFlag(st, flag, { by = "" } = {}) {
  const scene = courseScene();
  if (flag.startsWith("key:")) { const kk = flag.slice(4); if (st.keys[kk]) return whisper("Already done", `<p>${esc(FLAGNAME[flag] ?? kk)}.</p>`); st.keys[kk] = true; }
  else if (flag.startsWith("relay:")) { const r = flag.slice(6); if (st.relays[r]) return whisper("Already isolated", `<p>The ${r === "east" ? "East" : "West"} Relay is already dark.</p>`); st.relays[r] = true; }
  else if (flag.startsWith("disarm:")) { const id = flag.slice(7); await disarm(st, id, scene); await saveState(st); return whisper("Made safe", `<p>${esc(id)} can't go off now.</p>`); }
  else if (flag === "slide") { await saveState(st); return moveRoom(st, "shuttle", { why: "the plate forced" }); }
  else if (["regulator", "relief", "engine"].includes(flag)) { if (st[flag]) return whisper("Already done", `<p>${esc(FLAGNAME[flag])}.</p>`); st[flag] = true; if (flag === "regulator") st.keys.K01 = true; }
  else if (["restore", "hold"].includes(flag)) return ending(st, flag);
  await saveState(st);
  if (flag === "regulator") await announce("A bell rings once", "<p>Somewhere in the works a bell rings once, and does not ring again. The rooms are still.</p>");
  if (flag === "relief") await announce("The hiss drops", "<p>The Pressure Chambers settle to a low, even hum.</p>");
  if (flag === "engine") await announce("The engine catches", "<p>The Engine Works shudder, then run smooth. Everywhere, the sentinels' dials tick back into rhythm.</p>");
  if (flag === "relay:east" || flag === "relay:west") await relayDark(st, flag.slice(6), scene);
  const done = FLAGNAME[flag] ?? flag;
  const removed = K.COMPLICATIONS.find(c => c.removedBy === flag);
  await whisper(done, `<p>${esc(done)}${by ? ` (${esc(by)})` : ""}.${flag === "regulator" ? " Stop rolling the Request Dial: the rooms move only by hand now." : ""}${removed ? ` The finale's <b>${esc(removed.name)}</b> is removed.` : ""}</p>`);
  if (K.shutDown(st) && !st.outcome) return ending(st, "shutdown");
}
async function relayDark(st, side, scene) {
  await announce(`The ${side === "east" ? "East" : "West"} Relay goes dark`, "<p>Lamps die along a cabinet of glass and copper. Every grille in the works pauses mid-word.</p>");
  if (side !== "east" || st.relays.west) return;
  // isolated early, the Superintendent fights with one relay: no Classification Beam, a third of its hit points gone
  const sup = scene?.tokens.find(t => t.getFlag(MID, "key") === "super");
  const note = "The Superintendent has only one relay: it loses its Classification Beam and a third of its " + (IS5 ? "hit points" : "Health") + ".";
  if (sup?.actor) {
    const path = IS5 ? "system.attributes.hp" : "system.health", cur = foundry.utils.getProperty(sup.actor, path);
    if (cur) await sup.actor.update({ [`${path}.max`]: Math.round(cur.max * 2 / 3), [`${path}.value`]: Math.min(cur.value, Math.round(cur.max * 2 / 3)) });
    await whisper("One relay left", `<p>${note} Its token has been adjusted.</p>`);
  } else { st.weakened = true; await saveState(st); await whisper("One relay left", `<p>${note} The module will adjust it when it appears in R20.</p>`); }
}
async function ending(st, how) {
  if (st.outcome) return whisper("Already ended", `<p>The works were already ${esc(st.outcome)}.</p>`);
  const scene = courseScene();
  if (how === "restore" && !K.canRestore(st)) return whisper("Not yet", "<p>A restore needs the root strip (K03) and Brasswick's credentials stamped CURRENT (K04), shown on the island.</p>");
  st.outcome = how === "hold" ? "held" : how === "restore" ? "restored" : "shut down";
  if (how !== "hold") {
    for (const id of Object.keys(st.traps ?? {})) await disarm(st, id, scene);
    const n = scene ? await standDown(scene) : 0;
    await saveState(st);
    if (how === "restore") await announce("The works reopen", "<p>The Superintendent lifts the copied strip from its own cylinder and lays it aside. A loose part dropped on a work strip is carried away to the trays. A person walking the same strip is let go, with a courteous apology. "
      + "Every grille says the same thing at once: <i>\"Maintenance personnel are not a fault. Resuming normal operation.\"</i></p>");
    else await announce("The works stop", "<p>The Superintendent stops mid-gesture, claws open, its lamps dimming to a dull orange. Across the catacombs, every machine winds down. It is very quiet.</p>");
    await whisper(how === "restore" ? "Restored" : "Shut down", `<p>${n} construct(s) stood down and every trap switched off. ${how === "restore" ? "Brasswick's gift is earned." : "The works are safe, and closed."} The debrief is at the lift head: <b>Pay the crew</b> on the panel.</p>`);
  } else {
    await saveState(st);
    await announce("Hold and report", "<p>The party walks back down the Service Line. Nothing stops them. Behind them, the Superintendent watches, courteous and certain.</p>");
    await whisper("Hold and report", "<p>An honest report still earns the base pay. The works stay as they are.</p>");
  }
}

/* ------------------------------------------------------------------ results */
export async function onResult({ purpose, ok, actorId }) {
  const st = loadState(); if (!st) return;
  if (purpose.type === "trap") return trapResult(st, purpose, ok, actorId);
  if (purpose.type === "ride") {
    const a = game.actors.get(actorId);
    if (!ok && a) { try { await a.toggleStatusEffect(IS5 ? "prone" : "offBalance", { active: true }); } catch (e) { /* no such status */ } }
    return announce("Riding the move", `<p>${esc(a?.name ?? "The hero")} ${ok ? "keeps their feet" : IS5 ? "goes down in a heap (prone)" : "staggers (Off-Balance)"}.</p>`);
  }
  if (purpose.type === "check") {
    const c = (await rooms())[purpose.code]?.checks?.[purpose.i]; if (!c) return;
    await whisper(`${c.label}: ${ok ? "success" : "failure"}`, `<p><b>${esc(game.actors.get(actorId)?.name ?? "")}</b>: ${ok ? c.ok : c.fail}</p>`);
    if (!ok || !c.set) return;
    if (c.need) {
      const p = st.progress[c.set] = (st.progress[c.set] ?? 0) + 1;
      await saveState(st);
      if (p < c.need) return whisper(c.label, `<p>${p} of ${c.need}.</p>`);
    }
    return setFlag(st, c.set, { by: game.actors.get(actorId)?.name ?? "" });
  }
}

/* ------------------------------------------------------------------ the sentinels' phases */
async function setPhase(st, phase, { quiet = false } = {}) {
  st.phase = phase; await saveState(st);
  const scene = courseScene(); if (!scene) return;
  const ups = scene.tokens.filter(t => t.getFlag(MID, "key") === "sentinel" && !t.getFlag(MID, "stoodDown"))
    .map(t => ({ _id: t.id, [`flags.${MID}.aiOff`]: phase !== "WALK" }));
  if (ups.length) await scene.updateEmbeddedDocuments("Token", ups);
  if (quiet) return;
  const say = { WALK: "Every chest dial clicks to WALK. The sentinels start forward.", QUESTION: "Every chest dial clicks to QUESTION. The sentinels hold up a hand and wait for a work tag.", REST: "Every chest dial clicks to REST. The sentinels stand still." }[phase];
  await announce(`The dials read ${phase}`, `<p>${say}</p>`);
  await whisper("Sentinel phase", `<p>${ups.length} sentinel(s) on ${phase}.${phase === "WALK" ? " The foe AI runs them." : " The foe AI leaves them alone until WALK."}</p>`);
}

/* ------------------------------------------------------------------ handlers */
export function registerPlay() {
  registerHandler("acc.begin", gm(async () => { const st = await begin(); await saveState(st); await roomCard(K.PLAN[K.START].code); }));

  registerHandler("acc.door", async ({ sceneId, wallId }) => {
    const scene = game.scenes.get(sceneId), wall = scene?.walls.get(wallId), st = loadState(); if (!wall || !st) return;
    const f = wall.flags[MID] ?? {}; if (!f.reveal) return;
    const r = K.reveal(st, f.slot, f.side);
    if (r.kind === "blank" || r.kind === "empty") {
      await wall.update({ ds: CONST.WALL_DOOR_STATES.CLOSED });
      if (r.kind === "empty") {
        await announce("An empty socket", "<p>The door opens onto a drop into darkness: a square shaft with rails down its sides and a smell of oil. Something big usually sits here.</p>");
        return whisper("An empty socket", `<p>${K.label(r.key)} is the Shuttle's ${r.key === K.SHUTTLE.dock ? "dock" : "park"}, empty while the Shuttle is at its other socket.</p>`);
      }
      await announce("A blank wall", "<p>The door opens onto bare brick. Whatever is beyond faces another way.</p>");
      return whisper("A blank wall", `<p>Beyond is ${esc(r.code)} at ${K.label(r.key)}, facing away.${r.key === K.ROTARY ? " It is the Rotary: when it turns to face this door, the door leads on." : ""}</p>`);
    }
    if (r.kind !== "room") return draw(st);
    await saveState(st); await draw(st, { scene });
    if (r.first) {
      const code = r.code;
      await spawnRoom(st, r.key, scene);
      await layTraps(st, r.key, scene);
      await saveState(st);
      if (code === "R20" && st.weakened) { st.weakened = false; await relayDark(st, "east", scene); }
      if (st.phase !== "WALK") await setPhase(st, st.phase, { quiet: true });
      await saveState(st);
      await roomCard(code);
    }
  });

  registerHandler("acc.dial", gm(async () => {
    const st = loadState(); if (!st) return;
    if (st.regulator || st.outcome) return whisper("The Request Dial", "<p>Requests are held: the Regulator is fitted (or the works are at rest). Stop rolling.</p>");
    const roll = await new Roll("1d6").evaluate();
    await roll.toMessage({ speaker: { alias: ALIAS }, flavor: "The Request Dial (end of the meaningful turn)" });
    st.turn++;
    const req = K.dialRequest(st, roll.total);
    if (!req) { await saveState(st); return announce("A bell, a pause", "<p>Somewhere a bell rings, and nothing moves.</p>"); }
    await moveRoom(st, req === "slide" ? "shuttle" : "rotary", { dir: 1, why: `Request Dial ${roll.total}: ${req.toUpperCase()}` });
    await saveState(st);
  }));

  registerHandler("acc.rotate", gm(async ({ dir = 1 }) => { const st = loadState(); if (st) await moveRoom(st, "rotary", { dir, why: "the rotary lever" }); }));
  registerHandler("acc.slide", gm(async ({ needs }) => {
    const st = loadState(); if (!st) return;
    if (needs && !st.keys[needs]) return whisper("Locked to WORK LINE", `<p>The plate needs the Override Handle (K02, in R11). Without it, force the plate: ${IS5 ? "DC 15 Intelligence (Arcana) or Dexterity (thieves' tools)" : "a Smarts + Hands Bridge Roll (DL Hard)"}, from the room card's checks.</p>`);
    await moveRoom(st, "shuttle", { why: needs ? "the Override Handle" : "by hand" });
  }));
  registerHandler("acc.move", gm(async ({ which, dir = 1 }) => { const st = loadState(); if (st) await moveRoom(st, which, { dir, why: "by hand (panel)" }); }));

  registerHandler("acc.flag", gm(async ({ flag, needs }) => {
    const st = loadState(); if (!st) return;
    if (needs && !st.keys[needs]) return whisper("Not yet", `<p>That needs ${esc(K.KEYSTONES[needs] ?? needs)} (${esc(needs)}).</p>`);
    return setFlag(st, flag, { by: needs ? K.KEYSTONES[needs] : "" });
  }));
  registerHandler("acc.phase", gm(async ({ phase }) => { const st = loadState(); if (st) await setPhase(st, phase); }));
  registerHandler("acc.fire", gm(async ({ id, actorIds = [] }) => { const st = loadState(); if (!st) return; await fire(st, id, actorIds); await saveState(st); }));
  registerHandler("acc.call", gm(async () => {
    const st = loadState(), scene = courseScene(); if (!st || !scene) return;
    if (st.engine) return whisper("Sentinel Call", "<p>The engine is repaired: no sentinel answers.</p>");
    if (st.sentinelsCalled >= 2) return whisper("Sentinel Call", "<p>Two sentinels have already answered. No more come.</p>");
    const k = K.slotIn(st, "R20"), [bx, by] = K.toBoard(st, k, 5.5, 4.5, PAD);
    const d = await tokenData("sentinel", bx - 0.5, by - 0.5); if (!d) return;
    d.flags = foundry.utils.mergeObject(d.flags ?? {}, { [MID]: { room: "R20", spawned: true, works: true, key: "sentinel" } });
    await scene.createEmbeddedDocuments("Token", [d]);
    st.sentinelsCalled++; await saveState(st);
    await announce("Sentinel Call", "<p>Heavy feet on the Control Approach: a Workshop Sentinel comes up to join the fight.</p>");
  }));
  registerHandler("acc.rest", gm(async () => announce("A rest on the landing", "<p>Tamsin trims the lamps and keeps watch. The works don't hunt; they wait.</p>")));
  registerHandler("acc.note", gm(async ({ text }) => whisper("Noted", `<p>${esc(text)}</p>`)));

  registerHandler("acc.standDown", gm(async ({ code, text }) => {
    const scene = courseScene(); if (!scene) return; const n = await standDown(scene, code);
    if (text) await announce("Stand down", `<p>${esc(text)}</p>`);
    await whisper("Stand down", `<p>${n} creature(s) in ${esc(code)} stood down: neutral, and left alone by the foe AI.</p>`);
  }));
  registerHandler("acc.disarm", gm(async ({ id, text }) => {
    const st = loadState(); if (!st) return; const ok = await disarm(st, id, courseScene()); await saveState(st);
    if (ok && text) await announce("Made safe", `<p>${esc(text)}</p>`);
    if (!ok) await whisper("Nothing to make safe", "<p>That room isn't on the board yet.</p>");
  }));

  registerHandler("acc.readAloud", gm(async ({ code }) => { const R = (await rooms())[code]; if (R) await announce(R.name, R.readaloud.replace(/<div class="ra-label">[^<]*<\/div>/, "")); }));
  registerHandler("acc.card", gm(async ({ code }) => roomCard(code, { again: true })));
  registerHandler("acc.ask", gm(async ({ code, i, actorId }) => {
    const c = (await rooms())[code]?.checks?.[i]; if (!c) return;
    return askCheck({ title: c.label, text: "", actorId, check: c, purpose: { type: "check", code, i } });   // the check's notes are for the GM: they stay on the room card
  }));
  registerHandler("acc.manual", gm(async ({ purpose, ok, actorId }) => onResult({ purpose, ok, actorId })));
  registerHandler("acc.handout", gm(async ({ id }) => {
    const L = await links(), uuid = L.handouts?.[id], page = uuid ? await fromUuid(uuid) : null; if (!page) return;
    await announce(page.name, `<div class="acc-handout">${page.text.content}</div>`, { kind: "handout" });
  }));

  registerHandler("acc.pay", gm(async ({ each, lines, gift }) => {
    const party = partyActors(), C = IS5 ? "gp" : "crowns";
    if (IS5) for (const a of party) { const gp = Number(a.system?.currency?.gp ?? 0); await a.update({ "system.currency.gp": gp + each }); }
    await announce("Pay day", `<p>Horngrim counts out <b>${each} ${C}</b> each to ${esc(party.map(a => a.name).join(", "))}.</p><ul>${lines.map(l => `<li>${esc(l)}</li>`).join("")}</ul>`
      + (gift ? "<p>Brasswick presses a piece of his own work into each tester's hands (Appendix B: Brasswick's Gifts).</p>" : ""));
    await announce("Silver contract complete", `<p>The party reaches <b>level ${IS5 ? 6 : 4}</b>.</p>`);
  }));

  registerHandler("acc.moved", async ({ sceneId, tokenId }) => {
    const st = loadState(), scene = game.scenes.get(sceneId), t = scene?.tokens.get(tokenId); if (!st || !t) return;
    if (await onHeroMove(st, t)) await saveState(st);
  });
  registerHandler("acc.revealAll", gm(async () => {
    const st = loadState(); if (!st) return; const scene = courseScene();
    for (const k of Object.keys(K.PLAN)) { const c = K.codeIn(st, k); if (c && !st.revealed.includes(c)) st.revealed.push(c); }
    for (const c of [...st.revealed]) { if (!st.spawned.includes(c)) { const k = K.slotIn(st, c); await spawnRoom(st, k, scene); await layTraps(st, k, scene); } }
    await saveState(st); await draw(st, { scene });
  }));
}
