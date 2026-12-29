// Player card: hover (or tap) a name in Incomplete sets / Effectiveness.
// Membership history comes from the fights saved in every clan. Uses globals from app.js.
(function(){
const COLORS = ["#3d6fd6","#e0663a","#2e9e6b","#8e62c9","#d6a21e"];
const CELLS = "#incompleteModal td.left, #effModal td.left";
const day = d => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const card = document.createElement("div"); card.className = "pcard"; card.hidden = true;
document.body.appendChild(card);
let cell = null;

function history(name){
  const key = playerKey(name), clans = Object.keys(clanStore.clans).sort(), fights = [];
  clans.forEach(clan => Object.entries(clanStore.clans[clan].fights || {}).forEach(([date, f]) => {
    if(Object.keys((f && f.playerRanks) || {}).some(p => playerKey(p) === key)) fights.push({ clan, date: date.slice(0, 10) });
  }));
  fights.sort((a,b) => a.date.localeCompare(b.date));
  // a new period starts on a clan change or after a long break
  const periods = [];
  fights.forEach(f => {
    const p = periods[periods.length - 1];
    if(p && p.clan === f.clan && keyToDays(f.date) - keyToDays(p.to) < AWAY_GAP_DAYS){ p.to = f.date; p.n++; }
    else periods.push({ clan: f.clan, from: f.date, to: f.date, n: 1 });
  });
  return { clans, periods };
}

function show(td){
  const name = td.firstChild.textContent.trim();
  const { clans, periods } = history(name);
  if(!periods.length) return;
  const last = periods[periods.length - 1];
  const left = (clanStore.clans[last.clan].leftPlayers || []).some(p => playerKey(p) === playerKey(name));
  const color = c => COLORS[clans.indexOf(c) % COLORS.length];
  const start = keyToDays(periods[0].from), end = Math.max(...periods.map(p => keyToDays(p.to)));
  const span = end - start + 1;
  card.innerHTML = `<h4>${escapeHtml(name)}</h4>
    <p>${left ? `Left <b>${escapeHtml(last.clan)}</b>. Last fight ${day(last.to)}.` : `In <b>${escapeHtml(last.clan)}</b> since ${day(last.from)}.`}<br>First recorded fight: ${day(periods[0].from)}.</p>
    <div class="pcard-band">${periods.map(p => `<span style="left:${100 * (keyToDays(p.from) - start) / span}%;width:${100 * (keyToDays(p.to) - keyToDays(p.from) + 1) / span}%;background:${color(p.clan)}"></span>`).join("")}</div>
    <div class="pcard-ends"><span>${day(periods[0].from)}</span><span>${day(last.to)}</span></div>
    <ul>${[...periods].reverse().map(p => `<li style="border-color:${color(p.clan)}"><b>${escapeHtml(p.clan)}</b><br>${day(p.from)} to ${day(p.to)}, ${p.n} ${p.n === 1 ? "fight" : "fights"}</li>`).join("")}</ul>`;
  card.hidden = false;
  const r = td.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight;
  const textEnd = r.left + Math.min(r.width, 170);
  card.style.left = Math.max(8, Math.min(textEnd, innerWidth - w - 8)) + "px";
  card.style.top = Math.max(8, Math.min(r.top, innerHeight - h - 8)) + "px";
}
const hide = () => { card.hidden = true; cell = null; };
function point(e){
  const td = e.target.closest && e.target.closest(CELLS);
  if(td === cell) return;
  hide();
  if(td){ cell = td; show(td); }
}
document.addEventListener("mouseover", point);
document.addEventListener("click", point);
document.addEventListener("scroll", hide, true);
})();
