/**
 * Foe AI, part 4: running a foe's turn at the table, for solo play. When combat reaches a hostile creature (setting
 * "Solo play: foes act on their own"), the AI plans its turn and the DM, playing the heroes, confirms each step:
 *   the plan (go, go for someone else, Dodge instead, or "I'll run this one")
 *   moving away from a hero (they may take their opportunity attack first)
 *   every hit (Shield, another +AC reaction, or a miss after all)
 *   every save (roll it with the hero's sheet, or say how it went)
 *   every lot of damage (apply, apply half for Uncanny Dodge or Evasion, or none)
 * then the turn ends (or moves on by itself). Rolls go through the dnd5e system, so the cards are the usual ones.
 */
import { MID, setting } from "../config.mjs";
import { esc, isHero, whisper } from "../foundry/util.mjs";
import { lineSet } from "../foundry/board.mjs";
import { registerHandler, isLeader, requireGM } from "../foundry/net.mjs";
import { rollFor } from "../foundry/checks.mjs";
import { snapshot, corners } from "./geom.mjs";
import { readActor, SAVE_NAMES, slotFor } from "./sheet.mjs";
import { decide, edge, canUse, caught } from "./brain.mjs";

const PENDING = new Map(); let SEQ = 0;
const SHIELD = new Map();          // hero token id -> AC bonus until that hero's next turn
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isFoeToken = t => t?.disposition === -1 && t.actor && !t.actor.hasPlayerOwner && !isHero(t);
export const aiOn = () => { try { return !!setting("soloAI"); } catch (e) { return false; } };
const pauseMode = () => { try { return setting("soloPause") ?? "plan"; } catch (e) { return "plan"; } };
export function aiControls(combatant) {
  const t = combatant?.token; if (!aiOn() || !t || combatant.defeated) return false;
  return isFoeToken(t) && !t.getFlag?.(MID, "aiOff") && (t.actor?.type ?? "npc") === "npc";
}

/* ------------------------------------------------------------------ reading the field */
function readToken(t, G) {
  const a = t.actor; if (!a) return null;
  const side = isHero(t) || t.disposition === 1 ? "hero" : t.disposition === -1 ? "foe" : "other";
  const hp = a.system?.attributes?.hp ?? {}, st = new Set(a.statuses ?? []);
  const saves = {}; for (const k of ["str", "dex", "con", "int", "wis", "cha"]) { const ab = a.system?.abilities?.[k] ?? {}; saves[k] = Number(ab.save?.value ?? ab.save ?? ab.mod ?? 0) || 0; }
  const items = a.items?.contents ?? [...(a.items ?? [])];
  return { id: t.id, doc: t, actor: a, name: t.name ?? a.name, side, cx: Math.round(t.x / G), cy: Math.round(t.y / G), size: Math.max(1, Math.round(Number(t.width) || 1)),
    ac: Number(a.system?.attributes?.ac?.value) || 10, acBonus: SHIELD.get(t.id) ?? 0, hp: Number(hp.value) || 0, hpMax: Number(hp.max) || 1, statuses: st, saves,
    incap: ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].some(s => st.has(s)), dead: side !== "hero" && (Number(hp.value) || 0) <= 0 || st.has("dead"),
    hidden: !!t.hidden, concentrating: st.has("concentrating"), caster: items.some(i => i.type === "spell" && (i.system?.level ?? 0) > 0),
    magicResistance: items.some(i => i.type === "feat" && /magic resistance/i.test(i.name)), reach: 1, works: !!t.getFlag?.(MID, "works") };
}
function field(token) {
  const S = snapshot(token.parent, readToken), me = S.byId.get(token.id);
  S.forbid = lineSet();   // PROTECT MAINTENANCE: constructs of the works never enter the Service Line or the landings, nor swing at anyone on them
  if (me) me.sheet = readActor(token.actor);
  return { S, me };
}

