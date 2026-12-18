/**
 * Amazing Mazes AM-002: The Clockwork Catacombs, for Foundry VTT v14.
 * Asmo, Pacts & Polyhedrals (Ben Vale).
 */
import { MID, SYS, IS5, TITLE, registerSettings } from "./config.mjs";
import { installSocket, isLeader, request } from "./foundry/net.mjs";
import { registerPlay, onResult } from "./foundry/play.mjs";
import { hookChecks } from "./foundry/checks.mjs";
import { CoursePanel, clickAction, chooseHandout } from "./foundry/panel.mjs";
import { offerInstall, install } from "./foundry/install.mjs";
import { slotOfToken } from "./foundry/board.mjs";
import { isHero } from "./foundry/util.mjs";
import { registerAI } from "./ai/run.mjs";

const quiet = p => p.catch(e => console.warn(`${MID} |`, e));

Hooks.once("init", () => {
  registerSettings();
  game.modules.get(MID).api = { panel: () => CoursePanel.open(), dial: () => request("acc.dial"), handouts: () => chooseHandout(), install: () => install() };
});

Hooks.once("ready", async () => {
  installSocket();
  registerPlay();
  hookChecks(onResult);
  registerAI();
  if (game.system?.id !== SYS) ui.notifications.warn(`${TITLE} is built for the ${IS5 ? "dnd5e" : "Imagi-Nations"} system.`);
  if (isLeader()) await offerInstall();
});

/* a door the module drew was opened (by anyone): reveal what's beyond, on the leader */
Hooks.on("updateWall", (wall, changes) => {
  if (!isLeader() || changes.ds !== CONST.WALL_DOOR_STATES.OPEN || !wall.getFlag(MID, "reveal")) return;
  quiet(request("acc.door", { sceneId: wall.parent.id, wallId: wall.id }));
});
/* a hero walked: traps */
Hooks.on("updateToken", (doc, changes, options) => {
  if (!isLeader() || options?.[MID]?.carry || !("x" in changes || "y" in changes) || !doc.parent?.getFlag(MID, "course") || !isHero(doc)) return;
  quiet(request("acc.moved", { sceneId: doc.parent.id, tokenId: doc.id }));
});
/* chat card buttons (GM only) */
Hooks.on("renderChatMessageHTML", (message, html) => {
  const root = html instanceof HTMLElement ? html : html[0];
  root?.querySelectorAll("[data-loe-action^='acc.']").forEach(el => {
    if (!game.user.isGM) { el.remove(); return; }
    el.addEventListener("click", clickAction);
  });
});
Hooks.on("updateSetting", s => { if (s.key === `${MID}.course`) CoursePanel.refresh(); });
Hooks.on("getSceneControlButtons", controls => {
  if (!game.user.isGM) return;
  try { const t = controls.tokens ?? controls.token; if (t?.tools) t.tools.accPanel = { name: "accPanel", title: "Catacombs Panel", icon: "fa-solid fa-gears", order: 99, button: true, visible: true, onChange: () => CoursePanel.open() }; }
  catch (e) { /* use the macro */ }
});
