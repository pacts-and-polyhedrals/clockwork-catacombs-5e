/** The GM's Catacombs Panel: the works at a glance and every control in one window. Shared click handling for cards. */
import { MID, IS5, TITLE, HANDOUTS } from "../config.mjs";
import * as K from "../core/course.mjs";
import { loadState } from "./board.mjs";
import { request } from "./net.mjs";
import { esc, btn, row, rooms, partyActors } from "./util.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const ARROW = ["↑", "→", "↓", "←"];
const tick = v => (v ? "✔" : "·");

export class CoursePanel extends ApplicationV2 {
  static DEFAULT_OPTIONS = { id: "acc-panel", classes: ["loe-panel", "acc-panel"], tag: "div",
    window: { title: TITLE, icon: "fa-solid fa-gears", resizable: true }, position: { width: 540, height: "auto" } };
  static #inst = null;
  static open() { (this.#inst ??= new this()).render({ force: true }); }
  static refresh() { if (this.#inst?.rendered) this.#inst.render(); }

  async _renderHTML() {
    const st = loadState(), R = await rooms();
    let h = "";
    if (!st) {
      h += `<p>The catacombs have not begun. Beginning lays Reception Gears with the party at the lift, and Brasswick and Tick by the desk.</p>${row(btn("Begin", "acc.begin", {}, "primary"))}`;
    } else {
      const sh = K.shape(st);
      h += `<section class="loe-status"><div><span>Requests</span><strong>${st.regulator ? "HELD" : "LIVE"}</strong></div>
        <div><span>Meaningful turns</span><strong>${st.turn}</strong></div><div><span>Rooms moved</span><strong>${st.moves}</strong></div>
        <div><span>Sentinels</span><strong>${esc(st.phase)}</strong></div><div><span>The works</span><strong>${esc(st.outcome ?? "running")}</strong></div></section>`;
      h += `<div class="acc-mini" style="grid-template-columns:repeat(${K.COLS},1fr)">`;
      for (let r = 0; r < K.ROWS; r++) for (let c = 0; c < K.COLS; c++) {
        const k = K.key(r, c), code = K.codeIn(st, k), seen = K.isRevealed(st, k), mover = code === K.ROTARY_CODE || code === K.SHUTTLE_CODE;
        const socket = k === K.SHUTTLE.dock || k === K.SHUTTLE.park;
        if (!code) { h += `<div class="${socket ? "socket" : "rock"}" title="${esc(K.label(k))}${socket ? " · empty socket" : ""}">${socket ? "◌" : ""}</div>`; continue; }
        h += `<div class="${seen ? "seen" : "dark"} ${mover ? "turning" : ""}" title="${esc(`${K.label(k)} · ${code} ${R[code]?.name ?? ""}`)}">${esc(code)}${code === K.ROTARY_CODE ? `<i>${ARROW[K.rotOf(st, k)]}</i>` : ""}</div>`;
      }
      h += `</div><p class="small">Gold: revealed. ◌: the Shuttle's empty socket. The arrow on R08 shows its turn (↑ home: doors north and west). `
        + `${sh.lane ? "<b>The diagnostic lane R07–R08–R09–R10 is open.</b>" : "The diagnostic lane opens with the Rotary turned once ↻ and the Shuttle docked."}</p>`;
      h += `<h3>The meaningful turn</h3>${row(btn(st.regulator ? "Requests held (Regulator fitted)" : "End the meaningful turn: roll the Request Dial", "acc.dial", {}, "primary"))}`;
      h += `<h3>Move a room by hand</h3>` + row(`<span class="acc-lbl">Rotary (R08)</span>`, btn("↻", "acc.move", { which: "rotary", dir: 1 }), btn("↺", "acc.move", { which: "rotary", dir: -1 }),
        `<span class="acc-lbl">Shuttle (R09)</span>`, btn(st.shuttle === "park" ? "Slide to dock ↑" : "Slide to park ↓", "acc.move", { which: "shuttle" }));
      h += `<h3>Sentinels</h3>` + row(...["WALK", "QUESTION", "REST"].map(p => btn(p, "acc.phase", { phase: p }, st.phase === p ? "primary" : "")));
      const kv = (label, done, flag) => btn(`${tick(done)} ${label}`, "acc.flag", { flag });
      h += `<h3>Keystones and repairs</h3>` + row(kv("K01 Regulator fitted", st.regulator, "regulator"), kv("K02 Override Handle", st.keys.K02, "key:K02"), kv("K03 Root strip", st.keys.K03, "key:K03"), kv("K04 Credentials", st.keys.K04, "key:K04"))
        + row(kv("Relief repaired", st.relief, "relief"), kv("Engine repaired", st.engine, "engine"), kv("Rubbing", st.keys.rubbing, "key:rubbing"), kv("Schematic", st.keys.schematic, "key:schematic"));
      const left = K.complications(st);
      h += `<h3>The finale</h3><p class="small">Complications left: ${left.length ? left.map(c => esc(c.name)).join(", ") : "none"}. Relays: West ${tick(st.relays.west)} East ${tick(st.relays.east)}.</p>`
        + row(kv("Isolate West Relay", st.relays.west, "relay:west"), kv("Isolate East Relay", st.relays.east, "relay:east"))
        + row(btn("Restore", "acc.flag", { flag: "restore" }, "primary"), btn("Hold and report", "acc.flag", { flag: "hold" }), btn("Uncommanded Request", "acc.fire", { id: "request" }), btn("Pressure Pulse", "acc.fire", { id: "pulse" }), btn("Sentinel Call", "acc.call"));
      h += `<h3>Room cards</h3>${row(...st.revealed.filter(c => c.startsWith("R")).sort().map(c => btn(c, "acc.card", { code: c })))}`;
      h += `<h3>Player handouts</h3>${row(...HANDOUTS.map(([id, n]) => btn(n, "acc.handout", { id })))}`;
      h += `<h3>The debrief</h3>${row(btn("Pay the crew…", "acc.payDialog", {}, "primary"))}`;
      h += row(btn("Reveal the whole works (prep or recovery)", "acc.revealAll"), btn("Begin again", "acc.begin", {}, "danger"));
    }
    const div = document.createElement("div"); div.innerHTML = h; return div;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }
  _onRender() { this.element.querySelectorAll("[data-loe-action]").forEach(el => el.addEventListener("click", clickAction)); }
}

async function chooseHero(title) {
  const party = partyActors(); if (!party.length) return ui.notifications.warn("No player characters in this world.");
  return DialogV2.prompt({ window: { title }, content: `<p>Who rolls?</p><select name="a" style="width:100%">${party.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>`,
    ok: { label: "Ask them", callback: (e, b) => b.form.elements.a.value } });
}
async function chooseCaught(title) {
  const party = partyActors(); if (!party.length) { ui.notifications.warn("No player characters in this world."); return null; }
  return DialogV2.prompt({ window: { title }, content: `<p>Who is caught?</p>${party.map(a => `<label style="display:block"><input type="checkbox" name="h" value="${a.id}"> ${esc(a.name)}</label>`).join("")}`,
    ok: { label: "Roll for them", callback: (e, b) => [...b.form.querySelectorAll("input[name=h]:checked")].map(i => i.value) } });
}
async function payDialog() {
  const C = IS5 ? "gp" : "crowns", st = loadState(), won = st?.outcome === "restored" || st?.outcome === "shut down";
  const lines = [["base", "Paid on return, whatever the result", 75, true], ["witness", "A witnessed restore or a verified shutdown", 25, won]];
  const res = await DialogV2.prompt({ window: { title: "Pay the crew" }, content: `<p>Tick what the crew earned (each tester gets each amount).</p>`
    + lines.map(([k, n, v, on]) => `<label style="display:block"><input type="checkbox" name="${k}" ${on ? "checked" : ""}> ${n} (${v} ${C})</label>`).join("")
    + `<label style="display:block"><input type="checkbox" name="gift" ${st?.outcome === "restored" ? "checked" : ""}> Brasswick's gift (the works reopened safely)</label>`,
    ok: { label: "Pay", callback: (e, b) => ({ paid: lines.filter(([k]) => b.form.elements[k].checked).map(([, n, v]) => [n, v]), gift: b.form.elements.gift.checked }) } });
  if (!res) return;
  return request("acc.pay", { each: res.paid.reduce((s, [, v]) => s + v, 0), lines: res.paid.map(([n, v]) => `${n}: ${v} ${C}`), gift: res.gift });
}

/** Shared by the panel and the chat cards. */
export async function clickAction(ev) {
  ev.preventDefault();
  const el = ev.currentTarget, action = el.dataset.loeAction;
  let args = {}; try { args = JSON.parse(el.dataset.loeArgs || "{}"); } catch (e) { /* none */ }
  if (!game.user.isGM) return ui.notifications.warn(`Only the ${IS5 ? "DM" : "Storyteller"} can use that.`);
  if (action === "acc.begin" && loadState()) {
    const ok = await DialogV2.confirm({ window: { title: "Begin again?" }, content: "<p>This clears the catacombs and lays Reception again. Your own drawings and the party's tokens stay.</p>" });
    if (!ok) return;
  }
  if (action === "acc.payDialog") return payDialog();
  if (action === "acc.ask" && !args.actorId) { const a = await chooseHero("Ask for a check"); if (!a) return; args.actorId = a; }
  if (action === "acc.fire" && !args.actorIds) { const ids = await chooseCaught("Who is caught?"); if (ids == null) return; args.actorIds = ids; }
  el.disabled = true;
  try { await request(action, args); } catch (e) { ui.notifications.error(e.message); }
  finally { el.disabled = false; CoursePanel.refresh(); }
}
export async function chooseHandout() {
  const id = await DialogV2.prompt({ window: { title: "Share a handout with the players" },
    content: `<select name="h" style="width:100%">${HANDOUTS.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join("")}</select>`,
    ok: { label: "Share to chat", callback: (e, b) => b.form.elements.h.value } });
  if (id) await request("acc.handout", { id });
}
