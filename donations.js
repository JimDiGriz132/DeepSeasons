// Monument (wood) and beast totem donations. Uses globals from app.js.
// Each snapshot is the in-game ranking on one day: all-time totals per player.
(function(){
const MONUMENT = [1000,1500,2000,3000,4000,5000,6000,8000,10000,15000];
// Totem: pedestal (100 blocks, 1 point each), then 200 monsters (stone), then 500 more (gold), 5 points each.
const PEDESTAL = 100, PTS = 5, STONE = 200, GOLD = 500;
const MONSTERS = ["Shredder","Bessie","Don Pedro","Kraken","Bunyip","Nessie","Naga","Boiúna"];
const SQL = "alter table cw_clans add column if not exists donations jsonb not null default '{}'::jsonb;";
const LS = "cw_donations";
const esc = s => escapeHtml(String(s));
const $ = id => document.getElementById(id);
let store = {}; try { store = JSON.parse(localStorage.getItem(LS)) || {}; } catch(e) {}
const data = () => store[state.ourClanName] || (store[state.ourClanName] = {});
const keep = () => { try { localStorage.setItem(LS, JSON.stringify(store)); } catch(e) {} };
const label = t => t === "monument" ? "Monument (wood)" : t + " totem";
const snaps = type => Object.values(data()).filter(s => s.type === type).map(s => ({ ...s, entries: s.entries.filter(e => e.amount > 0) })).sort((a,b) => a.date.localeCompare(b.date));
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
    const best = new Map([...$("donRows").children].map(d => [d.children[0].value.trim(), Number(d.children[1].value) || 0]).filter(r => r[0] && r[1] > 0));
    (out.entries || []).forEach(e => {
      const n = canonicalPlayerName(String(e.name || "").trim()), v = Number(String(e.amount).replace(/\D/g, ""));
      if(n && v > 0) best.set(n, Math.max(v, best.get(n) || 0));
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
  const entries = [...$("donRows").children].map(d => ({ name: d.children[0].value.trim(), amount: Number(d.children[1].value) || 0 })).filter(e => e.name && e.amount > 0);
  if(!entries.length){ msg.textContent = "Add at least one player with a donation above 0."; return; }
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

// ---- analytics: clan total on top, then one bar per player
let shown = "monument", shownDate = "";
const box = document.createElement("div"); box.className = "don-analytics";
$("tab-analytics").appendChild(box);
const num = n => n.toLocaleString("en-US");
const day = d => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const sum = list => list.reduce((n,e) => n + e.amount, 0);
window.donAnalytics = () => {
  const list = types();
  if(!list.length){ box.innerHTML = ""; return; }
  if(!list.includes(shown)) shown = list[0];
  const s = snaps(shown);
  let i = s.findIndex(x => x.date === shownDate);
  if(i < 0) i = s.length - 1;
  const cur = s[i], prev = s[i - 1];
  const rank = [...cur.entries].sort((a,b) => b.amount - a.amount);
  const total = sum(rank), max = rank.length ? rank[0].amount : 1;
  const wood = shown === "monument", unit = wood ? "wood" : cur.pedestal ? "points" : "stone blocks";
  let status, done = 0, goal = 1, lvl = 0;
  if(wood){
    let level = 0, need = 0;
    for(const step of MONUMENT){ if(total < need + step){ done = total - need; goal = step; break; } need += step; level++; }
    if(level === MONUMENT.length){ done = goal = 1; status = `Level ${level}, monument finished`; }
    else status = `${num(goal - done)} wood missing for level ${level + 1}`;
    lvl = level;
  } else if(!cur.pedestal){
    done = Math.min(total, PEDESTAL); goal = PEDESTAL; status = `Pedestal: ${done}/${goal} stone blocks`;
  } else {
    const m = Math.max(0, Math.floor((total - PEDESTAL) / PTS));
    goal = m < STONE ? STONE : GOLD; done = m < STONE ? m : Math.min(GOLD, m - STONE);
    status = `${m < STONE ? "Stone" : "Gold"} totem: ${done}/${goal} monsters`;
  }
  const gain = e => { const old = prev && prev.entries.find(p => p.name === e.name); return e.amount - (old ? old.amount : 0); };
  const plus = v => v > 0 ? "+" + num(v) : v < 0 ? num(v) : "";
  const rows = rank.map((p,n) => `<tr><td>${n + 1}</td><td class="don-who">${esc(p.name)}${hasLeft(p.name) ? ' <span class="hint-inline">(left)</span>' : ""}</td>
    <td class="don-bar"><span style="width:${100 * p.amount / max}%"></span></td><td>${num(p.amount)}</td>
    <td>${(100 * p.amount / total).toFixed(1)}%</td>${prev ? `<td class="don-gain">${plus(gain(p))}</td>` : ""}</tr>`).join("");
  // monument: one segment per level, ✓ when finished, hover shows what is missing
  let need = 0;
  const bar = wood ? `<div class="don-levels">${MONUMENT.map((step,n) => {
    const from = need; need += step;
    const full = total >= need, fill = Math.max(0, Math.min(1, (total - from) / step));
    const tip = full ? `Level ${n + 1} finished (${num(step)} wood)` : `Level ${n + 1}: ${num(Math.max(0, total - from))} / ${num(step)}. Missing ${num(step - Math.max(0, total - from))} wood${n > lvl ? `, ${num(need - total)} counting the levels before it` : ""}`;
    return `<div class="${full ? "done" : ""}" title="${tip}"><i><span style="width:${100 * fill}%"></span></i>${full ? "✓ " : ""}${n + 1}</div>`;
  }).join("")}</div>` : `<div class="don-progress"><span style="width:${100 * done / goal}%"></span></div>`;
  const head = !wood ? `<b>${num(total)}</b> ${unit}`
    : lvl === MONUMENT.length ? `<b>${num(total)}</b> wood, monument finished`
    : `<b>${num(done)}</b> / ${num(goal)} wood, level ${lvl + 1}`;
  box.innerHTML = `<h3>Donations</h3>
    <div class="don-filters"><select id="donShow" aria-label="Ranking">${list.map(t => `<option value="${esc(t)}" ${t === shown ? "selected" : ""}>${esc(label(t))}</option>`).join("")}</select>
    <select id="donWhen" aria-label="Snapshot date">${s.map(x => `<option value="${x.date}" ${x === cur ? "selected" : ""}>${day(x.date)}</option>`).reverse().join("")}</select></div>
    <div class="don-total">${head}</div>
    ${bar}<p>${status}</p>
    <p class="hint-inline">${num(total)} ${unit} in total from ${rank.length} players${prev ? `, ${plus(total - sum(prev.entries)) || "no change"} since ${day(prev.date)}` : ""}</p>
    <div class="don-scroll"><table class="don-table"><thead><tr><th>#</th><th class="don-who">Player</th><th></th><th>Total</th><th>Share</th>${prev ? "<th>New</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>`;
  $("donShow").onchange = e => { shown = e.target.value; shownDate = ""; window.donAnalytics(); };
  $("donWhen").onchange = e => { shownDate = e.target.value; window.donAnalytics(); };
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