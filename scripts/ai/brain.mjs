/**
 * Foe AI, part 3: deciding. A small utility AI: every reachable square × every option × every hero gets a score
 * (expected damage at that square, with advantage and disadvantage worked out, plus what the creature cares about), and
 * the best one is the plan. What a creature cares about comes from its mind:
 *   Intelligence: how cleverly it fights (0 instinct · 1 crude · 2 trained · 3 cunning)
 *     instinct  attacks whatever is closest, never mind the cost;
 *     crude     the nearest foe, or the weakest of the nearest two; ignores opportunity attacks;
 *     trained   picks the best target and square, avoids opportunity attacks, takes flanks, saves its big abilities;
 *     cunning   all that, plus focus on the wounded, spellcasters and anyone concentrating, keeps ranged attackers out of
 *               reach, avoids being surrounded, and won't catch its allies in an area.
 *   Wisdom: how watchful and cautious (notices concentration from 13; flees sooner from 14; careless under 8).
 *   Type: undead, constructs, oozes and plants (and fearless creatures) never flee.
 */
import { reachable, pathTo, gap, sees, flanks, onCells } from "./geom.mjs";

export function mind(sheet) {
  const int = sheet.int, wis = sheet.wis;
  const tactics = int <= 3 ? 0 : int <= 7 ? 1 : int <= 11 ? 2 : 3;
  const mindless = /undead|construct|ooze|plant/.test(sheet.type) || sheet.fearless;
  const flee = mindless || int < 4 && !/beast/.test(sheet.type) ? 0 : wis >= 14 ? 0.35 : wis <= 7 ? 0.15 : 0.25;
  const label = ["Instinct", "Crude", "Trained", "Cunning"][tactics];
  const what = ["attacks whatever is closest", "goes for the nearest foe, or the weakest close by", "picks its targets and squares, avoids opportunity attacks, flanks with its allies",
    "flanks, focuses the wounded, spellcasters and anyone concentrating, and keeps out of reach when it shoots"][tactics];
  const wnote = wis >= 14 ? "; watchful, and pulls back sooner when hurt" : wis <= 7 ? "; careless" : "";
  return { tactics, watchful: wis >= 13, flee, mindless, text: `${label} (Int ${int}, Wis ${wis}): ${what}${wnote}${mindless ? "; never flees" : ""}.` };
}

const ADV_T = ["paralyzed", "restrained", "stunned", "unconscious", "blinded", "petrified"];
const DIS_ME = ["poisoned", "blinded", "prone", "restrained", "frightened"];
/** Advantage and disadvantage for one attack from square (x, y), with the reasons (shown on the cards). */
export function edge(S, me, x, y, target, opt, { flanking = true } = {}) {
  const adv = [], dis = [], d = gap(x, y, me.size, target.cx, target.cy, target.size);
  const allies = S.tokens.filter(t => t.side === me.side && t.id !== me.id && !t.dead);
  const enemies = S.tokens.filter(t => t.side !== me.side && t.side !== "other" && !t.dead && !t.incap);
  if (opt.kind === "melee" && flanking && flanks(S, me, x, y, target, allies)) adv.push("flanking");
  if ((opt.kind === "melee" || opt.kind === "ranged") && me.sheet?.packTactics && allies.some(a => !a.incap && gap(a.cx, a.cy, a.size, target.cx, target.cy, target.size) <= 1)) adv.push("pack tactics");
  for (const s of ADV_T) if (target.statuses?.has(s)) adv.push(`target ${s}`);
  if (target.statuses?.has("prone")) (d <= 1 ? adv : dis).push(d <= 1 ? "target prone" : "target prone at range");
  if (target.statuses?.has("invisible") && !me.statuses?.has("truesight")) dis.push("target invisible");
  if (target.statuses?.has("dodging")) dis.push("target dodging");
  for (const s of DIS_ME) if (me.statuses?.has(s)) dis.push(s);
  if (opt.kind === "ranged") {
    if (d > (opt.range ?? 6)) dis.push("long range");
    if (enemies.some(e => gap(x, y, me.size, e.cx, e.cy, e.size) <= 1)) dis.push("enemy within 5 ft");
  }
  return { adv, dis, mode: adv.length && !dis.length ? 1 : dis.length && !adv.length ? -1 : 0 };
}
export function hitChance(toHit, ac, mode = 0) {
  const p = Math.min(0.95, Math.max(0.05, (21 + toHit - ac) / 20));
  return mode > 0 ? 1 - (1 - p) ** 2 : mode < 0 ? p * p : p;
}
const saveFail = (dc, bonus, adv = false) => { const p = Math.min(0.95, Math.max(0.05, (dc - 1 - bonus) / 20)); return adv ? p * p : p; };

