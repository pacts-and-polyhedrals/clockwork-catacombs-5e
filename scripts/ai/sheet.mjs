/**
 * Foe AI, part 2: what a creature can do, read from its dnd5e sheet (activities: dnd5e 4 and later). Every attack, save
 * ability, damaging spell and heal becomes an "option" with its reach or range, to-hit or DC, average damage, area and
 * cost; Multiattack is read from its text. Nothing here rolls dice.
 */
const NUM = { one: 1, once: 1, two: 2, twice: 2, three: 3, thrice: 3, four: 4, five: 5, six: 6 };
const INCAP = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious", "dead"];
export const SAVE_NAMES = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };

const strip = h => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
/** Average of a dice formula (with the actor's roll data), without rolling. */
export function average(formula, data = {}) {
  if (!formula) return 0;
  try {
    if (globalThis.Roll?.prototype?.evaluateSync) {
      const lo = new Roll(String(formula), data).evaluateSync({ minimize: true }).total, hi = new Roll(String(formula), data).evaluateSync({ maximize: true }).total;
      if (Number.isFinite(lo) && Number.isFinite(hi)) return (lo + hi) / 2;
    }
  } catch (e) { /* fall through to a plain reading */ }
  const f = String(formula).replace(/@[\w.]+/g, m => { const v = m.slice(1).split(".").reduce((o, k) => o?.[k], data); return Number.isFinite(Number(v)) ? String(v) : "0"; });
  let total = 0;
  for (const m of f.matchAll(/([+-]?)\s*(\d*)d(\d+)/g)) total += (m[1] === "-" ? -1 : 1) * (Number(m[2]) || 1) * (Number(m[3]) + 1) / 2;
  const rest = f.replace(/([+-]?)\s*(\d*)d(\d+)(kh\d*|kl\d*|r\d*|x\d*)?/g, "");
  for (const m of rest.matchAll(/([+-]?)\s*(\d+)/g)) total += (m[1] === "-" ? -1 : 1) * Number(m[2]);
  return Math.max(0, total);
}
const activitiesOf = item => { const a = item?.system?.activities; if (!a) return []; return a.contents ?? (a.values ? [...a.values()] : Object.values(a)); };
const rollData = (item, act) => { try { return act?.getRollData?.() ?? item?.getRollData?.() ?? {}; } catch (e) { return {}; } };
function damageOf(item, act) {
  try {
    const cfg = act.getDamageConfig?.({}) ?? null;
    if (cfg?.rolls?.length) return cfg.rolls.map(r => ({ formula: (r.parts ?? []).join(" + "), type: r.options?.type ?? r.options?.types?.[0] ?? "", data: r.data ?? rollData(item, act) }));
  } catch (e) { /* older shape */ }
  const lab = act.labels?.damages; if (lab?.length) return lab.map(d => ({ formula: d.formula, type: d.damageType ?? "", data: rollData(item, act) }));
  const parts = act.damage?.parts ?? (act.healing ? [act.healing] : []);
  return parts.filter(Boolean).map(p => ({ formula: p.formula ?? [p.number && p.denomination ? `${p.number}d${p.denomination}` : "", p.bonus].filter(Boolean).join(" + "), type: [...(p.types ?? [])][0] ?? "", data: rollData(item, act) }));
}
function usesOk(item) {
  const u = item.system?.uses; if (!u || !u.max) return true;
  const value = u.value ?? (Number(u.max) - Number(u.spent ?? 0));
  return value > 0;
}
const isRecharge = item => (item.system?.uses?.recovery ?? []).some?.(r => r.period === "recharge") || !!item.system?.recharge?.value;
/** Lowest spell slot the actor still has at or above `level` ("pact" if only pact slots), or null. */
export function slotFor(actor, level) {
  if (!level) return 0;
  const sp = actor.system?.spells ?? {};
  for (let l = level; l <= 9; l++) if ((sp[`spell${l}`]?.value ?? 0) > 0) return l;
  if ((sp.pact?.value ?? 0) > 0 && (sp.pact?.level ?? 0) >= level) return "pact";
  return null;
}
function spellOk(actor, item) {
  const lvl = item.system?.level ?? 0; if (!lvl) return { ok: true, slot: 0 };
  const mode = item.system?.method ?? item.system?.preparation?.mode ?? "prepared";
  if (mode === "atwill") return { ok: true, slot: 0 };
  if (mode === "innate") return { ok: usesOk(item), slot: 0, uses: true };
  const slot = slotFor(actor, lvl); return { ok: slot !== null, slot };
}

