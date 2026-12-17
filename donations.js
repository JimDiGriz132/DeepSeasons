// Monument (wood) and beast totem donations. Uses globals from app.js.
// Each snapshot is the in-game ranking on one day: all-time totals per player.
(function(){
const MONUMENT = [1000,1500,2000,3000,4000,5000,6000,8000,10000,15000];
// Totem: pedestal (100 blocks, 1 point each), then 200 monsters (stone), then 500 more (gold), 5 points each.
const PEDESTAL = 100, PTS = 5, STONE = 200, GOLD = 500;
const MONSTERS = ["Shredder","Bessie","Don Pedro","Kraken","Bunyip","Nessie","Naga","Boiúna"];
const COLORS = ["#3d6fd6","#e0663a","#2e9e6b","#8e62c9","#d6a21e","#d6457a","#1f9bb5","#7a8a2a"];
const SQL = "alter table cw_clans add column if not exists donations jsonb not null default '{}'::jsonb;";
const LS = "cw_donations";
const esc = s => escapeHtml(String(s));
const $ = id => document.getElementById(id);
let store = {}; try { store = JSON.parse(localStorage.getItem(LS)) || {}; } catch(e) {}
const data = () => store[state.ourClanName] || (store[state.ourClanName] = {});
const keep = () => { try { localStorage.setItem(LS, JSON.stringify(store)); } catch(e) {} };
const label = t => t === "monument" ? "Monument (wood)" : t + " totem";
const snaps = type => Object.values(data()).filter(s => s.type === type).sort((a,b) => a.date.localeCompare(b.date));
const types = () => [...new Set(Object.values(data()).map(s => s.type))].sort();

async function load(){
  if(!sb) return;
  const { data: rows, error } = await sb.from("cw_clans").select("name,donations");
  if(error) return;
  rows.forEach(r => { if(r.donations && Object.keys(r.donations).length) store[r.name] = r.donations; });
  keep(); renderCalendar(); renderAnalytics();
}
async function persist(msg){
  keep(); renderCalendar(); renderAnalytics();
  try { await remoteSaveClanCol(state.ourClanName, "donations", data(), "donations"); msg.textContent = "Saved."; }
  catch(e){ msg.textContent = e.message + (/donations/.test(e.message) ? " SQL: " + SQL : ""); }
}

// ---- upload modal
const modal = document.createElement("div");
modal.className = "modal-backdrop hidden"; modal.style.zIndex = 1000;
modal.innerHTML = `<div class="modal don-modal"><div class="don-row"><h2 id="donTitle"></h2><button id="donClose" class="close-btn" type="button">✕</button></div>
  <label>Ranking <select id="donType"><option value="monument">Monument (wood)</option><option value="beast">Beast totem</option></select></label>
  <select id="donBeast">${MONSTERS.map(n => `<option>${n}</option>`).join("")}</select>
  <label id="donPedWrap"><input id="donPed" type="checkbox"> Pedestal finished (monsters now, ${PTS} points each)</label>
  <label>Screenshots (add all of them if the list scrolls) <input id="donFiles" type="file" accept="image/*" multiple></label>
  <div id="donDrop" class="drop-zone">⬇️ Drag & drop image(s) from Discord here</div>
  <div class="don-row"><input id="donUrl" class="don-name" placeholder="Paste image link(s), comma separated"><button id="donFetch" type="button">Read links</button></div>
  <p id="donMsg" class="hint"></p><div id="donRows"></div>
  <div class="don-row"><button id="donAdd" type="button">+ Player</button><button id="donDelete" type="button">Delete</button><button id="donSave" class="primary" type="button">Save donations</button></div></div>`;
document.body.appendChild(modal);
const type = () => $("donType").value === "monument" ? "monument" : $("donBeast").value;
function addRow(name = "", amount = ""){
  const d = document.createElement("div"); d.className = "don-row";
  d.innerHTML = `<input class="don-name" placeholder="Player"><input class="don-amt" type="number" min="0" placeholder="Amount"><button type="button">✕</button>`;
  d.children[0].value = name; d.children[1].value = amount;
  d.children[2].onclick = () => d.remove();
  $("donRows").appendChild(d);
}
function fill(){
  $("donBeast").classList.toggle("hidden", $("donType").value === "monument");
  const s = data()[editorKey + "|" + type()];
  $("donRows").innerHTML = ""; (s ? s.entries : []).forEach(e => addRow(e.name, e.amount));
  $("donDelete").classList.toggle("hidden", !s);
  const prior = snaps(type()).filter(x => x.date <= editorKey).pop();
  $("donPed").checked = !!(s ? s.pedestal : prior && prior.pedestal);
  $("donPedWrap").classList.toggle("hidden", $("donType").value === "monument");
}
function open(){
  $("donTitle").textContent = "Donations on " + editorKey;
  const first = Object.values(data()).find(s => s.date === editorKey);
  $("donType").value = !first || first.type === "monument" ? "monument" : "beast";
  $("donBeast").value = first && first.type !== "monument" ? first.type : MONSTERS[0];
  $("donMsg").textContent = ""; $("donFiles").value = ""; $("donUrl").value = ""; fill();
  modal.classList.remove("hidden");
}
$("donType").onchange = $("donBeast").onchange = fill;
$("donClose").onclick = () => modal.classList.add("hidden");
$("donAdd").onclick = () => addRow();
async function read(files){
  if(!files.length) return false;
  const msg = $("donMsg"), at = editorKey + "|" + type(); msg.textContent = "Reading…";
  try {
    const out = parseAiJson(await callAiVision(files, `These are screenshots of one "Donor ranking" list from a mobile game, possibly scrolled and overlapping. For every row where both the player name and the donated amount are fully readable, return the name (without flag or level number) and the amount as an integer (a space is a thousands separator). Ignore the currency counters outside the panel. Return only JSON: {"entries":[{"name":"","amount":0}]}`, { expectJson: true, onStatus: t => msg.textContent = t }));
    if(at !== editorKey + "|" + type()) return false; // day or ranking changed while reading
    const best = new Map([...$("donRows").children].map(d => [d.children[0].value.trim(), Number(d.children[1].value) || 0]).filter(r => r[0]));
    (out.entries || []).forEach(e => {
      const n = canonicalPlayerName(String(e.name || "").trim()), v = Number(String(e.amount).replace(/\D/g, ""));
      if(n) best.set(n, Math.max(v, best.get(n) || 0));
    });
    $("donRows").innerHTML = ""; [...best].sort((a,b) => b[1] - a[1]).forEach(([n,v]) => addRow(n, v));
    if([...best.values()].reduce((a,b) => a + b, 0) >= PEDESTAL) $("donPed").checked = true;
    msg.textContent = `${best.size} players read. Check them, then save.`;
    return true;
  } catch(e){ msg.textContent = "Could not read: " + e.message; return false; }
}
$("donFiles").onchange = async ev => { await read([...ev.target.files]); ev.target.value = ""; };
setupDropZone("donDrop", "donUrl", read);
$("donFetch").onclick = async () => {
  const urls = parseUrlList($("donUrl").value); if(!urls.length) return;
  $("donFetch").disabled = true; $("donMsg").textContent = "Fetching…";
  try { if(await read(await Promise.all(urls.map(urlToImageBlob)))) $("donUrl").value = ""; }
  catch(e){ $("donMsg").textContent = e.message; }
  $("donFetch").disabled = false;
};
$("donSave").onclick = () => {
  const t = type(), msg = $("donMsg");
  const entries = [...$("donRows").children].map(d => ({ name: d.children[0].value.trim(), amount: Number(d.children[1].value) || 0 })).filter(e => e.name);
  if(!entries.length){ msg.textContent = "Add at least one player."; return; }
  data()[editorKey + "|" + t] = { date: editorKey, type: t, entries, pedestal: t !== "monument" && $("donPed").checked };
  $("donDelete").classList.remove("hidden"); persist(msg);
};
$("donDelete").onclick = () => { delete data()[editorKey + "|" + type()]; fill(); persist($("donMsg")); };

const btn = document.createElement("button");
btn.type = "button"; btn.className = "season-switch"; btn.textContent = "🪵 Add monument / totem donations →"; btn.onclick = open;
$("checkpointSwitchBtn").after(btn);

window.donMark = (cell, key) => {
  const found = Object.values(data()).filter(s => s.date === key);
  if(!found.length) return;
  const m = document.createElement("span"); m.className = "don-mark";
  m.textContent = (found.some(s => s.type === "monument") ? "🪵" : "") + (found.some(s => s.type !== "monument") ? "🗿" : "");
  m.title = "Donations saved: " + found.map(s => label(s.type)).join(", ");
  cell.appendChild(m);
};

// ---- analytics
let shown = "monument";
const box = document.createElement("div"); box.className = "don-analytics";
$("tab-analytics").appendChild(box);
window.donAnalytics = () => {
  const list = types();
  if(!list.length){ box.innerHTML = ""; return; }
  if(!list.includes(shown)) shown = list[0];
  const s = snaps(shown), last = s[s.length - 1];
  const rank = [...last.entries].sort((a,b) => b.amount - a.amount);
  const total = rank.reduce((n,e) => n + e.amount, 0);
  let status;
  if(shown === "monument"){
    let level = 0, need = 0;
    for(const step of MONUMENT){ if(total < need + step){ need += step; break; } need += step; level++; }
    status = `${total} wood, level ${level}${total < need ? `, ${need - total} to the next one` : ""}`;
  } else if(!last.pedestal){
    status = `Pedestal: ${Math.min(total, PEDESTAL)}/${PEDESTAL} stone blocks`;
  } else {
    const m = Math.max(0, Math.floor((total - PEDESTAL) / PTS));
    status = m < STONE ? `Stone totem: ${m}/${STONE} monsters`
      : m < STONE + GOLD ? `Stone totem done. Gold totem: ${m - STONE}/${GOLD} monsters` : "Gold totem done";
  }
  const max = Math.max(1, ...s.flatMap(x => x.entries.map(e => e.amount)));
  const t0 = Date.parse(s[0].date), span = Date.parse(last.date) - t0;
  const X = d => span ? 50 + 540 * (Date.parse(d) - t0) / span : 320, Y = v => 200 - 180 * v / max;
  const lines = rank.map((p,i) => {
    const pts = s.map(x => [x.date, x.entries.find(e => e.name === p.name)]).filter(a => a[1]).map(([d,e]) => [X(d), Y(e.amount)]);
    const c = COLORS[i % COLORS.length];
    return `<g data-i="${i}"><polyline fill="none" stroke="${c}" stroke-width="2" points="${pts.join(" ")}"/>${pts.map(q => `<circle cx="${q[0]}" cy="${q[1]}" r="3" fill="${c}"/>`).join("")}<title>${esc(p.name)}</title></g>`;
  }).join("");
  box.innerHTML = `<h3>Donations</h3><select>${list.map(t => `<option value="${esc(t)}" ${t === shown ? "selected" : ""}>${esc(label(t))}</option>`).join("")}</select>
    <p>${status} (as of ${last.date}). The graph shows ${shown === "monument" ? "wood" : "points"}.</p>
    <svg viewBox="0 0 600 220"><g fill="currentColor" font-size="11"><text x="4" y="24">${max}</text><text x="4" y="204">0</text><text x="50" y="218">${s[0].date}</text><text x="590" y="218" text-anchor="end">${last.date}</text></g>${lines}</svg>
    <div class="don-legend">${rank.map((p,i) => `<button type="button" data-i="${i}"><b style="color:${COLORS[i % COLORS.length]}">●</b> ${esc(p.name)} ${p.amount}</button>`).join("")}</div>`;
  box.querySelector("select").onchange = e => { shown = e.target.value; window.donAnalytics(); };
  box.querySelectorAll("button").forEach(b => b.onclick = () => {
    const off = b.classList.toggle("off");
    box.querySelector(`g[data-i="${b.dataset.i}"]`).style.display = off ? "none" : "";
  });
};

// ---- month recap: only what was donated during that month. The ranking is all-time, so it needs a
// starting snapshot: last one from the previous month, or else the first one inside this month.
RECAP_ITEMS.push({ k: "donwood", label: "Top wood donor" }, { k: "donbeast", label: "Top monster hunters" });
window.donRecapAwards = (out, month) => types().forEach(t => {
  const s = snaps(t), inMonth = s.filter(x => x.date.startsWith(month)), now = inMonth[inMonth.length - 1];
  if(!now) return;
  const [y, m] = month.split("-").map(Number);
  const before = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const base = s.filter(x => x.date.startsWith(before)).pop() || (inMonth.length > 1 ? inMonth[0] : null);
  if(!base) return;
  const gains = now.entries.filter(e => !hasLeft(e.name)).map(e => {
    const old = base.entries.find(p => p.name === e.name);
    return { name: e.name, v: Math.max(0, e.amount - (old ? old.amount : 0)) };
  });
  const top = Math.max(0, ...gains.map(g => g.v));
  if(!top) return;
  const wood = t === "monument";
  out.awards.push({ k: wood ? "donwood" : "donbeast", icon: wood ? "🪵" : "🗿",
    title: wood ? "TOP WOOD DONOR" : `TOP ${t.toUpperCase()} ${now.pedestal ? "HUNTER" : "BUILDER"}`,
    who: recapNameList(gains.filter(g => g.v === top).map(g => g.name), 16),
    desc: `${top} ${wood ? "wood" : !now.pedestal ? "stone blocks" : "points"}${base.pedestal ? ` (${Math.floor(top / PTS)} monsters)` : ""} ${base.date.startsWith(month) ? `since ${Number(base.date.slice(8))}.${m}.` : "this month"}` });
});
load();
})();