/** In reach (or range and sight) of the target from square (x, y)? */
export function canUse(S, me, x, y, target, opt) {
  const d = gap(x, y, me.size, target.cx, target.cy, target.size);
  if (opt.kind === "melee") return d <= (opt.reach ?? 1) && !(me.works && onCells(target, S.forbid));   // no reaching onto the Service Line
  if (opt.kind === "ranged") return d <= (opt.long ?? opt.range ?? 6) && sees(S, me, target, x, y);
  if (opt.kind === "save" || opt.kind === "auto") return (opt.area?.self ? d <= (opt.area.size ?? 1) : d <= Math.max(1, opt.range ?? 6)) && sees(S, me, target, x, y);
  if (opt.kind === "heal") return d <= Math.max(1, opt.range ?? 1);
  return false;
}
/** Who an area catches, aimed at `target` from square (x, y). */
export function caught(S, me, x, y, target, opt) {
  const a = opt.area; if (!a) return [target];
  const live = S.tokens.filter(t => t.side !== "other" && !t.dead && t.id !== me.id);
  const cx = t => t.cx + t.size / 2, cy = t => t.cy + t.size / 2, mx = x + me.size / 2, my = y + me.size / 2;
  if (!a.self) return live.filter(t => Math.max(Math.abs(cx(t) - cx(target)), Math.abs(cy(t) - cy(target))) <= a.size / (a.type === "cube" ? 2 : 1));
  const ang = Math.atan2(cy(target) - my, cx(target) - mx);
  return live.filter(t => {
    const dx = cx(t) - mx, dy = cy(t) - my, dist = Math.hypot(dx, dy); if (dist > a.size + 0.5) return false;
    const off = Math.abs(((Math.atan2(dy, dx) - ang + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    return a.type === "line" ? Math.abs(Math.sin(off) * dist) <= 0.6 && Math.cos(off) > 0 : off <= 0.48;   // a 5e cone is ~53° wide
  });
}

/** Expected value of using `opt` on `target` from (x, y), and what it would do. */
function valueOf(S, me, P, x, y, target, opt, cfg) {
  if (!canUse(S, me, x, y, target, opt)) return null;
  if (opt.kind === "heal") {
    const missing = target.hpMax - target.hp; if (target.hp / target.hpMax > 0.4) return null;
    return { v: Math.min(opt.avg, missing) * 1.1, targets: [target.id], e: { adv: [], dis: [], mode: 0 } };
  }
  if (target.side === me.side) return null;
  if (opt.kind === "melee" || opt.kind === "ranged") {
    const e = edge(S, me, x, y, target, opt, cfg), p = hitChance(opt.toHit, target.ac + (target.acBonus ?? 0), e.mode);
    return { v: p * opt.avg + 0.05 * opt.avg, targets: [target.id], e, p };
  }
  // saves and automatic damage, single or area
  const hit = caught(S, me, x, y, target, opt); let v = 0;
  for (const t of hit) {
    const per = opt.kind === "auto" ? opt.avg : (() => { const f = saveFail(opt.save.dc, t.saves?.[opt.save.ability] ?? 0, t.magicResistance && opt.spell); return opt.avg * (f + (opt.save.onSave === "half" ? 0.5 * (1 - f) : 0)); })();
    if (t.side === me.side) v -= P.tactics >= 3 ? per * 2.5 : P.tactics >= 2 ? per * 1.2 : 0;
    else if (t.hp > 0) v += per;
  }
  return { v, targets: hit.filter(t => t.side !== me.side).map(t => t.id), allies: hit.filter(t => t.side === me.side).map(t => t.id), e: { adv: [], dis: [], mode: 0 } };
}

/**
 * The plan for this creature's turn. Returns { mode, why, dest, path, provokes, act: {kind, options, target, targets},
 * expect, edge, others } where mode is attack | dash | flee | hold | none.
 */
export function decide(S, me, cfg = {}) {
  const sh = me.sheet, P = mind(sh), flanking = cfg.flanking !== false;
  const out = (o) => ({ mind: P.text, ...o });
  if (sh.incap || me.incap) return out({ mode: "none", why: `${me.name} can't act.` });
  const heroesAll = S.tokens.filter(t => t.side !== me.side && t.side !== "other" && !t.dead && !t.hidden);
  const standing = heroesAll.filter(t => t.hp > 0), heroes = standing.length ? standing : (P.tactics === 0 ? heroesAll : []);
  if (!heroes.length) return out({ mode: "hold", why: `${me.name} has no one to fight.` });
  const enemies = heroes.map(h => ({ ...h, reach: h.reach ?? 1 }));
  // flee: hurt enough, and minded to
  if (P.flee && sh.hp / sh.hpMax <= P.flee) {
    const disengage = P.tactics >= 2, map = reachable(S, me, sh.speed * (disengage ? 1 : 2), { careful: false, enemies: disengage ? [] : enemies });
    let best = null;
    for (const n of map.values()) { if (!n.canEnd) continue; const far = Math.min(...heroes.map(h => gap(n.x, n.y, me.size, h.cx, h.cy, h.size))); if (!best || far > best.far || (far === best.far && n.steps < best.n.steps)) best = { n, far }; }
    if (best && best.far > Math.min(...heroes.map(h => gapNow(me, h)))) return out({ mode: "flee", why: `${me.name} is badly hurt (${sh.hp}/${sh.hpMax} HP) and ${disengage ? "disengages" : "dashes away"}.`,
      dest: { x: best.n.x, y: best.n.y }, path: pathTo(map, best.n), provokes: best.n.provokes, act: { kind: disengage ? "disengage" : "dash" } });
  }
  // what it might do
  const opts = sh.options.filter(o => o.available);
  if (!opts.length) return out({ mode: "hold", why: `${me.name} has nothing it can use.` });
  const atWill = opts.filter(o => !o.limited || o.recharge);
  const sets = [];
  if (sh.multi) { const seq = sh.multi.map(id => opts.find(o => o.id === id)).filter(Boolean); if (seq.length > 1) sets.push({ kind: "multi", seq }); }
  for (const o of opts) sets.push({ kind: o.area ? "area" : o.kind === "heal" ? "heal" : o.kind === "save" ? "save" : "attack", seq: [o] });
  // who it is willing to go for
  const nearest = [...heroes].sort((a, b) => gapNow(me, a) - gapNow(me, b));
  const pool = cfg.only ? heroes.filter(h => h.id === cfg.only) : P.tactics === 0 ? nearest.slice(0, 1) : P.tactics === 1 ? nearest.slice(0, 2) : heroes;
  const map = reachable(S, me, sh.speed, { careful: P.tactics >= 2, enemies });
  const allies = S.tokens.filter(t => t.side === me.side && !t.dead);
  let best = null; const byTarget = new Map();
  const bestAtWill = { v: 0 };
  for (const n of map.values()) {
    if (!n.canEnd) continue;
    for (const set of sets) {
      const targets = set.kind === "heal" ? allies : pool;
      for (const t of targets) {
        let v = 0, parts = [], ok = false;
        for (const o of set.seq) { const r = valueOf(S, me, P, n.x, n.y, t, o, { flanking }); if (r) { v += r.v; parts.push(r); ok = true; } }
        if (!ok) continue;
        const first = parts[0];
        // what the creature cares about, beyond the damage
        if (set.kind !== "heal" && P.tactics >= 2) {
          if (v >= t.hp) v += 4;
          v += (1 - t.hp / t.hpMax) * (P.tactics >= 3 ? 3 : 1.5);
          if ((P.tactics >= 3 || P.watchful) && t.concentrating) v += 4;
          if (P.tactics >= 3 && t.caster) v += 2;
        }
        if (P.tactics === 1) v += (1 - t.hp / t.hpMax) * 1;
        if (P.tactics >= 2) v -= n.provokes.length * 2.5;
        if (P.tactics >= 3) {
          const adj = heroes.filter(h => gap(n.x, n.y, me.size, h.cx, h.cy, h.size) <= 1).length;
          if (set.seq.every(o => o.kind === "ranged" || o.kind === "save")) v += adj ? -2 * adj : 1; else v -= Math.max(0, adj - 1) * 0.6;
        }
        if (P.tactics === 0) v -= n.steps * 0.5;           // the shortest way to the nearest thing
        v -= n.steps * 0.02;
        const limited = set.seq.some(o => o.limited && !o.recharge);
        if (!limited) bestAtWill.v = Math.max(bestAtWill.v, v);
        const cand = { v, n, set, t, parts, limited, areaHits: first.targets?.length ?? 1 };
        const prev = byTarget.get(t.id); if (!prev || v > prev.v) byTarget.set(t.id, cand);
        if (!best || v > best.v) best = cand;
      }
    }
  }
  // spend a slot or a limited use only when it is clearly worth it (a trained mind saves them; a beast just uses them)
  // a trained mind spends a slot or a limited use only when it is clearly worth it: an area that catches two or more of
  // the heroes, or a single target where it does at least half as much again as anything it can do for free
  const worth = c => c.set.seq.some(o => o.area) ? c.areaHits >= 2 : c.v >= bestAtWill.v * 1.5;
  if (best?.limited && P.tactics >= 2 && bestAtWill.v > 0 && !worth(best)) {
    let alt = null;
    if (!alt) { // recompute the best at-will choice
      for (const n of map.values()) { if (!n.canEnd) continue; for (const set of sets.filter(s => !s.seq.some(o => o.limited && !o.recharge))) for (const t of pool) {
        let v = 0, parts = []; for (const o of set.seq) { const r = valueOf(S, me, P, n.x, n.y, t, o, { flanking }); if (r) { v += r.v; parts.push(r); } }
        if (parts.length && (!alt || v > alt.v)) alt = { v, n, set, t, parts, limited: false, areaHits: 1 }; } }
    }
    if (alt) best = alt;
  }
  if (!best || best.v <= 0) {
    // nothing in reach: dash towards the one it wants
    const want = cfg.only ? (heroes.find(h => h.id === cfg.only) ?? nearest[0]) : P.tactics <= 1 ? nearest[0] : [...heroes].sort((a, b) => (a.hp / a.hpMax) - (b.hp / b.hpMax) || gapNow(me, a) - gapNow(me, b))[0];
    const far = reachable(S, me, sh.speed * 2, { careful: P.tactics >= 2, enemies });
    let pick = null;
    for (const n of far.values()) { if (!n.canEnd) continue; const d = gap(n.x, n.y, me.size, want.cx, want.cy, want.size); if (!pick || d < pick.d || (d === pick.d && n.steps < pick.n.steps)) pick = { n, d }; }
    if (!pick || pick.n.steps === 0) return out({ mode: "hold", why: `${me.name} can't get at anyone this turn, and holds its ground (Dodge).`, act: { kind: "dodge" } });
    return out({ mode: "dash", why: `${me.name} can't reach anyone this turn, so it dashes towards ${want.name}.`, dest: { x: pick.n.x, y: pick.n.y }, path: pathTo(far, pick.n), provokes: pick.n.provokes, act: { kind: "dash", target: want.id } });
  }
  const others = [...byTarget.values()].filter(c => c.t.id !== best.t.id).sort((a, b) => b.v - a.v).slice(0, 3).map(c => ({ target: c.t.id, name: c.t.name, v: Math.round(c.v * 10) / 10 }));
  const e = best.parts[0]?.e ?? { adv: [], dis: [], mode: 0 };
  const how = best.set.kind === "multi" ? `Multiattack (${best.set.seq.map(o => o.name).join(", ")})` : best.set.seq[0].name;
  const moved = best.n.steps ? `moves ${best.n.steps * 5} ft${best.n.provokes.length ? " (leaving someone's reach)" : ""} and ` : "";
  const why = `${me.name} ${moved}${best.set.kind === "heal" ? "heals" : "attacks"} ${best.t.name} with ${how}${e.adv.length ? `, with advantage (${e.adv.join(", ")})` : ""}${e.dis.length ? `, at disadvantage (${e.dis.join(", ")})` : ""}.`;
  return out({ mode: "attack", why, dest: { x: best.n.x, y: best.n.y }, path: pathTo(map, best.n), provokes: best.n.provokes,
    act: { kind: best.set.kind, options: best.set.seq.map(o => o.id), target: best.t.id, targets: best.parts[0]?.targets ?? [best.t.id] }, expect: Math.round(best.v * 10) / 10, edge: e, others });
}
const gapNow = (a, b) => gap(a.cx, a.cy, a.size, b.cx, b.cy, b.size);
/** Re-plan the same turn against a chosen target (the DM's "go for someone else"). */
export const decideAgainst = (S, me, targetId, cfg = {}) => decide(S, me, { ...cfg, only: targetId });