/** One sheet, read. */
export function readActor(actor) {
  const sys = actor.system ?? {}, ab = sys.abilities ?? {};
  const score = k => Number(ab[k]?.value) || 10, mod = k => Number(ab[k]?.mod ?? Math.floor((score(k) - 10) / 2));
  const statuses = new Set(actor.statuses ?? []);
  const items = actor.items?.contents ?? [...(actor.items ?? [])];
  const feats = items.filter(i => i.type === "feat").map(i => i.name.toLowerCase());
  const options = [];
  for (const item of items) {
    if (!["weapon", "feat", "spell", "equipment"].includes(item.type)) continue;
    if (/multiattack/i.test(item.name)) continue;
    const spell = item.type === "spell", sp = spell ? spellOk(actor, item) : { ok: true, slot: 0 };
    for (const act of activitiesOf(item)) {
      if (!["attack", "save", "damage", "heal"].includes(act.type)) continue;
      const dmg = damageOf(item, act), avg = dmg.reduce((n, d) => n + average(d.formula, d.data), 0);
      const range = act.range ?? item.system?.range ?? {}, irange = item.system?.range ?? {};
      const units = range.units ?? irange.units ?? "ft";
      const toSq = v => units === "ft" || !units ? Math.max(1, Math.round((Number(v) || 0) / 5)) : units === "self" || units === "touch" ? 1 : Math.max(1, Math.round(Number(v) || 1));
      const tmpl = act.target?.template ?? {};
      const area = tmpl.type ? { type: tmpl.type, size: Math.max(1, Math.round((Number(tmpl.size) || 5) / 5)), self: ["cone", "line"].includes(tmpl.type) || range.units === "self" } : null;
      const opt = { id: `${item.id}.${act.id ?? act._id ?? act.type}`, name: item.name, item, activity: act, spell, level: item.system?.level ?? 0,
        slot: sp.slot, avg, damage: dmg, dmgType: dmg.map(d => d.type).filter(Boolean).join("/"), area, recharge: isRecharge(item),
        available: sp.ok && (spell ? (!sp.uses || usesOk(item)) : usesOk(item)), limited: !!(item.system?.uses?.max) || (spell && sp.slot !== 0) };
      if (act.type === "attack") {
        const ranged = (act.attack?.type?.value ?? "") === "ranged";
        const toHit = parseInt(String(act.labels?.toHit ?? "").replace(/\s/g, ""), 10);
        const prof = Number(sys.attributes?.prof) || 2;
        opt.kind = ranged ? "ranged" : "melee";
        const flat = act.attack?.flat && Number.isFinite(Number(act.attack?.bonus)) ? Number(act.attack.bonus) : NaN;
        opt.toHit = Number.isFinite(toHit) ? toHit : Number.isFinite(flat) ? flat : prof + Math.max(mod("str"), item.system?.properties?.has?.("fin") || ranged ? mod("dex") : -9) + Number(item.system?.magicalBonus || 0);
        if (ranged) { opt.range = toSq(range.value ?? irange.value ?? 30); opt.long = Math.max(opt.range, toSq(range.long ?? irange.long ?? range.value ?? 30)); }
        else { const reach = Number(range.reach ?? irange.reach) || (item.system?.properties?.has?.("rch") ? 10 : 5); opt.reach = Math.max(1, Math.round(reach / 5)); }
      } else if (act.type === "save") {
        const ab0 = act.save?.ability; const abil = ab0 instanceof Set ? [...ab0][0] : Array.isArray(ab0) ? ab0[0] : ab0;
        opt.kind = "save"; opt.save = { ability: abil || "dex", dc: Number(act.save?.dc?.value) || (8 + (Number(sys.attributes?.prof) || 2) + mod(sys.attributes?.spellcasting || "int")), onSave: act.damage?.onSave ?? "half" };
        opt.range = area?.self ? 0 : toSq(range.value ?? 30); opt.reach = opt.range;
      } else if (act.type === "damage") { opt.kind = "auto"; opt.range = toSq(range.value ?? 30); }
      else { opt.kind = "heal"; opt.range = units === "touch" ? 1 : toSq(range.value ?? 30); }
      if (opt.kind !== "heal" && opt.avg <= 0 && !opt.save) continue;     // nothing to gain from it in a fight
      options.push(opt);
    }
  }
  // Multiattack: "two attacks: one with its bite and one with its claws", "three longsword attacks"
  let multi = null; const ma = items.find(i => /multiattack/i.test(i.name));
  if (ma) {
    const text = strip(ma.system?.description?.value).toLowerCase(), seq = [];
    for (const o of options.filter(o => o.kind === "melee" || o.kind === "ranged")) {
      const n = o.name.toLowerCase().replace(/[()]/g, ""), stem = n.replace(/s$/, "");
      const re = new RegExp(`\\b(one|two|three|four|five|six|twice|\\d+)\\b(?:\\s+\\w+){0,4}?\\s+(?:with (?:its|his|her|their) )?${stem.replace(/[.*+?^${}|[\]\\]/g, "\\$&")}s?\\b`);
      const m = text.match(re); if (m) for (let k = 0; k < (NUM[m[1]] ?? Number(m[1]) ?? 1); k++) seq.push(o.id);
    }
    if (!seq.length) {
      const m = text.match(/makes? (one|two|three|four|five|\d+)\b/); const n = m ? (NUM[m[1]] ?? Number(m[1])) : 2;
      const best = options.filter(o => o.kind === "melee" || o.kind === "ranged").sort((a, b) => b.avg - a.avg)[0];
      if (best) for (let k = 0; k < n; k++) seq.push(best.id);
    }
    if (seq.length > 1) multi = seq;
  }
  const hp = sys.attributes?.hp ?? {};
  const mv = sys.attributes?.movement ?? {};
  const walk = Number(mv.walk) || 30, fly = Number(mv.fly) || 0;
  return {
    name: actor.name, str: score("str"), dex: score("dex"), con: score("con"), int: score("int"), wis: score("wis"), cha: score("cha"),
    type: String(sys.details?.type?.value ?? sys.details?.race ?? "").toLowerCase(), ac: Number(sys.attributes?.ac?.value) || 10,
    hp: Number(hp.value) || 0, hpMax: Number(hp.max) || Number(hp.value) || 1, speed: Math.max(1, Math.floor(Math.max(walk, fly) / 5)),
    statuses, incap: INCAP.some(s => statuses.has(s)), concentrating: statuses.has("concentrating"),
    caster: items.some(i => i.type === "spell" && (i.system?.level ?? 0) > 0),
    packTactics: feats.some(f => /pack tactics/.test(f)), magicResistance: feats.some(f => /magic resistance/.test(f)),
    fearless: feats.some(f => /fearless|undying|brave|relentless/.test(f)), options, multi,
  };
}