/* ------------------------------------------------------------------ cards that wait for the DM */
function card(token, title, body, extra = "") {
  return `<div class="loe-card loe-ai"><header>${esc(title)}<span class="loe-private">Foe AI</span></header>${body}${extra}</div>`;
}
/** Post a card and wait for the DM to press one of its buttons. Resolves to the chosen key. */
async function ask(token, title, body, choices) {
  const pid = `ai${Date.now().toString(36)}${++SEQ}`;
  const buttons = `<div class="loe-row">${choices.map(([k, label, primary]) => `<button type="button" class="loe-btn${primary ? " primary" : ""}" data-loe-action="acc.ai.choose" data-loe-args='${esc(JSON.stringify({ pid, c: k }))}'>${esc(label)}</button>`).join("")}</div>`;
  const msg = await ChatMessage.create({ speaker: ChatMessage.getSpeaker?.({ token }) ?? { alias: token.name }, content: card(token, title, body, buttons), flags: { [MID]: { ai: pid } } });
  const c = await new Promise(res => PENDING.set(pid, res));
  const label = choices.find(x => x[0] === c)?.[1] ?? c;
  try { await msg.update({ content: card(token, title, body, `<p class="small">→ <strong>${esc(label)}</strong></p>`) }); } catch (e) { /* card gone */ }
  return c;
}
const say = (token, title, body) => ChatMessage.create({ speaker: ChatMessage.getSpeaker?.({ token }) ?? { alias: token.name }, content: card(token, title, body) });
export function chooseHandler({ pid, c }) {
  const r = PENDING.get(pid);
  if (!r) return whisper("Foe AI", "<p>That step is no longer waiting (the world was reloaded, or it was already answered). Use the panel's <em>Run this foe's turn</em> to start the turn again, or run it yourself.</p>");
  PENDING.delete(pid); r(c);
}

