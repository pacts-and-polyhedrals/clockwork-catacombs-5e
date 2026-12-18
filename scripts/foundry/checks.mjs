/**
 * Checks and saves, dnd5e. The module asks a named character (or anyone) to roll; the roll is made by the system on that
 * player's own client; the result comes back to the leading DM, who resolves what it was for. Every request also offers
 * the DM Success / Failure buttons for rolls made at the table.
 */
import { MID, ALIAS } from "../config.mjs";
import { esc, btn, row } from "./util.mjs";
import { request, registerHandler, isLeader } from "./net.mjs";

export const SKILLS = { acr: "Acrobatics", ani: "Animal Handling", arc: "Arcana", ath: "Athletics", dec: "Deception", his: "History", ins: "Insight",
  itm: "Intimidation", inv: "Investigation", med: "Medicine", nat: "Nature", prc: "Perception", prf: "Performance", per: "Persuasion", rel: "Religion",
  slt: "Sleight of Hand", ste: "Stealth", sur: "Survival" };
export const ABILITIES = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const sysMajor = () => Number(String(game.system?.version ?? "0").split(".")[0]) || 0;

/** Roll a skill, ability check, save or tool check through dnd5e. Returns the total or null. (Also used by the foe AI.) */
export async function rollFor(actor, kind, key, dc, { advantage = false } = {}) {
  let r = null;
  try {
    if (kind === "tool") {
      const tool = actor.system?.tools?.thief ?? actor.system?.tools?.["thief"];
      if (tool && typeof actor.rollToolCheck === "function") r = await actor.rollToolCheck({ tool: "thief", target: dc }, { configure: true }, { create: true });
      else { kind = "check"; key = "dex"; }
    }
    if (!r && sysMajor() >= 4) {
      const cfg = kind === "skill" ? { skill: key, target: dc } : { ability: key, target: dc };
      if (advantage) cfg.advantage = true;
      if (kind === "skill") r = await actor.rollSkill(cfg, { configure: true }, { create: true });
      else if (kind === "save") r = await (actor.rollSavingThrow ? actor.rollSavingThrow(cfg, { configure: true }, { create: true }) : actor.rollAbilitySave(key, { targetValue: dc }));
      else if (kind === "check") r = await (actor.rollAbilityCheck ? actor.rollAbilityCheck(cfg, { configure: true }, { create: true }) : actor.rollAbilityTest(key, { targetValue: dc }));
    } else if (!r) {
      if (kind === "skill") r = await actor.rollSkill(key, { targetValue: dc, advantage });
      else if (kind === "save") r = await actor.rollAbilitySave(key, { targetValue: dc });
      else r = await actor.rollAbilityTest(key, { targetValue: dc });
    }
  } catch (e) { console.error(`${MID} | roll failed`, e); ui.notifications.error("The roll could not be made; see the console."); }
  const roll = Array.isArray(r) ? r[0] : r;
  return roll?.total ?? null;
}
const label = o => (o.kind === "skill" ? SKILLS[o.key] : o.kind === "save" ? `${ABILITIES[o.key]} save` : o.kind === "tool" ? "Thieves' tools" : `${ABILITIES[o.key]} check`);
export const checkText = c => `${label(c.d5)} DC ${c.d5.dc}`;

/** Ask for one roll. check = {label, d5:{kind,key,dc}}. */
export async function askCheck({ title, text = "", actorId = null, check, purpose }) {
  const actor = actorId ? game.actors.get(actorId) : null, o = { ...check.d5, actor: actorId };
  const who = actor ? `<p class="small">${esc(actor.name)} rolls.</p>` : "";
  return ChatMessage.create({ speaker: { alias: ALIAS },
    content: `<div class="loe-card acc-card loe-request"><header>${esc(title)}</header>${text ? `<p>${esc(text)}</p>` : ""}${who}<div class="loe-row"><button type="button" class="loe-btn loe-roll" data-loe-roll="0">${esc(label(o))} · DC ${o.dc}</button></div>`
      + `${row(btn("Rolled at the table: success", "acc.manual", { purpose, ok: true, actorId }), btn("Failure", "acc.manual", { purpose, ok: false, actorId }))}<div class="loe-result"></div></div>`,
    flags: { [MID]: { request: { options: [o], dc: o.dc, purpose, results: [] } } } });
}
export function wireRollButtons(message, root) {
  const req = message.getFlag(MID, "request"); if (!req) return;
  const done = req.results?.length;
  root.querySelectorAll("[data-loe-roll]").forEach(el => {
    if (done) { el.disabled = true; return; }
    el.addEventListener("click", async ev => {
      ev.preventDefault(); el.disabled = true;
      const o = req.options[Number(el.dataset.loeRoll)];
      let actor = o.actor ? game.actors.get(o.actor) : (game.user.character ?? canvas.tokens?.controlled?.[0]?.actor);
      if (actor && !actor.isOwner) actor = null;
      if (!actor) { ui.notifications.warn(o.actor ? `That roll is for ${game.actors.get(o.actor)?.name ?? "another character"}.` : "Select your character's token (or assign a character) to roll."); el.disabled = false; return; }
      const total = await rollFor(actor, o.kind, o.key, req.dc);
      if (total == null) { el.disabled = false; return; }
      await request("acc.rollResult", { messageId: message.id, actorId: actor.id, total });
    });
  });
  const res = root.querySelector(".loe-result");
  if (res && req.results?.length) res.innerHTML = req.results.map(r => `<p><strong>${esc(r.name)}</strong>: ${r.total} — ${r.ok ? "success" : "failure"}</p>`).join("");
}
/** Install the system's check plumbing. onResult({purpose, ok, actorId}) runs on the leader. */
export function hookChecks(onResult) {
  registerHandler("acc.rollResult", async ({ messageId, actorId, total }) => {
    const msg = game.messages.get(messageId), req = msg?.getFlag(MID, "request"); if (!req || req.results?.length) return;
    const ok = total >= req.dc;
    await msg.setFlag(MID, "request", { ...req, results: [{ actor: actorId, name: game.actors.get(actorId)?.name ?? "?", total, ok }] });
    return onResult({ purpose: req.purpose, ok, actorId });
  });
  Hooks.on("renderChatMessageHTML", (message, html) => { const root = html instanceof HTMLElement ? html : html[0]; if (root) wireRollButtons(message, root); });
}
