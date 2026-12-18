export const MID = "clockwork-catacombs-5e";
export const SOCKET = `module.${MID}`;
export const SYS = "dnd5e";
export const IS5 = true;
export const TITLE = "Amazing Mazes AM-002: The Clockwork Catacombs (5e)";
export const SCENE_NAME = "AM-002 · The Clockwork Catacombs";
export const ALIAS = "The Works";
export const HANDOUTS = [["commission", "The Commission"], ["service", "The Service Line"], ["tickets", "The Two Work Tickets"], ["tamsin", "Tamsin's Notes"], ["strips", "The Instruction Strips"], ["docket", "The Docket"], ["report", "The Inspection Report"]];
export const G = 100;
export const PAD = 3;
export const ASSET = p => `modules/${MID}/assets/${p}`;
export function registerSettings() {
  const reg = (k, o) => game.settings.register(MID, k, o);
  reg("course", { scope: "world", config: false, type: Object, default: null });
  reg("installedVersion", { scope: "world", config: false, type: String, default: "" });
  reg("spawnHidden", { scope: "world", config: true, type: Boolean, default: false, name: "Place creatures hidden",
    hint: "Creatures appear hidden when their room is revealed, so you can show them yourself." });
  reg("useTrapForge", { scope: "world", config: true, type: Boolean, default: true, name: "Lay traps with Trap Forge",
    hint: "If the Trap Forge module is active, the floor traps (the old floor, the pulse) are laid as hidden Trap Forge tiles that trigger themselves. Otherwise this module asks for the saves." });
  reg("soloAI", { scope: "world", config: true, type: Boolean, default: false, name: "Solo play: foes act on their own",
    hint: "Hostile creatures plan and take their own turns in combat (the Labyrinth of Madness foe AI); you confirm each hit, save and lot of damage." });
  reg("soloPause", { scope: "world", config: true, type: String, default: "plan", name: "Solo play: when the foe AI waits for you",
    choices: { plan: "Show me each foe's plan first", none: "Only ask for hits, saves and damage" } });
}
export const setting = k => game.settings.get(MID, k);
export const setSetting = (k, v) => game.settings.set(MID, k, v);