/* ------------------------------------------------------------------ dice, through the system where it can */
async function rollAttack(opt, mode, actor) {
  try {
    const rolls = await opt.activity?.rollAttack?.({ advantage: mode > 0, disadvantage: mode < 0 }, { configure: false }, { create: true });
    const r = Array.isArray(rolls) ? rolls[0] : rolls;
    if (r && Number.isFinite(r.total)) { const d = r.d20?.total ?? r.dice?.[0]?.total ?? null; return { total: r.total, d20: d, crit: !!(r.isCritical ?? d === 20), fumble: !!(r.isFumble ?? d === 1) }; }
  } catch (e) { console.warn(`${MID} | AI attack roll through the system failed; rolling it here`, e); }
  const r = await new Roll(`${mode > 0 ? "2d20kh" : mode < 0 ? "2d20kl" : "1d20"} + ${opt.toHit}`).evaluate();
  await r.toMessage({ speaker: ChatMessage.getSpeaker?.({ actor }), flavor: `${opt.name}: attack` });
  const d = r.dice?.[0]?.total ?? r.terms?.[0]?.total; return { total: r.total, d20: d, crit: d === 20, fumble: d === 1 };
}
async function rollDamage(opt, crit, actor) {
  try {
    const rolls = await opt.activity?.rollDamage?.({ isCritical: crit }, { configure: false }, { create: true });
    const list = Array.isArray(rolls) ? rolls : rolls ? [rolls] : [];
    if (list.length && list.every(r => Number.isFinite(r.total))) return list.map((r, i) => ({ value: r.total, type: r.options?.type ?? opt.damage[i]?.type ?? "" }));
  } catch (e) { console.warn(`${MID} | AI damage roll through the system failed; rolling it here`, e); }
  const out = [];
  for (const d of opt.damage) {
    const formula = crit ? String(d.formula).replace(/(\d*)d(\d+)/g, (m, n, f) => `${(Number(n) || 1) * 2}d${f}`) : d.formula;
    const R = CONFIG.Dice?.DamageRoll ?? Roll, r = await new R(formula, d.data ?? {}).evaluate();
    await r.toMessage({ speaker: ChatMessage.getSpeaker?.({ actor }), flavor: `${opt.name}: ${d.type || "damage"}${crit ? " (critical)" : ""}` });
    out.push({ value: r.total, type: d.type });
  }
  return out;
}
async function applyDamage(actor, parts, mult = 1, heal = false) {
  const list = parts.map(p => ({ value: p.value, type: heal ? "healing" : p.type || "none", properties: new Set() }));
  try { if (actor.applyDamage) return await actor.applyDamage(list, { multiplier: mult }); } catch (e) {
    try { return await actor.applyDamage(Math.floor(list.reduce((n, p) => n + p.value, 0) * mult) * (heal ? -1 : 1)); } catch (e2) { console.warn(e2); } }
  const hp = actor.system?.attributes?.hp ?? {}, total = Math.floor(list.reduce((n, p) => n + p.value, 0) * mult);
  return actor.update({ "system.attributes.hp.value": Math.max(0, Math.min(hp.max ?? 999, (hp.value ?? 0) + (heal ? total : -total))) });
}
async function spend(actor, opt) {
  const it = opt.item;
  if (opt.spell && opt.level > 0 && opt.slot !== 0) { const s = slotFor(actor, opt.level); if (s === "pact") await actor.update({ "system.spells.pact.value": actor.system.spells.pact.value - 1 }); else if (s) await actor.update({ [`system.spells.spell${s}.value`]: actor.system.spells[`spell${s}`].value - 1 }); }
  else if (it?.system?.uses?.max) await it.update({ "system.uses.spent": (Number(it.system.uses.spent) || 0) + 1 });
}
async function rechargeAll(actor, token) {
  for (const it of actor.items ?? []) {
    const u = it.system?.uses; if (!u?.max || (u.value ?? (u.max - (u.spent ?? 0))) > 0) continue;
    const rec = (u.recovery ?? []).find?.(r => r.period === "recharge"); if (!rec) continue;
    if (u.rollRecharge) { try { await u.rollRecharge({ apply: true }); continue; } catch (e) { /* by hand below */ } }
    const need = Number(rec.formula) || 6, r = await new Roll("1d6").evaluate();
    if (r.total >= need) { await it.update({ "system.uses.spent": 0 }); await say(token, "Recharge", `<p>${esc(it.name)} recharges (${r.total}).</p>`); }
  }
}

