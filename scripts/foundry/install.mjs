/**
 * Installs the adventure into the world: folders, actors with their token art, the book as journals (one entry per
 * room), the player handouts, the catacombs scene and three macros. Safe to run again: documents are updated in place.
 */
import { MID, TITLE, setting, setSetting } from "../config.mjs";
import { ensureScene } from "./board.mjs";

const COLOUR = "#7a1c1c";
const data = async f => (await fetch(`modules/${MID}/data/${f}`)).json();
async function folder(name, type, parent = null) {
  return game.folders.find(f => f.type === type && f.name === name && (f.folder?.id ?? null) === (parent?.id ?? null))
      ?? Folder.create({ name, type, color: COLOUR, folder: parent?.id ?? null, sorting: "m" });
}
async function installActors() {
  const actors = await data("actors.json"), root = await folder("AM-002 The Clockwork Catacombs", "Actor");
  const F = { foe: await folder("The Works' Creatures", "Actor", root), people: await folder("People", "Actor", root) };
  const docs = actors.map(a => ({ ...a, folder: (a.flags?.[MID]?.people ? F.people : F.foe).id }));
  const fresh = docs.filter(d => !game.actors.get(d._id)), old = docs.filter(d => game.actors.get(d._id));
  if (fresh.length) await Actor.createDocuments(fresh, { keepId: true });
  for (const d of old) {
    const a = game.actors.get(d._id), { items, ...rest } = d;
    await a.update(rest);
    const ids = a.items.map(i => i.id); if (ids.length) await a.deleteEmbeddedDocuments("Item", ids);
    if (items?.length) await a.createEmbeddedDocuments("Item", items, { keepId: true });
  }
}
async function installJournals() {
  const journals = await data("journals.json"), root = await folder("AM-002 The Clockwork Catacombs", "JournalEntry");
  const F = { book: await folder("The Adventure", "JournalEntry", root), rooms: await folder("Rooms of the Catacombs", "JournalEntry", root),
              appendix: await folder("Appendices", "JournalEntry", root), handouts: await folder("Player Handouts", "JournalEntry", root) };
  const docs = journals.map(j => { const { folder: f, ...rest } = j; return { ...rest, folder: F[f]?.id ?? root.id, ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE } }; });
  const fresh = docs.filter(d => !game.journal.get(d._id)), old = docs.filter(d => game.journal.get(d._id));
  if (fresh.length) await JournalEntry.createDocuments(fresh, { keepId: true });
  for (const d of old) {
    const j = game.journal.get(d._id), { pages, ...rest } = d;
    await j.update(rest);
    const have = new Set(j.pages.map(p => p.id));
    const make = pages.filter(p => !have.has(p._id)), upd = pages.filter(p => have.has(p._id));
    if (make.length) await j.createEmbeddedDocuments("JournalEntryPage", make, { keepId: true });
    if (upd.length) await j.updateEmbeddedDocuments("JournalEntryPage", upd);
  }
}
async function installMacros() {
  const root = await folder("AM-002 The Clockwork Catacombs", "Macro");
  const M = [
    { name: "Catacombs Panel", img: `modules/${MID}/assets/markers/turn.webp`, command: `game.modules.get("${MID}").api.panel();` },
    { name: "The Request Dial", img: "icons/sundries/gaming/dice-runed-brown.webp", command: `game.modules.get("${MID}").api.dial();` },
    { name: "Share a Handout", img: "icons/sundries/scrolls/scroll-bound-sealed-tan.webp", command: `game.modules.get("${MID}").api.handouts();` },
  ];
  for (const m of M) {
    const have = game.macros.find(x => x.name === m.name && x.getFlag(MID, "macro"));
    const d = { ...m, type: "script", folder: root.id, flags: { [MID]: { macro: true } } };
    if (have) await have.update(d); else await Macro.create(d);
  }
}
export async function install() {
  const v = game.modules.get(MID).version;
  try {
    await installActors(); await installJournals(); await ensureScene(); await installMacros();
    await setSetting("installedVersion", v);
    ui.notifications.info(`${TITLE} ${v} is installed. Open the Catacombs Panel macro and press Begin.`);
  } catch (e) { console.error(e); ui.notifications.error(`${TITLE}: install failed (${e.message}). See the console.`); }
}
export async function offerInstall() {
  const v = game.modules.get(MID).version, have = setting("installedVersion");
  if (have === v) return;
  const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: TITLE },
    content: `<p>${have ? `Update the adventure from ${have} to ${v}?` : "Install the adventure into this world?"}</p><p>This adds the book as journals (one entry per room), the player handouts, the works' creatures and people with token art, the catacombs scene and three macros. Running it again updates them without duplicating anything.</p>` });
  if (ok) await install(); else await setSetting("installedVersion", v);
}