/* ------------------------------------------------------------------ the turn */
const RUNNING = new Set();
export async function runTurn(combat, combatant, { force = false } = {}) {
  const token = combatant?.token; if (!token || (!force && !aiControls(combatant))) return;
  const key = `${combat.id}:${combat.round}:${combat.turn}`; if (RUNNING.has(key)) return; RUNNING.add(key);
  try { await turn(combat, combatant, token); } catch (e) { console.error(`${MID} | foe AI`, e); await whisper("Foe AI", `<p>Something went wrong running ${esc(token.name)}'s turn (${esc(e.message)}). Run it yourself; the console has details.</p>`); }
  finally { RUNNING.delete(key); }
}
async function turn(combat, combatant, token) {
  const actor = token.actor, mode = pauseMode();
  if ((actor.system?.attributes?.hp?.value ?? 1) <= 0) { await say(token, `${token.name} is down`, "<p>It skips its turn.</p>"); return combat.nextTurn(); }
  if (setting("soloRecharge")) await rechargeAll(actor, token);
  let { S, me } = field(token), plan = decide(S, me, { flanking: setting("flanking") });
  if (plan.mode === "none") { await say(token, `${token.name} can't act`, `<p>${esc(plan.why)}</p>`); return finish(combat, token); }
  // 1. the plan
  if (mode === "plan") for (;;) {
    const others = (plan.others ?? []).map(o => [`t:${o.target}`, `Go for ${o.name} instead`]);
    const c = await ask(token, `${token.name}'s turn`, `<p class="small">${esc(plan.mind)}</p><p><strong>${esc(plan.why)}</strong></p>`,
      [["go", "Go", true], ...others, ["dodge", "Dodge instead"], ["mine", "I'll run this one"]]);
    if (c === "go") break;
    if (c === "mine") return;
    if (c === "dodge") { plan = { ...plan, mode: "hold", path: null, act: { kind: "dodge" }, why: `${token.name} takes the Dodge action.` }; break; }
    if (c.startsWith("t:")) { ({ S, me } = field(token)); plan = decide(S, me, { flanking: setting("flanking"), only: c.slice(2) }); }
  } else await say(token, `${token.name}'s turn`, `<p class="small">${esc(plan.mind)}</p><p><strong>${esc(plan.why)}</strong></p>`);
  // 2. moving (opportunity attacks first)
  if (plan.path?.length > 1) {
    if (plan.provokes?.length && mode !== "none") {
      const who = plan.provokes.map(id => S.byId.get(id)?.name).filter(Boolean).join(", ");
      const c = await ask(token, "Opportunity attack", `<p>${esc(token.name)} is about to leave <strong>${esc(who)}</strong>'s reach. Make the opportunity attack now if you want to, then carry on.</p>`, [["go", "Carry on", true], ["stop", "Stop the turn here"]]);
      if (c === "stop") return;
      if ((actor.system?.attributes?.hp?.value ?? 1) <= 0) return say(token, `${token.name} falls`, `<p>It goes down before it can move.</p>`);
    }
    for (const step of corners(plan.path)) { await token.update({ x: step.x * S.G, y: step.y * S.G }); await sleep(320); }
    ({ S, me } = field(token));
  }
  // 3. the action
  const k = plan.act?.kind;
  if (k === "dodge") await say(token, "Dodge", `<p>${esc(token.name)} takes the Dodge action: attacks against it have disadvantage until its next turn.</p>`);
  else if (k === "dash" || k === "disengage") await say(token, k === "dash" ? "Dash" : "Disengage", `<p>${esc(plan.why)}</p>`);
  else if (k === "multi" || k === "attack") {
    let target = S.byId.get(plan.act.target);
    for (const id of plan.act.options) {
      const opt = me.sheet.options.find(o => o.id === id); if (!opt) continue;
      ({ S, me } = field(token)); target = S.byId.get(target?.id) ?? null;
      if (!target || target.hp <= 0 || !canUse(S, me, me.cx, me.cy, target, opt)) target = retarget(S, me, opt);
      if (!target) { await say(token, "No one in reach", `<p>${esc(token.name)} has no one left in reach for its ${esc(opt.name)}.</p>`); break; }
      await attack(token, me, S, opt, target, mode);
      if ((actor.system?.attributes?.hp?.value ?? 1) <= 0) break;
    }
  } else if (k === "save" || k === "area") {
    const opt = me.sheet.options.find(o => o.id === plan.act.options[0]), aim = S.byId.get(plan.act.target);
    if (opt && aim) await saveAction(token, me, S, opt, aim, mode);
  } else if (k === "heal") {
    const opt = me.sheet.options.find(o => o.id === plan.act.options[0]), who = S.byId.get(plan.act.target);
    if (opt && who) { await spend(actor, opt); const parts = await rollDamage(opt, false, actor); await applyDamage(who.actor, parts, 1, true);
      await say(token, "Healing", `<p>${esc(token.name)} heals ${esc(who.name)} for ${parts.reduce((n, p) => n + p.value, 0)}.</p>`); }
  }
  return finish(combat, token);
}
function retarget(S, me, opt) {
  const t = S.tokens.filter(x => x.side !== me.side && x.side !== "other" && !x.dead && !x.hidden && x.hp > 0 && canUse(S, me, me.cx, me.cy, x, opt));
  return t.sort((a, b) => a.hp - b.hp)[0] ?? null;
}
async function attack(token, me, S, opt, target, mode) {
  const e = edge(S, me, me.cx, me.cy, target, opt, { flanking: setting("flanking") });
  const tag = `${e.adv.length ? ` with advantage (${e.adv.join(", ")})` : ""}${e.dis.length ? ` at disadvantage (${e.dis.join(", ")})` : ""}${e.adv.length && e.dis.length ? ": they cancel out" : ""}`;
  if (opt.limited && !opt.recharge) await spend(token.actor, opt); else if (opt.recharge) await spend(token.actor, opt);
  const r = await rollAttack(opt, e.mode, token.actor);
  let ac = target.ac + (SHIELD.get(target.id) ?? 0);
  let hit = !r.fumble && (r.crit || r.total >= ac);
  const head = `${token.name} → ${target.name}`;
  const line = () => `<p>${esc(opt.name)}${esc(tag)}: <strong>${r.total}</strong>${r.d20 != null ? ` (d20: ${r.d20})` : ""} against AC ${ac}: <strong>${r.crit ? "a critical hit" : r.fumble ? "a natural 1, a miss" : hit ? "a hit" : "a miss"}</strong>.</p>`;
  if (!hit) { await say(token, head, line()); return; }
  if (mode !== "none") {
    const hasShield = (target.actor?.items ?? []).some?.(i => i.type === "spell" && /^shield$/i.test(i.name));
    const choices = r.crit ? [["hit", "Critical hit", true], ["miss", "It misses after all"]]
      : [["hit", "It hits", true], ...(hasShield ? [["shield", "Shield (+5 AC)"]] : []), ["ac2", "+2 AC (reaction or effect)"], ["miss", "It misses after all"]];
    const c = await ask(token, head, line() + `<p class="small">${r.crit ? "A natural 20 hits whatever the AC." : `Has ${esc(target.name)} got a reaction to raise their AC, or something that makes it miss?`}</p>`, choices);
    if (c === "miss") { await say(token, head, `<p>The ${esc(opt.name.toLowerCase())} misses ${esc(target.name)}.</p>`); return; }
    if (c === "shield" || c === "ac2") {
      const add = c === "shield" ? 5 : 2; SHIELD.set(target.id, (SHIELD.get(target.id) ?? 0) + add); ac += add;
      if (r.total < ac) { await say(token, head, `<p>${c === "shield" ? "A shimmering shield" : "The defence"} turns the blow: ${r.total} against AC ${ac}, a miss.${c === "shield" ? " (AC +5 until their next turn.)" : ""}</p>`); return; }
      await say(token, head, `<p>Still a hit: ${r.total} against AC ${ac}.</p>`);
    }
  }
  const parts = await rollDamage(opt, r.crit, token.actor), total = parts.reduce((n, p) => n + p.value, 0);
  await damageStep(token, target, parts, total, mode, `${esc(opt.name)}${r.crit ? " (critical)" : ""}`);
}
async function damageStep(token, target, parts, total, mode, what) {
  const types = parts.map(p => `${p.value} ${p.type}`).join(" + ");
  let c = "full";
  if (mode !== "none") c = await ask(token, `Damage to ${target.name}`, `<p>${what}: <strong>${total}</strong> damage (${esc(types)}). Resistances and immunities are applied by the sheet.</p>`,
    [["full", "Apply it", true], ["half", "Apply half (Uncanny Dodge, Evasion…)"], ["none", "No damage"]]);
  if (c === "none") return;
  await applyDamage(target.actor, parts, c === "half" ? 0.5 : 1);
  const hp = target.actor.system?.attributes?.hp?.value ?? 0;
  if (hp <= 0) await say(token, `${target.name} goes down`, `<p>${esc(target.name)} drops to 0 hit points.</p>`);
}
async function saveAction(token, me, S, opt, aim, mode) {
  const hit = caught(S, me, me.cx, me.cy, aim, opt).filter(t => t.side !== "other" && !t.dead);
  await spend(token.actor, opt);
  const parts = await rollDamage(opt, false, token.actor), total = parts.reduce((n, p) => n + p.value, 0);
  await say(token, `${token.name}: ${opt.name}`, `<p>${esc(opt.name)}${opt.area ? ` (${opt.area.size * 5}-ft ${esc(opt.area.type)})` : ""} catches ${esc(hit.map(t => t.name).join(", ") || "no one")}. ${opt.kind === "save" ? `${SAVE_NAMES[opt.save.ability]} save, DC ${opt.save.dc}; ${opt.save.onSave === "half" ? "half damage on a success" : "no damage on a success"}.` : ""}</p>`);
  for (const t of hit) {
    let saved = false;
    if (opt.kind === "save") {
      const c = t.side === "hero" && mode !== "none"
        ? await ask(token, `${t.name}: ${SAVE_NAMES[opt.save.ability]} save`, `<p>DC ${opt.save.dc}. Roll it from ${esc(t.name)}'s sheet (choose advantage in the dialog if they have it), or say how it went.</p>`, [["roll", `Roll ${t.name}'s save`, true], ["ok", "They succeed"], ["fail", "They fail"]])
        : "roll";
      if (c === "roll") { const tot = await rollFor(t.actor, "save", opt.save.ability, opt.save.dc); saved = tot != null && tot >= opt.save.dc; }
      else saved = c === "ok";
    }
    const mult = opt.kind === "save" ? (saved ? (opt.save.onSave === "half" ? 0.5 : 0) : 1) : 1;
    if (!mult) { await say(token, t.name, `<p>${esc(t.name)} saves and takes no damage.</p>`); continue; }
    const scaled = parts.map(p => ({ ...p, value: Math.floor(p.value * mult) }));
    if (t.side === "hero") await damageStep(token, t, scaled, Math.floor(total * mult), mode, `${esc(opt.name)}${saved ? " (saved: half)" : ""}`);
    else await applyDamage(t.actor, scaled, 1);
  }
}
async function finish(combat, token) {
  const mode = pauseMode();
  if (setting("soloAdvance") || mode === "none") { await sleep(300); return combat.nextTurn(); }
  const c = await ask(token, `End of ${token.name}'s turn`, "", [["next", "Next turn", true], ["stay", "Stay on this turn"]]);
  if (c === "next" && combat.combatant?.token?.id === token.id) await combat.nextTurn();
}

/* ------------------------------------------------------------------ wiring */
export function registerAI() {
  const gm = fn => async args => { requireGM(args.userId); return fn(args); };
  registerHandler("acc.ai.choose", gm(chooseHandler), { immediate: true });
  // started, not awaited: the turn waits on the DM's answers, which must not queue behind it
  registerHandler("acc.ai.run", gm(async () => { const c = game.combat; if (!c?.combatant) return whisper("Foe AI", "<p>No combat is running.</p>"); runTurn(c, c.combatant, { force: true }); }));
  registerHandler("acc.ai.toggle", gm(async ({ ids, off }) => { for (const [sid, tid] of ids) { const t = game.scenes.get(sid)?.tokens.get(tid); if (t) await t.setFlag(MID, "aiOff", !!off); } }));
  const onTurn = combat => {
    if (!isLeader() || !combat?.started) return;
    const cur = combat.combatant; if (!cur) return;
    if (cur.token && !isFoeToken(cur.token)) SHIELD.delete(cur.token.id);       // a hero's turn: their Shield runs out
    if (aiControls(cur)) setTimeout(() => runTurn(combat, cur), 400);
  };
  Hooks.on("updateCombat", (combat, change) => { if ("turn" in change || "round" in change) onTurn(combat); });
  Hooks.on("combatStart", combat => onTurn(combat));
}
