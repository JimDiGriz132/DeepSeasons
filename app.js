/* ===========================================================
   Carp Diem — Clan War Tracker (AI Vision OCR: Gemini / OpenAI / Anthropic / OpenRouter)
   Static, client-side (GitHub Pages friendly).
   All data lives in localStorage. Images are processed via the AI provider you pick in Settings.
=========================================================== */

// ---------------------------------------------------------
// SUPABASE CONFIG — paste your project URL + anon (public) key here.
// (Supabase dashboard → Project Settings → API.) The anon key is meant to
// be public; what protects the data is Row Level Security (see
// supabase_setup.sql): everyone can READ, only the admin user can WRITE.
// AI API keys (Gemini, OpenAI, …) are NEVER sent to Supabase — they stay in this browser.
// Leave the placeholders as they are to run in local-only mode (old behaviour).
// ---------------------------------------------------------
const SUPABASE_URL = "https://qkdijflbuvsztoaxaljt.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_lbqtPmtDI1dBws388aNgcA_5oC7FaxE";

const ADMIN_EMAIL = "admin@deepsessions.local";

const SUPABASE_CONFIGURED = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(SUPABASE_URL) &&
  !SUPABASE_URL.includes("YOUR-PROJECT") && !SUPABASE_ANON_KEY.startsWith("YOUR-");
if(SUPABASE_CONFIGURED && !window.supabase){
  console.warn("supabase-js failed to load (blocked CDN?) — running in local-only mode.");
}
const sb = (SUPABASE_CONFIGURED && window.supabase)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;
// Local-only mode (no Supabase) = everything editable, like before.
let isAdmin = !sb;
document.body.classList.toggle("is-admin", isAdmin);

const STORAGE_KEY = "cd_tracker_v2";
const BACKUP_KEY = "cd_tracker_v2_pre_supabase";
const MONTHS = ["January","February","March","April","May","June",
                    "July","August","September","October","November","December"];
const DAYLABELS = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];

// ---------------------------------------------------------
// Data layer — multiple clans, each with its own players/fights.
// Persisted shape: { activeClan, geminiApiKey, clans: { name: {players, fights} } }
// Older single-clan saves (no "clans" key) are migrated in automatically.
// ---------------------------------------------------------
function loadClanStore(){
  try{
    const raw = localStorage.getItem(STORAGE_KEY);
    if(raw){
      const parsed = JSON.parse(raw);
      if(parsed && parsed.clans && typeof parsed.clans === "object"){
        return parsed;
      }
      if(parsed && parsed.fights){
        // Old single-clan format — migrate into the new multi-clan store,
        // keeping all existing data under the clan name that was active.
        const clanName = (parsed.ourClanName || "Carp Diem").trim() || "Carp Diem";
        return {
          activeClan: clanName,
          geminiApiKey: parsed.geminiApiKey || "",
          clans: { [clanName]: { players: parsed.players || [], fights: parsed.fights || {} } }
        };
      }
    }
  }catch(e){ console.warn("Could not parse stored data", e); }
  return { activeClan: "Carp Diem", geminiApiKey: "", clans: { "Carp Diem": { players: [], fights: {} } } };
}

let clanStore = loadClanStore();
if(!clanStore.clans[clanStore.activeClan]){
  clanStore.activeClan = Object.keys(clanStore.clans)[0] || "Carp Diem";
  if(!clanStore.clans[clanStore.activeClan]) clanStore.clans[clanStore.activeClan] = { players: [], fights: {} };
}

// `state` mirrors the ACTIVE clan's data, in the same shape the rest of the
// app already expects (state.players / state.fights). Switching clans swaps
// these references out; saveData() writes the active clan back into the store.
let state = {
  ourClanName: clanStore.activeClan,
  // AI settings (local only): keys per provider, chosen provider, model overrides
  aiProvider: clanStore.aiProvider || "gemini",
  aiKeys: Object.assign({}, clanStore.aiKeys || {}, (clanStore.aiKeys && clanStore.aiKeys.gemini) ? {} : { gemini: clanStore.geminiApiKey || "" }),
  aiModels: Object.assign({}, clanStore.aiModels || {}),
  aiFallback: clanStore.aiFallback !== false,
  players: clanStore.clans[clanStore.activeClan].players,
  fights: clanStore.clans[clanStore.activeClan].fights
};

// Months marked as "rest month" for the ACTIVE clan, as ["2026-10", ...].
// Stored on the clan object itself, so switching clans / reloading from the
// database needs no extra wiring.
Object.defineProperty(state, "restMonths", {
  get(){
    const c = clanStore.clans[state.ourClanName];
    if(!c) return [];
    if(!Array.isArray(c.restMonths)) c.restMonths = [];
    return c.restMonths;
  },
  set(v){ if(clanStore.clans[state.ourClanName]) clanStore.clans[state.ourClanName].restMonths = v; }
});

// Players who LEFT the clan (names). They stay in the known-players list so their
// old results keep showing in the months they played, but they no longer get an
// empty row in months where they have no data. In-clan-but-idle players are
// simply NOT on this list, so they keep their row.
Object.defineProperty(state, "leftPlayers", {
  get(){
    const c = clanStore.clans[state.ourClanName];
    if(!c) return [];
    if(!Array.isArray(c.leftPlayers)) c.leftPlayers = [];
    return c.leftPlayers;
  },
  set(v){ if(clanStore.clans[state.ourClanName]) clanStore.clans[state.ourClanName].leftPlayers = v; }
});
// Logo of the ACTIVE clan: a small square JPEG data URL (or "").
Object.defineProperty(state, "clanLogo", {
  get(){
    const c = clanStore.clans[state.ourClanName];
    return c && typeof c.logo === "string" ? c.logo : "";
  },
  set(v){ if(clanStore.clans[state.ourClanName]) clanStore.clans[state.ourClanName].logo = v || ""; }
});
// Season-end results for the ACTIVE clan: { "2026-10-29": { place, league, trophies, img } }.
// Not fights - they never enter the analytics, they only decorate a calendar cell.
Object.defineProperty(state, "seasonEnds", {
  get(){
    const c = clanStore.clans[state.ourClanName];
    if(!c) return {};
    if(!c.seasonEnds || typeof c.seasonEnds !== "object" || Array.isArray(c.seasonEnds)) c.seasonEnds = {};
    return c.seasonEnds;
  },
  set(v){ if(clanStore.clans[state.ourClanName]) clanStore.clans[state.ourClanName].seasonEnds = v; }
});
// Players who got a new level, per month, for the ACTIVE clan: { "2026-11": ["Name", ...] }.
// Only used for the "Level Up" shout-out on the month recap picture.
Object.defineProperty(state, "levelUps", {
  get(){
    const c = clanStore.clans[state.ourClanName];
    if(!c) return {};
    if(!c.levelUps || typeof c.levelUps !== "object" || Array.isArray(c.levelUps)) c.levelUps = {};
    return c.levelUps;
  },
  set(v){ if(clanStore.clans[state.ourClanName]) clanStore.clans[state.ourClanName].levelUps = v; }
});
function hasLeft(name){
  const n = String(name).toLowerCase();
  return state.leftPlayers.some(x => String(x).toLowerCase() === n);
}

function saveData(){
  clanStore.activeClan = state.ourClanName;
  clanStore.geminiApiKey = state.aiKeys.gemini || ""; // kept for older saves
  clanStore.aiProvider = state.aiProvider;
  clanStore.aiKeys = state.aiKeys;
  clanStore.aiModels = state.aiModels;
  clanStore.aiFallback = state.aiFallback;
  clanStore.clans[state.ourClanName] = { players: state.players, fights: state.fights, restMonths: state.restMonths, leftPlayers: state.leftPlayers, logo: state.clanLogo, seasonEnds: state.seasonEnds, levelUps: state.levelUps };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clanStore));
}


// ---------------------------------------------------------
// SUPABASE layer. Tables: cw_clans(name, players jsonb), cw_fights(clan, date_key, data jsonb).
// localStorage stays as an offline cache of whatever was last loaded.
// ---------------------------------------------------------
function setSyncStatus(msg, isErr){
  const el = document.getElementById("syncStatus");
  if(!el) return;
  el.textContent = msg || "";
  el.classList.toggle("err", !!isErr);
}
function requireAdminRemote(){
  if(!sb) return false;
  if(!isAdmin) throw new Error("Not logged in as admin.");
  return true;
}
const missingClanCols = new Set(); // optional cw_clans columns that don't exist in the DB yet
async function remoteSaveClanCol(clan, col, value, label){
  if(!requireAdminRemote()) return;
  const { error } = await sb.from("cw_clans").update({ [col]: value }).eq("name", clan);
  if(error){
    if(new RegExp(col, "i").test(error.message || "")){
      missingClanCols.add(col);
      throw new Error(`the ${col} column doesn't exist in Supabase yet, so ${label} is saved only in this browser — run the SQL snippet to add it`);
    }
    throw error;
  }
}
function remoteSaveRestMonths(clan, v){ return remoteSaveClanCol(clan, "rest_months", v, "rest months"); }
function remoteSaveLeftPlayers(clan, v){ return remoteSaveClanCol(clan, "left_players", v, "the left-clan list"); }
function remoteSaveSeasonEnds(clan, v){ return remoteSaveClanCol(clan, "season_ends", v, "the season-end results"); }
function remoteSaveLevelUps(clan, v){ return remoteSaveClanCol(clan, "level_ups", v, "the level-up list"); }
function remoteSaveLogo(clan, v){ return remoteSaveClanCol(clan, "logo", v, "the clan logo"); }
async function remoteLoadAll(){
  const optional = ["rest_months", "left_players", "logo", "season_ends", "level_ups"];
  let clansRes;
  for(let attempt = 0; attempt <= optional.length; attempt++){
    const cols = ["name", "players", ...optional.filter(c => !missingClanCols.has(c))].join(",");
    clansRes = await sb.from("cw_clans").select(cols);
    if(!clansRes.error) break;
    // An optional column isn't created yet — drop it and retry; that data stays local for now.
    const bad = optional.find(c => !missingClanCols.has(c) && new RegExp(c, "i").test(clansRes.error.message || ""));
    if(!bad) break;
    missingClanCols.add(bad);
  }
  if(clansRes.error) throw clansRes.error;
  const clans = {};
  (clansRes.data || []).forEach(r => {
    clans[r.name] = {
      players: Array.isArray(r.players) ? r.players : [],
      fights: {},
      restMonths: Array.isArray(r.rest_months) ? r.rest_months : [],
      leftPlayers: Array.isArray(r.left_players) ? r.left_players : [],
      logo: typeof r.logo === "string" ? r.logo : "",
      seasonEnds: (r.season_ends && typeof r.season_ends === "object" && !Array.isArray(r.season_ends)) ? r.season_ends : {},
      levelUps: (r.level_ups && typeof r.level_ups === "object" && !Array.isArray(r.level_ups)) ? r.level_ups : {}
    };
  });
  // PostgREST returns max 1000 rows per request, so page through.
  const PAGE = 1000;
  for(let from = 0; ; from += PAGE){
    const res = await sb.from("cw_fights").select("clan,date_key,data")
      .order("clan").order("date_key").range(from, from + PAGE - 1);
    if(res.error) throw res.error;
    (res.data || []).forEach(r => {
      if(!clans[r.clan]) clans[r.clan] = { players: [], fights: {} };
      clans[r.clan].fights[r.date_key] = r.data;
    });
    if(!res.data || res.data.length < PAGE) break;
  }
  return clans;
}
async function remoteUpsertFights(clan, fightsByKey){
  if(!requireAdminRemote()) return;
  const now = new Date().toISOString();
  const rows = Object.entries(fightsByKey).map(([date_key, data]) => ({ clan, date_key, data, updated_at: now }));
  for(let i = 0; i < rows.length; i += 200){
    const { error } = await sb.from("cw_fights").upsert(rows.slice(i, i + 200), { onConflict: "clan,date_key" });
    if(error) throw error;
  }
}
async function remoteDeleteFight(clan, dateKey){
  if(!requireAdminRemote()) return;
  const { error } = await sb.from("cw_fights").delete().eq("clan", clan).eq("date_key", dateKey);
  if(error) throw error;
}
async function remoteSavePlayers(clan, players){
  if(!requireAdminRemote()) return;
  const { error } = await sb.from("cw_clans").upsert({ name: clan, players }, { onConflict: "name" });
  if(error) throw error;
}
async function remoteAddClan(name){
  if(!requireAdminRemote()) return;
  const { error } = await sb.from("cw_clans").upsert({ name, players: [] }, { onConflict: "name", ignoreDuplicates: true });
  if(error) throw error;
}
async function remoteDeleteClan(name){
  if(!requireAdminRemote()) return;
  const { error } = await sb.from("cw_clans").delete().eq("name", name); // fights cascade
  if(error) throw error;
}
// Pushes one clan completely. prune=true also removes remote fights that no
// longer exist locally (used for "Delete All Data").
async function remoteSyncClan(clan, data, { prune = false } = {}){
  if(!requireAdminRemote()) return;
  await remoteSavePlayers(clan, data.players);
  await remoteUpsertFights(clan, data.fights);
  if(Array.isArray(data.restMonths) && data.restMonths.length){
    try{ await remoteSaveRestMonths(clan, data.restMonths); }catch(e){ console.warn(e); }
  }
  if(data.logo){
    try{ await remoteSaveLogo(clan, data.logo); }catch(e){ console.warn(e); }
  }
  if(data.seasonEnds && Object.keys(data.seasonEnds).length){
    try{ await remoteSaveSeasonEnds(clan, data.seasonEnds); }catch(e){ console.warn(e); }
  }
  if(Array.isArray(data.leftPlayers) && data.leftPlayers.length){
    try{ await remoteSaveLeftPlayers(clan, data.leftPlayers); }catch(e){ console.warn(e); }
  }
  if(data.levelUps && Object.keys(data.levelUps).length){
    try{ await remoteSaveLevelUps(clan, data.levelUps); }catch(e){ console.warn(e); }
  }
  if(prune){
    const { data: remoteKeys, error } = await sb.from("cw_fights").select("date_key").eq("clan", clan);
    if(error) throw error;
    const stale = (remoteKeys || []).map(r => r.date_key).filter(k => !(k in data.fights));
    for(let i = 0; i < stale.length; i += 100){
      const del = await sb.from("cw_fights").delete().eq("clan", clan).in("date_key", stale.slice(i, i + 100));
      if(del.error) throw del.error;
    }
  }
}
// Background write for non-critical edits (players list etc.): shows a
// small status in the top bar instead of blocking the UI.
let syncStatusTimer = null;
async function bgSync(fn){
  if(!sb || !isAdmin) return;
  setSyncStatus("Syncing…");
  try{
    await fn();
    setSyncStatus("Synced ✓");
    clearTimeout(syncStatusTimer);
    syncStatusTimer = setTimeout(()=>{
      const el = document.getElementById("syncStatus");
      if(el && el.textContent === "Synced ✓") setSyncStatus("");
    }, 2500);
  }catch(err){
    console.error(err);
    setSyncStatus("⚠ Sync failed: " + (err.message || err) + " — change is only saved locally.", true);
  }
}

// Loads everything from Supabase into the in-memory store (+ local cache).
async function loadFromRemote(){
  if(!sb) return;
  setSyncStatus("Loading…");
  try{
    const remoteClans = await remoteLoadAll();
    const names = Object.keys(remoteClans);
    if(!names.length){
      const hasLocal = Object.values(clanStore.clans).some(c => c.players.length || Object.keys(c.fights).length);
      setSyncStatus(hasLocal
        ? "Database is empty — showing local data. Admin: Settings → “Push local data to Supabase”."
        : "Database is empty.");
      return;
    }
    // One-time safety copy of the old local-only data before we replace it.
    try{
      if(!localStorage.getItem(BACKUP_KEY)){
        const raw = localStorage.getItem(STORAGE_KEY);
        if(raw) localStorage.setItem(BACKUP_KEY, raw);
      }
    }catch(e){}
    const prevActive = state.ourClanName;
    Object.keys(remoteClans).forEach(n => {
      const old = clanStore.clans[n];
      if(!old) return;
      if(missingClanCols.has("rest_months") && Array.isArray(old.restMonths)) remoteClans[n].restMonths = old.restMonths;
      if(missingClanCols.has("left_players") && Array.isArray(old.leftPlayers)) remoteClans[n].leftPlayers = old.leftPlayers;
      if(missingClanCols.has("logo") && old.logo) remoteClans[n].logo = old.logo;
      if(missingClanCols.has("season_ends") && old.seasonEnds) remoteClans[n].seasonEnds = old.seasonEnds;
      if(missingClanCols.has("level_ups") && old.levelUps) remoteClans[n].levelUps = old.levelUps;
    });
    clanStore.clans = remoteClans;
    const active = remoteClans[prevActive] ? prevActive : names.sort((a,b)=> a.localeCompare(b))[0];
    state.ourClanName = active;
    state.players = remoteClans[active].players;
    state.fights = remoteClans[active].fights;
    normalizePlayerCasing();
    saveData();
    document.getElementById("clanNameLabel").textContent = state.ourClanName;
    renderClanSelect();
    renderCalendar();
    renderTables();
    renderPlayersManageList();
    setSyncStatus("");
  }catch(err){
    console.error(err);
    setSyncStatus("⚠ Couldn't reach the database (" + (err.message || err) + ") — showing cached data.", true);
  }
}

// Admin session handling -----------------------------------
async function refreshAdmin(){
  if(!sb){ isAdmin = true; applyAdminUi(); return; }
  let email = "";
  let ok = false;
  try{
    const { data } = await sb.auth.getSession();
    const session = data && data.session;
    if(session){
      email = session.user.email || "";
      const res = await sb.rpc("cw_is_admin");
      ok = !res.error && res.data === true;
    }
  }catch(err){ console.warn("Admin check failed", err); }
  isAdmin = ok;
  applyAdminUi(email);
}
function applyAdminUi(email){
  document.body.classList.toggle("is-admin", isAdmin);
  const btn = document.getElementById("loginBtn");
  if(btn){
    btn.style.display = sb ? "" : "none";
    btn.textContent = isAdmin ? "Logout" : "🔑 Admin login";
  }
  if(typeof renderPlayersManageList === "function") renderPlayersManageList();
}

// Switches the active clan: persists whatever's currently loaded, then
// swaps state.players/state.fights over to the target clan's own dataset.
function switchClan(name){
  if(!clanStore.clans[name] || name === state.ourClanName) return;
  saveData();
  state.ourClanName = name;
  state.players = clanStore.clans[name].players;
  state.fights = clanStore.clans[name].fights;
  normalizePlayerCasing();
  saveData();
  document.getElementById("clanNameLabel").textContent = state.ourClanName;
  renderClanSelect();
  renderCalendar();
  renderTables();
  renderPlayersManageList();
}

// Creates a brand-new, empty clan dataset (or just switches to it if a
// clan with that name — case-insensitively — already exists).
async function addClan(nameRaw, logo){
  const name = (nameRaw || "").trim();
  if(!name) return;
  const existing = Object.keys(clanStore.clans).find(c => c.toLowerCase() === name.toLowerCase());
  if(existing){
    switchClan(existing);
    return;
  }
  if(sb){
    try{ await remoteAddClan(name); }
    catch(err){ alert("Couldn't create the clan in the database: " + (err.message || err)); return; }
  }
  clanStore.clans[name] = { players: [], fights: {} };
  switchClan(name);
  if(logo){
    state.clanLogo = logo;
    saveData();
    refreshClanLogoUI();
    bgSync(() => remoteSaveLogo(name, logo));
  }
}

// Permanently removes a clan (and all its players/fights) from the store.
// Refuses to delete the last remaining clan — there always has to be one.
async function deleteClan(name){
  if(!clanStore.clans[name]) return;
  const names = Object.keys(clanStore.clans);
  if(names.length <= 1) {
    alert("Can't delete the only remaining clan.");
    return;
  }
  if(sb){
    try{ await remoteDeleteClan(name); }
    catch(err){ alert("Couldn't delete the clan in the database: " + (err.message || err)); return; }
  }
  const wasActive = name === state.ourClanName;
  delete clanStore.clans[name];
  if(wasActive){
    const nextName = Object.keys(clanStore.clans).sort((a,b)=> a.localeCompare(b))[0];
    state.ourClanName = nextName;
    state.players = clanStore.clans[nextName].players;
    state.fights = clanStore.clans[nextName].fights;
    document.getElementById("clanNameLabel").textContent = state.ourClanName;
    normalizePlayerCasing();
  }
  saveData();
  renderClanSelect();
  renderCalendar();
  renderTables();
  renderPlayersManageList();
}

function renderClanSelect(){
  const names = Object.keys(clanStore.clans).sort((a,b)=> a.localeCompare(b));
  // Fills both the Settings dropdown and the quick-switch dropdown in the top bar.
  ["clanSelect","quickClanSelect"].forEach(id=>{
    const sel = document.getElementById(id);
    if(!sel) return;
    sel.innerHTML = "";
    names.forEach(name=>{
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      if(name === state.ourClanName) opt.selected = true;
      sel.appendChild(opt);
    });
  });
  const quick = document.getElementById("quickClanSelect");
  if(quick) quick.style.display = names.length > 1 ? "" : "none";
  refreshClanLogoUI();
}

normalizePlayerCasing();

// One-time (runs safely every load, but only writes if something actually
// changed) cleanup that merges player-name casing variants that can happen
// because the AI OCR isn't 100% consistent between calls (e.g. "MAIIKOL" vs
// "Maiikol"). Without this, older saved fights can end up with a rank stored
// under a differently-cased key than the one shown in the players list,
// which makes the table show "-" for a day that actually has data.
// --- player-name matching ----------------------------------------------------
// The same player can come out of the OCR in slightly different shapes:
//  - different casing                       "MAIIKOL" / "Maiikol"
//  - with / without a decorative symbol     "Ji-Ji ☆" / "Ji-Ji"
//  - cut off by the game with "..."         "Crimson_Ha..." / "Crimson_Hawk"
// playerKey() ignores case, spaces and symbols; a name ending in "..." (or "…")
// is treated as a truncated prefix and is matched to the ONE known player it
// could be (if it's ambiguous, it is left alone).
function playerKey(n){
  const t = String(n || "").normalize("NFKC").toLowerCase();
  return t.replace(/[^\p{L}\p{N}]/gu, "") || t.trim();
}
function truncatedPrefix(n){ // "Crimson_Ha..." -> "Crimson_Ha"; null if the name isn't truncated
  const m = /^(.*?)\s*(?:\.{2,}|…)\s*$/.exec(String(n || "").trim());
  return m ? m[1] : null;
}
function resolvePlayerName(name, pool){
  name = String(name || "").trim();
  if(!name) return name;
  const key = playerKey(name);
  const exact = pool.find(p => playerKey(p) === key);
  if(exact) return exact;
  const pre = truncatedPrefix(name);
  if(pre !== null){
    const pk = playerKey(pre);
    if(pk.length >= 3){
      const cands = pool.filter(p => truncatedPrefix(p) === null && playerKey(p).startsWith(pk));
      if(cands.length === 1) return cands[0];
    }
  }
  return name;
}

// Runs on every load (only writes if something actually changed): merges name
// variants (see above) in the roster and in every saved fight.
function normalizePlayerCasing(){
  const allNames = [];
  const addName = n => { if(n && !allNames.includes(n)) allNames.push(n); };
  state.players.forEach(addName);
  Object.values(state.fights).forEach(f=>{
    Object.keys(f.playerRanks || {}).forEach(addName);
    Object.keys(f.playerScores || {}).forEach(addName);
  });

  // 1st pass: full names (first spelling wins), 2nd pass: truncated ones
  const canonList = [];
  const mapping = {};
  allNames.filter(n => truncatedPrefix(n) === null).forEach(n=>{
    const c = resolvePlayerName(n, canonList);
    if(c === n) canonList.push(n);
    mapping[n] = c;
  });
  allNames.filter(n => truncatedPrefix(n) !== null).forEach(n=>{
    const c = resolvePlayerName(n, canonList);
    if(c === n) canonList.push(n);
    mapping[n] = c;
  });
  const canonOf = n => mapping[n] || n;

  let changed = false;

  const seen = new Set();
  const newPlayers = [];
  state.players.forEach(p=>{
    const c = canonOf(p);
    if(!seen.has(c)){ seen.add(c); newPlayers.push(c); }
  });
  canonList.forEach(p=>{
    if(!seen.has(p)){ seen.add(p); newPlayers.push(p); }
  });
  if(JSON.stringify(newPlayers) !== JSON.stringify(state.players)){
    state.players = newPlayers;
    changed = true;
  }

  Object.values(state.fights).forEach(f=>{
    if(!f.playerRanks) return;
    const rebuilt = {};
    Object.entries(f.playerRanks).forEach(([name, rank])=>{
      const canon = canonOf(name);
      if(!(canon in rebuilt)) rebuilt[canon] = rank;
      if(canon !== name) changed = true;
    });
    f.playerRanks = rebuilt;
    if(f.playerScores){
      const rebuiltScores = {};
      Object.entries(f.playerScores).forEach(([name, sc])=>{
        const canon = canonOf(name);
        if(!(canon in rebuiltScores)) rebuiltScores[canon] = sc;
      });
      f.playerScores = rebuiltScores;
    }
  });

  if(changed) saveData();
}

function dateKey(y,m,d){
  return `${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
}
function formatShortDate(y,m,d){
  return `${d}-${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m]}`;
}
function ensurePlayer(name){
  if(!name) return;
  name = name.trim();
  if(!name) return;
  if(resolvePlayerName(name, state.players) === name && !state.players.includes(name)){
    state.players.push(name);
  }
}
// If a player with the same name (case-insensitive) already exists,
// return that EXACT existing spelling/casing instead of the new one.
// This stops the AI's slightly inconsistent OCR casing between calls
// (e.g. "MAIIKOL" one time, "Maiikol" another) from splitting a single
// player into two different playerRanks keys and showing "-" for days
// that actually have data, just stored under a differently-cased name.
function canonicalPlayerName(name){
  if(!name) return name;
  return resolvePlayerName(name, state.players);
}

// ---------------------------------------------------------
// Tab switching
// ---------------------------------------------------------
document.querySelectorAll(".tab-btn").forEach(btn=>{
  btn.addEventListener("click", ()=>{
    document.querySelectorAll(".tab-btn").forEach(b=>b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p=>p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("tab-"+btn.dataset.tab).classList.add("active");
    if(btn.dataset.tab === "table") renderTables();
    if(btn.dataset.tab === "calendar") renderCalendar();
    if(btn.dataset.tab === "analytics") renderAnalytics();
    if(btn.dataset.tab === "settings") renderPlayersManageList();
  });
});

// ---------------------------------------------------------
// CALENDAR
// ---------------------------------------------------------
const today = new Date();
let calYear = today.getFullYear();
let calMonth = today.getMonth();

document.getElementById("prevMonth").addEventListener("click", ()=>{
  calMonth--; if(calMonth<0){calMonth=11;calYear--;}
  renderCalendar();
});
document.getElementById("nextMonth").addEventListener("click", ()=>{
  calMonth++; if(calMonth>11){calMonth=0;calYear++;}
  renderCalendar();
});

function restMonthKey(y, m){ return `${y}-${String(m + 1).padStart(2, "0")}`; }
function renderRestUi(){
  const calRest = state.restMonths.includes(restMonthKey(calYear, calMonth));
  const chk = document.getElementById("restMonthChk");
  if(chk) chk.checked = calRest;
  const badge = document.getElementById("restBadge");
  if(badge) badge.classList.toggle("hidden", !calRest);
  const grid = document.getElementById("calendarGrid");
  if(grid) grid.classList.toggle("rest-month", calRest);
  const tBadge = document.getElementById("tableRestBadge");
  if(tBadge) tBadge.classList.toggle("hidden", !state.restMonths.includes(restMonthKey(tableYear, tableMonth)));
}
document.getElementById("restMonthChk").addEventListener("change", (e)=>{
  if(!isAdmin){ e.target.checked = !e.target.checked; return; }
  const set = new Set(state.restMonths);
  const key = restMonthKey(calYear, calMonth);
  if(e.target.checked) set.add(key); else set.delete(key);
  state.restMonths = [...set].sort();
  saveData();
  renderRestUi();
  renderAnalyticsIfActive();
  if(sb) bgSync(() => remoteSaveRestMonths(state.ourClanName, state.restMonths));
});

const CAL_LEAGUES = ["warmup", "novice", "bronze", "silver", "gold"];
// warm-up has no ribbon medal: a plain grey dot (coloured in CSS)
const CAL_MEDALS = { warmup: "●", novice: "🏅", bronze: "🥉", silver: "🥈", gold: "🥇" };
const CAL_NAMES = { warmup: "Warm-up", novice: "Novice", bronze: "Bronze", silver: "Silver", gold: "Gold" };
const calNormLeague = v => String(v || "").toLowerCase().replace(/[^a-z]/g, "");
function num0(d){ const n = document.createElement("div"); n.className = "cal-daynum"; n.textContent = d; return n; }
// league explicitly known for a fight: the SAVED league wins (it is what you see/edit in the fight form);
// "Warm-up"/empty is just the form default, so only then fall back to the trophy thresholds
function calKnownLeague(f){
  let l = calNormLeague(f.ourLeague);
  if(l && l !== "warmup" && CAL_LEAGUES.includes(l)) return l;
  // "Warm-up" counts when it was picked by hand (ourLeagueSet); otherwise it is only the form default -> unknown
  if(l === "warmup" && f.ourLeagueSet) return l;
  if(f.ourTrophies !== "" && f.ourTrophies != null){
    l = calNormLeague(determineLeagueByTrophies(f.ourTrophies));
    if(CAL_LEAGUES.includes(l)) return l;
  }
  return "";
}
// league for a calendar day: known league of that fight, otherwise inferred from the same season
// (league of the next season-end result, else the nearest fight with a known league)
let calLeagueSrc = "";   // where the last calLeagueOf() answer came from (shown in the medal tooltip)
function calLeagueOf(f, key){
  const own = calKnownLeague(f);
  if(own){
    const saved = calNormLeague(f.ourLeague);
    calLeagueSrc = (saved && (saved !== "warmup" || f.ourLeagueSet) && CAL_LEAGUES.includes(saved)) ? `saved league "${f.ourLeague}"` : `trophies ${f.ourTrophies}`;
    return own;
  }
  calLeagueSrc = "";
  if(!key) return own;
  const dayMs = k => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 : null; };
  const t = dayMs(key); if(t == null) return "";
  const ends = Object.keys(state.seasonEnds || {}).filter(k => dayMs(k) != null && !(state.seasonEnds[k] || {}).checkpoint).sort();
  const next = ends.find(k => k >= key);
  if(next && dayMs(next) - t <= 40){
    const l = calNormLeague((state.seasonEnds[next] || {}).league);
    if(CAL_LEAGUES.includes(l)){ calLeagueSrc = `INFERRED from season end ${next}`; return l; }
  }
  let best = "", bestK = "", bd = 21;
  Object.entries(state.fights || {}).forEach(([k, g]) => {
    const d = dayMs(k); if(d == null || k === key || !g) return;
    const l = calKnownLeague(g);
    if(l && Math.abs(d - t) < bd){ bd = Math.abs(d - t); best = l; bestK = k; }
  });
  if(best) calLeagueSrc = `INFERRED from fight ${bestK}`;
  return best;
}
function renderCalendar(){
  renderRestUi();
  document.getElementById("calMonthLabel").textContent = `${MONTHS[calMonth]} ${calYear}.`;
  const grid = document.getElementById("calendarGrid");
  grid.innerHTML = "";
  DAYLABELS.forEach(l=>{
    const el = document.createElement("div");
    el.className = "cal-daylabel";
    el.textContent = l;
    grid.appendChild(el);
  });

  const firstDay = new Date(calYear, calMonth, 1);
  let startOffset = firstDay.getDay() - 1;
  if(startOffset < 0) startOffset = 6;
  const daysInMonth = new Date(calYear, calMonth+1, 0).getDate();

  for(let i=0;i<startOffset;i++){
    const el = document.createElement("div");
    el.className = "cal-day empty";
    grid.appendChild(el);
  }

  const recTarget = window.recTargets ? window.recTargets() : () => null;
  for(let d=1; d<=daysInMonth; d++){
    const key = dateKey(calYear, calMonth, d);
    const fight = state.fights[key];
    const cell = document.createElement("div");
    cell.className = "cal-day";
    if(fight){
      const res = computeResult(fight);
      if(res) cell.classList.add(res.toLowerCase());
      const lg = calLeagueOf(fight, key);
      if(lg){
        cell.classList.add("lg-" + lg);
        const m = document.createElement("span");
        m.className = "cal-league-medal m-" + lg + (/^INFERRED/.test(calLeagueSrc) ? " inferred" : "");
        m.textContent = CAL_MEDALS[lg];
        m.title = CAL_NAMES[lg] + " league (" + calLeagueSrc + ")";
        cell.appendChild(m);
      }
    }
    const se = state.seasonEnds[key];
    const isCp = !!(se && se.checkpoint);
    if(se && !isCp && !fight){
      const lg = calNormLeague(se.league);
      cell.classList.add("season-end");
      if(CAL_LEAGUES.includes(lg)) cell.classList.add("lg-" + lg);
      const medal = CAL_MEDALS[lg] || "🏁";
      const b = document.createElement("div");
      b.className = "cal-season";
      b.innerHTML = `<span class="cal-medal m-${lg}">${medal}</span> ${se.place ? "#" + escapeHtml(String(se.place).replace(/^#/, "")) : ""}${se.trophies ? "/" + escapeHtml(String(se.trophies)) : ""}`;
      b.title = `Season end: ${se.league || "?"}${se.place ? ", place #" + String(se.place).replace(/^#/, "") : ""}${se.trophies ? ", " + se.trophies + " trophies" : ""} (click to open)`;
      const lbl = document.createElement("div");
      lbl.className = "cal-season-lbl";
      lbl.textContent = se.league || "Season end";
      cell.appendChild(num0(d)); cell.appendChild(b); cell.appendChild(lbl);
      cell.addEventListener("click", () => openSeasonEnd(calYear, calMonth, d));
      grid.appendChild(cell);
      continue;
    }
    const num = document.createElement("div");
    num.className = "cal-daynum";
    num.textContent = d;
    cell.appendChild(num);
    if(isCp){
      const cp = document.createElement("div");
      const cpl = calNormLeague(se.league);
      cp.className = "cal-checkpoint" + (CAL_LEAGUES.includes(cpl) ? " cp-" + cpl : "");
      const cpRank = se.place ? "#" + String(se.place).replace(/^#/, "") : "checkpoint";
      cp.innerHTML = `📍 ${escapeHtml(cpRank)}`;
      cp.title = `Checkpoint: ${se.league || "?"}${se.place ? ", place #" + String(se.place).replace(/^#/, "") : ""}${se.trophies ? ", " + se.trophies + " trophies" : ""} (click to edit)`;
      cp.addEventListener("click", ev => { ev.stopPropagation(); openSeasonEnd(calYear, calMonth, d, "checkpoint"); });
      cell.appendChild(cp);
    }

    if(fight){
      const res = computeResult(fight);
      if(res){
        const badge = document.createElement("div");
        badge.className = "cal-result-badge";
        badge.textContent = res;
        cell.appendChild(badge);
      }
      if(fight.opponentName){
        const opp = document.createElement("div");
        opp.className = "cal-score";
        opp.textContent = fight.opponentName;
        cell.appendChild(opp);
      }
      const tg = !computeResult(fight) ? recTarget(fight, new Date(calYear, calMonth, d)) : null;
      if(tg){
        const t = document.createElement("div");
        t.className = "cal-target";
        t.textContent = `🎯 ${tg.approx ? "~" : ""}${anFmtN(tg.per)}+`;
        t.title = `Aim for ${anFmtN(tg.per)}+ per player (team ≈ ${anFmtN(tg.team)}, upper range (75th percentile) of opponent scores on this set, ${tg.scn === "No OOS" ? "no OOS fish" : tg.scn + " OOS"}, ${tg.n} fight(s))` + (tg.dropped ? ` — ${tg.dropped} unusually low opponent score(s) ignored` : "") + (tg.approx ? " — no fights in this OOS scenario yet, using all months" : "") + (tg.weighted ? ` — weighted by opponent trophies (closest: ${tg.near})` : " — opponent trophies missing, plain average");
        cell.appendChild(t);
      }
    }
    cell.addEventListener("click", ()=>{
      if(!isAdmin && !state.fights[key]) return; // viewers can only open days that have data
      openEditor(calYear, calMonth, d);
    });
    cell.style.position = "relative";
    window.donMark?.(cell, key);
    grid.appendChild(cell);
  }
}

function computeResult(fight){
  if(fight.ourFinalScore != null && fight.theirFinalScore != null &&
     fight.ourFinalScore !== "" && fight.theirFinalScore !== ""){
    const o = parseScoreVal(fight.ourFinalScore), t = parseScoreVal(fight.theirFinalScore);
    if(o == null || t == null) return null;
    return o > t ? "WIN" : (o < t ? "LOSS" : "DRAW");
  }
  // imported old tables can carry only a WIN/LOSS word (no scores)
  if(fight.result === "WIN" || fight.result === "LOSS" || fight.result === "DRAW") return fight.result;
  return null;
}


// ---------------------------------------------------------
// SEASON END (final standing of the season, NOT a fight)
// ---------------------------------------------------------
// Standing AFTER day D = the pre-fight data (trophies / place / league) of the next fight day (D+1 .. D+3) that has any.
function standingFromNextPrefight(fights, key){
  const [y, m, d] = key.split("-").map(Number);
  for(let off = 1; off <= 3; off++){
    const k = dateKey(y, m - 1, d + off), f = (fights || {})[k];
    if(!f) continue;
    const place = parseScoreVal(f.ourPosition), trophies = parseScoreVal(f.ourTrophies);
    if(place == null && trophies == null) continue;
    const lg = calKnownLeague(f);
    return { place, trophies, league: lg ? CAL_NAMES[lg] : "", from: k };
  }
  return null;
}
// A checkpoint is a family-wide moment: put the same date on every other clan too (standing taken from their next
// pre-fight when they have one; they can still edit it). Clans that already have anything on that day are left alone.
async function checkpointToOtherClans(key){
  const failed = [];
  for(const name of Object.keys(clanStore.clans)){
    if(name === state.ourClanName) continue;
    const c = clanStore.clans[name] || {};
    const cur = (c.seasonEnds && typeof c.seasonEnds === "object" && !Array.isArray(c.seasonEnds)) ? c.seasonEnds : {};
    if(cur[key]) continue;
    const st = standingFromNextPrefight(c.fights || {}, key);
    const entry = { place: st && st.place != null ? String(st.place) : "", league: st && st.league ? st.league : "", trophies: st && st.trophies != null ? String(st.trophies) : "", checkpoint: true };
    const next = Object.assign({}, cur, { [key]: entry });
    try{ if(sb) await remoteSaveSeasonEnds(name, next); }
    catch(err){ failed.push(name); continue; }
    c.seasonEnds = next;
  }
  saveData();
  if(failed.length) alert("Checkpoint saved, but couldn't be added to: " + failed.join(", "));
}
let seasonMode = "end"; // "end" = real season end, "checkpoint" = mid-month standing (season goes on)
let seasonKey = null, seasonBlob = null, seasonPreviewUrl = "", seasonReadId = 0;
// The screenshot is NOT saved anywhere: it is only shown here and read by the AI
// (final place + trophies). Everything can also be typed in by hand.
function seasonSetPreview(blob){
  if(seasonPreviewUrl){ URL.revokeObjectURL(seasonPreviewUrl); seasonPreviewUrl = ""; }
  seasonBlob = blob || null;
  const prev = document.getElementById("seasonImgPreview");
  if(blob){ seasonPreviewUrl = URL.createObjectURL(blob); prev.innerHTML = `<img src="${seasonPreviewUrl}" alt="season end screenshot">`; }
  else prev.innerHTML = '<span class="hint">Drop, paste (Ctrl+V) or upload the end-of-season clan card — the AI reads place &amp; trophies (or type them in)</span>';
}
async function seasonReadWithAi(blob){
  const st = document.getElementById("seasonStatus");
  const my = ++seasonReadId;
  st.textContent = "Reading the screenshot…";
  try{
    const prompt = `This is a screenshot of a clan info card from the mobile game Creatures of the Deep (purple panel on the left with the clan logo, white panel on the right).
At the top of the white panel there are three columns:
 - LEFT: a "#N" rank above a LILAC/PURPLE badge with a trophy-cup icon and a number (the clan's league trophies, always below 1000),
 - MIDDLE: "Win Ratio" with a percentage,
 - RIGHT: another "#M" above a PINK badge with a "P" icon and a big number (points) - IGNORE this column completely.
Return EXCLUSIVELY this JSON (no markdown fences): {"place": <the number after # directly above the lilac trophy badge, digits only>, "trophies": <the number inside the lilac trophy badge, digits only>}. Use null for anything not visible. Never invent numbers.`;
    const out = parseAiJson(await callAiVision(blob, prompt, { expectJson: true, onStatus: t => { if(my === seasonReadId) st.textContent = t; } }));
    if(my !== seasonReadId) return;
    const num = v => { const n = Number(String(v == null ? "" : v).replace(/[^\d]/g, "")); return String(v == null ? "" : v).trim() === "" || isNaN(n) ? null : n; };
    const place = num(out && out.place), tr = num(out && out.trophies);
    if(place != null) document.getElementById("seasonPlace").value = place;
    if(tr != null && tr <= 999){
      document.getElementById("seasonTrophies").value = tr;
      document.getElementById("seasonLeague").value = determineLeagueByTrophies(tr);
    }
    st.textContent = (place != null && tr != null && tr <= 999)
      ? `Read: #${place}, ${tr} trophies → ${determineLeagueByTrophies(tr)} league. Check and press Save.`
      : "⚠️ Couldn't read everything reliably — please fill in the empty fields by hand.";
  }catch(e){
    if(my === seasonReadId) st.textContent = "⚠️ AI read failed (" + (e.message || e) + ") — type the values in by hand.";
  }
}
async function seasonLoadFile(file){
  if(!file || !/^image\//.test(file.type)) return;
  seasonSetPreview(file);
  seasonReadWithAi(file);
}
async function seasonLoadUrl(u){
  u = String(u || "").trim();
  if(!/^https?:\/\//i.test(u)) return;
  const st = document.getElementById("seasonStatus");
  try{ await seasonLoadFile(await (await fetch(u)).blob()); }
  catch(e){ st.textContent = "⚠️ The browser can't open that link (Discord blocks it) - save the image and upload / paste / drag it here instead."; }
}
function openSeasonEnd(y, m, d, mode){
  seasonKey = dateKey(y, m, d);
  const se = state.seasonEnds[seasonKey] || {};
  seasonMode = mode || (se.checkpoint ? "checkpoint" : "end");
  document.getElementById("seasonDateLabel").textContent = seasonMode === "checkpoint"
    ? `📍 Checkpoint — ${d}. ${MONTHS[m]} ${y}.`
    : `🏁 Season end — ${d}. ${MONTHS[m]} ${y}.`;
  document.getElementById("seasonPlace").value = se.place || "";
  document.getElementById("seasonTrophies").value = se.trophies || "";
  document.getElementById("seasonLeague").value = se.league || "Gold";
  document.getElementById("seasonImgUrl").value = "";
  document.getElementById("seasonStatus").textContent = "";
  if(seasonMode === "checkpoint" && !se.place && !se.trophies){
    const st = standingFromNextPrefight(state.fights, seasonKey);
    if(st){
      document.getElementById("seasonPlace").value = st.place != null ? st.place : "";
      document.getElementById("seasonTrophies").value = st.trophies != null ? st.trophies : "";
      if(st.league) document.getElementById("seasonLeague").value = st.league;
      document.getElementById("seasonStatus").textContent = `📍 Prefilled from the pre-fight of ${st.from} — check and Save.`;
    }
  }
  seasonReadId++; seasonSetPreview(null);
  const ro = !isAdmin;
  document.querySelectorAll("#seasonModal input, #seasonModal select, #seasonModal button.act").forEach(el => el.disabled = ro);
  document.getElementById("seasonDeleteBtn").classList.toggle("hidden", !state.seasonEnds[seasonKey]);
  document.getElementById("seasonDeleteAllBtn").classList.toggle("hidden", seasonMode !== "checkpoint" || !Object.keys(clanStore.clans).some(n => { const e = ((n === state.ourClanName ? state.seasonEnds : (clanStore.clans[n] || {}).seasonEnds) || {})[seasonKey]; return e && e.checkpoint; }));
  document.getElementById("seasonModal").classList.remove("hidden");
}
function closeSeasonEnd(){ document.getElementById("seasonModal").classList.add("hidden"); }
document.getElementById("seasonClose").addEventListener("click", closeSeasonEnd);
document.getElementById("seasonFile").addEventListener("change", e => { seasonLoadFile(e.target.files[0]); e.target.value = ""; });
document.getElementById("seasonImgUrl").addEventListener("change", e => seasonLoadUrl(e.target.value));
document.getElementById("seasonImgClear").addEventListener("click", () => { seasonReadId++; seasonSetPreview(null); document.getElementById("seasonStatus").textContent = ""; });
// league follows trophies automatically (still editable afterwards)
document.getElementById("seasonTrophies").addEventListener("input", e => {
  if(e.target.value !== "") document.getElementById("seasonLeague").value = determineLeagueByTrophies(e.target.value);
});
(function(){
  const box = document.getElementById("seasonModal");
  box.addEventListener("dragover", e => { e.preventDefault(); });
  box.addEventListener("drop", e => {
    e.preventDefault();
    if(!isAdmin) return;
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if(f) return seasonLoadFile(f);
    const u = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    if(u) seasonLoadUrl(u.split("\n")[0]);
  });
  document.addEventListener("paste", e => {
    if(box.classList.contains("hidden") || !isAdmin) return;
    const items = [...(e.clipboardData && e.clipboardData.items || [])];
    const it = items.find(i => i.type.startsWith("image/"));
    if(it){ seasonLoadFile(it.getAsFile()); e.preventDefault(); return; }
    const t = e.clipboardData && e.clipboardData.getData("text");
    if(t && /^https?:\/\//i.test(t.trim()) && document.activeElement.tagName !== "INPUT"){ seasonLoadUrl(t); e.preventDefault(); }
  });
})();
async function seasonPersist(next){
  const clan = state.ourClanName;
  if(sb){
    try{ await remoteSaveSeasonEnds(clan, next); }
    catch(err){ alert("Couldn't save to the database: " + (err.message || err)); return false; }
  }
  if(clan !== state.ourClanName) return true;
  state.seasonEnds = next;
  saveData();
  return true;
}
document.getElementById("seasonSaveBtn").addEventListener("click", async () => {
  if(!isAdmin || !seasonKey) return;
  const next = Object.assign({}, state.seasonEnds);
  next[seasonKey] = {
    place: document.getElementById("seasonPlace").value.trim().replace(/^#/, ""),
    league: document.getElementById("seasonLeague").value,
    trophies: document.getElementById("seasonTrophies").value.trim()
  };
  if(seasonMode === "checkpoint") next[seasonKey].checkpoint = true;
  if(!(await seasonPersist(next))) return;
  if(seasonMode === "checkpoint") await checkpointToOtherClans(seasonKey);
  closeSeasonEnd(); renderCalendar();
});
document.getElementById("seasonDeleteBtn").addEventListener("click", async () => {
  if(!isAdmin || !seasonKey || !confirm(seasonMode === "checkpoint" ? "Remove the checkpoint from this day?" : "Remove the season-end mark from this day?")) return;
  const next = Object.assign({}, state.seasonEnds); delete next[seasonKey];
  if(!(await seasonPersist(next))) return;
  closeSeasonEnd(); renderCalendar();
});
document.getElementById("seasonDeleteAllBtn").addEventListener("click", async () => {
  if(!isAdmin || !seasonKey || seasonMode !== "checkpoint") return;
  if(!confirm("Remove this checkpoint from ALL clans? (real season ends on this day are kept)")) return;
  const failed = [];
  for(const name of Object.keys(clanStore.clans)){
    const isOur = name === state.ourClanName;
    const cur = (isOur ? state.seasonEnds : (clanStore.clans[name] || {}).seasonEnds) || {};
    if(!cur[seasonKey] || !cur[seasonKey].checkpoint) continue;
    const next = Object.assign({}, cur); delete next[seasonKey];
    if(isOur){ if(!(await seasonPersist(next))) failed.push(name); continue; }
    try{ if(sb) await remoteSaveSeasonEnds(name, next); clanStore.clans[name].seasonEnds = next; }
    catch(err){ failed.push(name); }
  }
  saveData();
  if(failed.length) alert("Couldn't remove it from: " + failed.join(", "));
  closeSeasonEnd(); renderCalendar();
});
// switch inside the normal day editor: "this day is the season end, not a fight"
document.getElementById("seasonSwitchBtn").addEventListener("click", () => {
  if(!isAdmin) return;
  const [y, m, d] = editorKey.split("-").map(Number);
  closeEditorModal();
  openSeasonEnd(y, m - 1, d, "end");
});
// ...or: "keep this day as a normal fight day, but save the clan standing here as a mid-month CHECKPOINT"
document.getElementById("checkpointSwitchBtn").addEventListener("click", () => {
  if(!isAdmin) return;
  const [y, m, d] = editorKey.split("-").map(Number);
  closeEditorModal();
  openSeasonEnd(y, m - 1, d, "checkpoint");
});

// ---------------------------------------------------------
// TABLE VIEW
// ---------------------------------------------------------
let tableYear = today.getFullYear();
let tableMonth = today.getMonth();

document.getElementById("prevMonthTable").addEventListener("click", ()=>{
  tableMonth--; if(tableMonth<0){tableMonth=11;tableYear--;}
  renderTables();
});
document.getElementById("nextMonthTable").addEventListener("click", ()=>{
  tableMonth++; if(tableMonth>11){tableMonth=0;tableYear++;}
  renderTables();
});

function renderTables(){
  renderAnalyticsIfActive();
  renderRestUi();
  document.getElementById("tableMonthLabel").textContent = `${MONTHS[tableMonth]} ${tableYear}.`;
  const container = document.getElementById("tablesContainer");
  container.innerHTML = "";

  const daysInMonth = new Date(tableYear, tableMonth+1, 0).getDate();
  const half1 = []; 
  const half2 = []; 
  for(let d=1; d<=daysInMonth; d++){
    const key = dateKey(tableYear, tableMonth, d);
    if(!state.fights[key]) continue;
    if(d<=14) half1.push(d); else half2.push(d);
  }

  if(half1.length===0 && half2.length===0){
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "No fights entered for this month.";
    container.appendChild(p);
    return;
  }

  if(half1.length) buildTableBlock(container, `1 - 14 ${MONTHS[tableMonth].toUpperCase()} ${tableYear}`, half1);
  if(half2.length){
    // Second half's end label reflects the LAST DAY THAT ACTUALLY HAS DATA
    // (not the calendar length of the month) — e.g. if the last fight
    // entered this month was on the 28th, the header reads "15 - 28".
    const lastEnteredDay = half2[half2.length - 1];
    buildTableBlock(container, `15 - ${lastEnteredDay} ${MONTHS[tableMonth].toUpperCase()} ${tableYear}`, half2);
  }
}

// Fixed pixel widths for the table columns, shared by every table block so
// that a block with fewer entered days still lines up visually with one
// that has more (columns no longer shrink/grow based on content).
const TABLE_FIRST_COL_WIDTH = 110;
const TABLE_DAY_COL_WIDTH = 60;

// Earliest fight date key (YYYY-MM-DD) in which each player appears.
function getPlayerFirstSeen(){
  const first = {};
  Object.keys(state.fights).sort().forEach(key=>{
    const f = state.fights[key];
    if(!f || !f.playerRanks) return;
    Object.keys(f.playerRanks).forEach(p=>{ if(!(p in first)) first[p] = key; });
  });
  return first;
}

// Players who rotate between clans (or take a long break) and later come back:
// a block where the player has no fight is NOT shown as an all-"-" row if it lies
// inside a finished absence, i.e. he played before the block AND again after it,
// and the gap between those two fights is at least AWAY_GAP_DAYS. So when he
// returns you only un-tick "Left clan" and the old months stay clean.
const AWAY_GAP_DAYS = 30;
function getPlayerFightKeys(){
  const map = {};
  Object.keys(state.fights).sort().forEach(key=>{
    const f = state.fights[key];
    if(!f || !f.playerRanks) return;
    Object.keys(f.playerRanks).forEach(p=>{ (map[p] || (map[p] = [])).push(key); });
  });
  return map;
}
function keyToDays(k){ const [y,m,d] = k.split("-").map(Number); return Math.round(Date.UTC(y, m-1, d) / 86400000); }
function isAwayInBlock(keys, blockFirstKey, blockLastKey){
  if(!keys || !keys.length) return false;
  let prev = null, next = null;
  for(const k of keys){
    if(k < blockFirstKey) prev = k;
    else if(k > blockLastKey){ next = k; break; }
  }
  return !!(prev && next && keyToDays(next) - keyToDays(prev) >= AWAY_GAP_DAYS);
}

function buildTableBlock(container, title, days){
  const wrap = document.createElement("div");
  wrap.className = "table-block-wrap";

  const toolbar = document.createElement("div");
  toolbar.className = "table-block-toolbar";
  const pngBtn = document.createElement("button");
  pngBtn.className = "secondary";
  pngBtn.textContent = "Export PNG";
  toolbar.appendChild(pngBtn);
  wrap.appendChild(toolbar);

  const table = document.createElement("table");
  table.className = "tracker-table";

  const colgroup = document.createElement("colgroup");
  const firstCol = document.createElement("col");
  firstCol.style.width = TABLE_FIRST_COL_WIDTH + "px";
  colgroup.appendChild(firstCol);
  days.forEach(()=>{
    const col = document.createElement("col");
    col.style.width = TABLE_DAY_COL_WIDTH + "px";
    colgroup.appendChild(col);
  });
  table.appendChild(colgroup);

  const dayKeys = days.map(d => dateKey(tableYear, tableMonth, d));
  const fights = dayKeys.map(k => state.fights[k]);

  // Row 1: blank corner + WIN/LOSS badges
  const rowResult = document.createElement("tr");
  rowResult.className = "row-result";
  rowResult.appendChild(cornerCell(""));
  fights.forEach((f,i)=>{
    const res = computeResult(f);
    const td = document.createElement("td");
    td.className = "clickable " + (res==="WIN"?"result-win":res==="LOSS"?"result-loss":res==="DRAW"?"result-draw":"");
    td.textContent = res || "—";
    td.addEventListener("click", ()=>{
      const [y,m,d] = dayKeys[i].split("-").map(Number);
      openEditor(y, m-1, d);
    });
    rowResult.appendChild(td);
  });
  table.appendChild(rowResult);

  // Row 2: title cell (rowspan 4, covers our-standing / date / opp-name /
  // opp-standing rows — matches the reference tables) + our standing
  const rowOurStanding = document.createElement("tr");
  rowOurStanding.className = "row-ourstanding";
  const titleTd = document.createElement("td");
  titleTd.className = "table-block-title";
  titleTd.rowSpan = 4;
  titleTd.textContent = title;
  rowOurStanding.appendChild(titleTd);
  fights.forEach(f=>{
    const td = document.createElement("td");
    td.textContent = fmtStanding(f.ourTrophies, f.ourPosition, f.ourLeague);
    rowOurStanding.appendChild(td);
  });
  table.appendChild(rowOurStanding);

  // Rows 3-5: date / opponent name / opponent standing — no first cell,
  // since the title cell's rowspan already covers that column here.
  appendRowNoFirstCell(table, "row-date", days.map(d=> formatShortDate(tableYear,tableMonth,d)));
  appendRowNoFirstCell(table, "row-oppname", fights.map(f=> f.opponentName || ""));
  appendRowNoFirstCell(table, "row-oppstanding", fights.map(f=> fmtStanding(f.oppTrophies,f.oppPosition,f.oppLeague)));

  // Row 6: final score, blank first cell, bold with divider below
  appendPlainRow(table, "row-score", "", fights.map(f=>{
    if(f.ourFinalScore==null || f.ourFinalScore==="" ) return "";
    return `${f.ourFinalScore}--${f.theirFinalScore}`;
  }));

  // A player only gets a row from the block in which they first appeared onward
  // (never in earlier blocks). Players who left the clan additionally lose the
  // row in blocks where they didn't play, and so do players who were away for 30+ days
  // and came back (see isAwayInBlock). Players who have never played get a
  // row only in the most recent block.
  const playedHere = player => fights.some(f => f.playerRanks && Object.prototype.hasOwnProperty.call(f.playerRanks, player));
  const firstSeen = getPlayerFirstSeen();
  const fightKeys = getPlayerFightKeys();
  const blockFirstKey = dayKeys[0];
  const blockLastKey = dayKeys[dayKeys.length - 1];
  const latestKey = Object.keys(state.fights).sort().pop() || "";
  const sortedPlayers = [...state.players]
    .filter(p => {
      if(playedHere(p)) return true;
      if(isAwayInBlock(fightKeys[p], blockFirstKey, blockLastKey)) return false; // came back later
      if(hasLeft(p)) return false;
      const first = firstSeen[p];
      return first ? first <= blockLastKey : blockLastKey >= latestKey;
    })
    .sort((a,b)=> a.localeCompare(b));
  sortedPlayers.forEach(player=>{
    const tr = document.createElement("tr");
    const nameTd = document.createElement("td");
    nameTd.className = "player-name";
    nameTd.textContent = player;
    tr.appendChild(nameTd);
    fights.forEach((f)=>{
      const td = document.createElement("td");
      if(f.playerRanks && Object.prototype.hasOwnProperty.call(f.playerRanks, player)){
        td.textContent = f.playerRanks[player];
      } else {
        td.textContent = "-";
      }
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });

  wrap.appendChild(table);
  container.appendChild(wrap);

  pngBtn.addEventListener("click", async ()=>{
    const originalLabel = pngBtn.textContent;
    pngBtn.textContent = "Exporting…";
    pngBtn.disabled = true;
    try{
      const canvas = await html2canvas(table, {
        backgroundColor: "#ffffff",
        scale: 2,
        useCORS: true
      });
      const safeTitle = title.replace(/\s+/g, "_");
      const link = document.createElement("a");
      link.download = `carp-diem-${MONTHS[tableMonth]}-${tableYear}-${safeTitle}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    }catch(err){
      alert("PNG export failed: " + err.message);
    }finally{
      pngBtn.textContent = originalLabel;
      pngBtn.disabled = false;
    }
  });
}

function cornerCell(text){
  const th = document.createElement("th");
  th.className = "corner";
  th.textContent = text;
  return th;
}
function appendPlainRow(table, cls, firstLabel, values){
  const tr = document.createElement("tr");
  tr.className = cls;
  const first = document.createElement("td");
  first.className = "player-name";
  first.textContent = firstLabel;
  tr.appendChild(first);
  values.forEach(v=>{
    const td = document.createElement("td");
    td.textContent = v;
    tr.appendChild(td);
  });
  table.appendChild(tr);
}
// Same as appendPlainRow, but skips the first (label) cell entirely —
// used for rows that sit underneath the rowspan-ed title cell.
function appendRowNoFirstCell(table, cls, values){
  const tr = document.createElement("tr");
  tr.className = cls;
  values.forEach(v=>{
    const td = document.createElement("td");
    td.textContent = v;
    tr.appendChild(td);
  });
  table.appendChild(tr);
}
function leagueInitial(league){
  if(!league) return "";
  return league.charAt(0).toUpperCase(); // Warm-up→W, Novice→N, Bronze→B, Silver→S, Gold→G
}
function fmtStanding(trophies, position, league){
  if(trophies==null || trophies==="" ) return "";
  return `${trophies},${position}(${leagueInitial(league)})`;
}

// ---------------------------------------------------------
// EXPORT / IMPORT
// ---------------------------------------------------------
document.getElementById("exportBtn").addEventListener("click", ()=>{
  const exportObj = {
    ourClanName: state.ourClanName,
    players: state.players,
    fights: state.fights
  };
  const blob = new Blob([JSON.stringify(exportObj, null, 2)], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `carp-diem-${state.ourClanName || "tracker"}-data.json`;
  a.click();
  URL.revokeObjectURL(url);
});
document.getElementById("importFile").addEventListener("change", (e)=>{
  const file = e.target.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = async ()=>{
    try{
      const imported = JSON.parse(reader.result);
      const unionPlayers = (a, b)=>{
        const out = [...a];
        b.forEach(n=>{ if(!out.some(x => x.toLowerCase() === String(n).toLowerCase())) out.push(n); });
        return out;
      };
      if(imported && imported.clans && typeof imported.clans === "object"){
        if(sb){
          // Database mode: import MERGES into the database (never wipes it).
          if(!isAdmin){ alert("Log in as admin to import."); return; }
          setSyncStatus("Importing…");
          for(const [name, c] of Object.entries(imported.clans)){
            const cur = clanStore.clans[name];
            const data = {
              players: unionPlayers(cur ? cur.players : [], c.players || []),
              fights: Object.assign({}, cur ? cur.fights : {}, c.fights || {}),
              restMonths: [...new Set([...(cur && cur.restMonths || []), ...(c.restMonths || [])])].sort(),
              leftPlayers: [...new Set([...(cur && cur.leftPlayers || []), ...(c.leftPlayers || [])])],
              logo: (c && c.logo) || (cur && cur.logo) || "",
              seasonEnds: Object.assign({}, cur && cur.seasonEnds || {}, c && c.seasonEnds || {}),
              levelUps: Object.assign({}, cur && cur.levelUps || {}, c && c.levelUps || {})
            };
            await remoteSyncClan(name, data);
          }
          await loadFromRemote();
          alert("Data imported (merged) into the database.");
          return;
        }
        // Local-only: replace the whole store.
        clanStore = imported;
        if(!clanStore.clans[clanStore.activeClan]) clanStore.activeClan = Object.keys(clanStore.clans)[0];
        state.ourClanName = clanStore.activeClan;
        state.players = clanStore.clans[state.ourClanName].players;
        state.fights = clanStore.clans[state.ourClanName].fights;
        normalizePlayerCasing();
        saveData();
        renderClanSelect();
        document.getElementById("clanNameLabel").textContent = state.ourClanName;
        renderTables();
        renderCalendar();
        renderPlayersManageList();
        alert("Data imported.");
      } else if(imported && imported.fights){
        if(sb){
          if(!isAdmin){ alert("Log in as admin to import."); return; }
          state.players = unionPlayers(state.players, imported.players || []);
          state.fights = Object.assign({}, state.fights, imported.fights || {});
          normalizePlayerCasing();
          saveData();
          setSyncStatus("Importing…");
          await remoteSyncClan(state.ourClanName, { players: state.players, fights: state.fights });
          await loadFromRemote();
          alert(`Data merged into "${state.ourClanName}" in the database.`);
          return;
        }
        // Single-clan export — imports into the CURRENTLY active clan.
        state.players = imported.players || [];
        state.fights = imported.fights || {};
        normalizePlayerCasing();
        saveData();
        renderTables();
        renderCalendar();
        renderPlayersManageList();
        alert(`Data imported into "${state.ourClanName}".`);
      } else {
        alert("Invalid JSON file.");
      }
    }catch(err){
      setSyncStatus("⚠ Import failed: " + (err.message || err), true);
      alert("Error importing file: "+(err.message || err));
    }
  };
  reader.readAsText(file);
});

// ---------------------------------------------------------
// SETTINGS
// ---------------------------------------------------------
document.getElementById("clanSelect").addEventListener("change", (e)=>{
  switchClan(e.target.value);
});
document.getElementById("quickClanSelect").addEventListener("change", (e)=>{
  switchClan(e.target.value);
});
document.getElementById("deleteClanBtn").addEventListener("click", ()=>{
  const name = document.getElementById("clanSelect").value;
  if(!name) return;
  if(confirm(`Delete clan "${name}" and all its players/fight history? This cannot be undone.`)){
    deleteClan(name);
  }
});
document.getElementById("addClanBtn").addEventListener("click", ()=>{
  const input = document.getElementById("newClanNameInput");
  const logo = newClanLogo;
  addClan(input.value, logo);
  input.value = "";
  newClanLogo = "";
  refreshNewClanLogoUI();
  if(typeof refreshNewClanLogoBtnHint === "function") refreshNewClanLogoBtnHint();
});
document.getElementById("newClanNameInput").addEventListener("keydown", (e)=>{
  if(e.key === "Enter"){
    e.preventDefault();
    document.getElementById("addClanBtn").click();
  }
});
renderClanSelect();

// ---- AI provider settings (everything here stays in this browser) ----
const aiProviderSel = document.getElementById("aiProvider");
const aiKeyInput = document.getElementById("aiApiKey");
const aiModelInput = document.getElementById("aiModel");
const aiFallbackChk = document.getElementById("aiFallback");
function renderAiSettings(){
  const prov = state.aiProvider;
  const info = AI_PROVIDERS[prov];
  aiProviderSel.value = prov;
  aiKeyInput.value = state.aiKeys[prov] || "";
  aiModelInput.value = state.aiModels[prov] || "";
  aiModelInput.placeholder = info.defaultModel;
  aiFallbackChk.checked = state.aiFallback;
  document.getElementById("aiKeyLabel").textContent = `${info.label} API key:`;
  document.getElementById("aiKeyHint").textContent = info.hint;
}
aiProviderSel.addEventListener("change", ()=>{ state.aiProvider = aiProviderSel.value; renderAiSettings(); });
// Live-apply (so OCR works even if you forget to press Save); "Save Settings" persists.
aiKeyInput.addEventListener("input", ()=>{ state.aiKeys[state.aiProvider] = aiKeyInput.value.trim(); });
aiModelInput.addEventListener("input", ()=>{ state.aiModels[state.aiProvider] = aiModelInput.value.trim(); });
aiFallbackChk.addEventListener("change", ()=>{ state.aiFallback = aiFallbackChk.checked; });

document.getElementById("saveSettingsBtn").addEventListener("click", ()=>{
  state.aiKeys[state.aiProvider] = aiKeyInput.value.trim();
  state.aiModels[state.aiProvider] = aiModelInput.value.trim();
  state.aiFallback = aiFallbackChk.checked;
  saveData();
  alert("Saved.");
});
document.getElementById("clanNameLabel").textContent = state.ourClanName || "Carp Diem";

document.getElementById("wipeBtn").addEventListener("click", ()=>{
  if(confirm(`Are you sure you want to delete ALL data for "${state.ourClanName}"? This cannot be undone.`)){
    const clanName = state.ourClanName;
    state.players = [];
    state.fights = {};
    saveData();
    renderCalendar();
    renderTables();
    renderPlayersManageList();
    bgSync(()=> remoteSyncClan(clanName, { players: [], fights: {} }, { prune: true }));
    alert("All data deleted.");
  }
});

// One-time migration: push data that only lives in this browser (from the
// old localStorage-only version) up to Supabase.
function readLocalBackupClans(){
  try{
    const raw = localStorage.getItem(BACKUP_KEY);
    if(!raw) return null;
    const parsed = JSON.parse(raw);
    if(parsed && parsed.clans) return parsed.clans;
    if(parsed && parsed.fights){
      const n = (parsed.ourClanName || "Carp Diem").trim() || "Carp Diem";
      return { [n]: { players: parsed.players || [], fights: parsed.fights || {} } };
    }
  }catch(e){}
  return null;
}
document.getElementById("pushLocalBtn").addEventListener("click", async ()=>{
  if(!sb || !isAdmin){ alert("Log in as admin first."); return; }
  const src = readLocalBackupClans() || clanStore.clans;
  const names = Object.keys(src);
  const fightCount = names.reduce((n, c)=> n + Object.keys(src[c].fights || {}).length, 0);
  if(!names.length || !fightCount && !names.some(c => (src[c].players||[]).length)){
    alert("There's no local data to push.");
    return;
  }
  if(!confirm(`Push ${names.length} clan(s) / ${fightCount} fight day(s) from this browser to the database?\n\nDays that already exist in the database with the same date get overwritten by this browser's version.`)) return;
  setSyncStatus("Pushing…");
  try{
    for(const name of names){
      await remoteSyncClan(name, { players: src[name].players || [], fights: src[name].fights || {} });
    }
    await loadFromRemote();
    alert("Local data pushed to the database.");
  }catch(err){
    setSyncStatus("⚠ Push failed: " + (err.message || err), true);
    alert("Push failed: " + (err.message || err));
  }
});

// ---------------------------------------------------------
// KNOWN PLAYERS management (Settings tab)
// ---------------------------------------------------------
function renderPlayersManageList(){
  const container = document.getElementById("playersManageList");
  if(!container) return;
  container.innerHTML = "";
  const sorted = [...state.players].sort((a,b)=> a.localeCompare(b));
  if(sorted.length === 0){
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "No players yet — they'll appear here automatically once you save a fight, or add one manually below.";
    container.appendChild(p);
    return;
  }
  // last played date + number of fights per player (helps to spot who left)
  const MS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const info = {};
  Object.entries(state.fights).forEach(([key, f])=>{
    Object.keys((f && f.playerRanks) || {}).forEach(n=>{
      const i = info[n] || (info[n] = { last: "", n: 0 });
      i.n++;
      if(key > i.last) i.last = key;
    });
  });
  const fmt = k => { const [y,m,d] = k.split("-").map(Number); return `${d} ${MS[m-1]} ${y}`; };

  sorted.forEach(name=>{
    const left = hasLeft(name);
    const row = document.createElement("div");
    row.className = "player-manage-row" + (left ? " is-left" : "");

    const input = document.createElement("input");
    input.type = "text";
    input.value = name;
    input.disabled = !isAdmin;
    input.addEventListener("change", ()=> renamePlayer(name, input.value));

    const meta = document.createElement("span");
    meta.className = "player-meta";
    const i = info[name];
    meta.textContent = i ? `last: ${fmt(i.last)} · ${i.n}×` : "never played";

    const leftLbl = document.createElement("label");
    leftLbl.className = "left-check admin-only";
    leftLbl.title = "Tick if this person left the clan: they stay in old months where they played, but get no empty row in months they didn't play. Leave unticked for members who are in the clan but idle.";
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = left;
    chk.addEventListener("change", ()=> setPlayerLeft(name, chk.checked));
    leftLbl.appendChild(chk);
    leftLbl.appendChild(document.createTextNode(" Left clan"));

    const delBtn = document.createElement("button");
    delBtn.className = "row-del admin-only";
    delBtn.title = "Remove player";
    delBtn.textContent = "✕";
    delBtn.addEventListener("click", ()=> deletePlayer(name));

    row.appendChild(input);
    row.appendChild(meta);
    row.appendChild(leftLbl);
    row.appendChild(delBtn);
    container.appendChild(row);
  });
}

function setPlayerLeft(name, isLeft){
  if(!isAdmin) return;
  const n = name.toLowerCase();
  const rest = state.leftPlayers.filter(x => String(x).toLowerCase() !== n);
  state.leftPlayers = isLeft ? [...rest, name] : rest;
  saveData();
  renderPlayersManageList();
  renderTables();
  if(sb){
    const clan = state.ourClanName, list = [...state.leftPlayers];
    bgSync(() => remoteSaveLeftPlayers(clan, list));
  }
}

// Renames a player everywhere: the roster AND every saved fight's
// playerRanks key. If the new name matches (case-insensitively) a
// DIFFERENT existing player, the two are merged instead of creating
// a duplicate entry.
function renamePlayer(oldName, newNameRaw){
  const newName = (newNameRaw || "").trim();
  if(!newName || newName === oldName){
    renderPlayersManageList();
    return;
  }

  const collision = state.players.find(p => playerKey(p) === playerKey(newName) && p !== oldName);
  const targetName = collision || newName;

  state.players = state.players.filter(p => p !== oldName);
  if(!state.players.some(p => p.toLowerCase() === targetName.toLowerCase())){
    state.players.push(targetName);
  }
  const wasLeft = hasLeft(oldName);
  let levelUpsTouched = false;
  { // keep the "Level Up" lists pointing at the renamed player
    const lu = {};
    Object.entries(state.levelUps).forEach(([mk, arr]) => {
      const list = Array.isArray(arr) ? arr : [];
      if(list.some(x => String(x).toLowerCase() === oldName.toLowerCase())){
        levelUpsTouched = true;
        const next = list.filter(x => String(x).toLowerCase() !== oldName.toLowerCase());
        if(!next.some(x => String(x).toLowerCase() === targetName.toLowerCase())) next.push(targetName);
        lu[mk] = next;
      } else lu[mk] = list;
    });
    if(levelUpsTouched) state.levelUps = lu;
  }
  state.leftPlayers = state.leftPlayers.filter(x => String(x).toLowerCase() !== oldName.toLowerCase());
  if(wasLeft && !hasLeft(targetName)) state.leftPlayers = [...state.leftPlayers, targetName];

  const changedKeys = [];
  Object.entries(state.fights).forEach(([key, f])=>{
    let touched = false;
    if(f.playerRanks && Object.prototype.hasOwnProperty.call(f.playerRanks, oldName)){
      const rank = f.playerRanks[oldName];
      delete f.playerRanks[oldName];
      if(!(targetName in f.playerRanks)){
        f.playerRanks[targetName] = rank;
      }
      touched = true;
    }
    if(f.playerScores && Object.prototype.hasOwnProperty.call(f.playerScores, oldName)){
      const sc = f.playerScores[oldName];
      delete f.playerScores[oldName];
      if(!(targetName in f.playerScores)) f.playerScores[targetName] = sc;
      touched = true;
    }
    if(touched) changedKeys.push(key);
  });

  saveData();
  renderPlayersManageList();
  renderTables();

  const clan = state.ourClanName, players = [...state.players], changed = {};
  changedKeys.forEach(k => { changed[k] = state.fights[k]; });
  bgSync(async ()=>{
    await remoteSavePlayers(clan, players);
    await remoteUpsertFights(clan, changed);
    if(wasLeft) await remoteSaveLeftPlayers(clan, [...state.leftPlayers]);
    if(levelUpsTouched) await remoteSaveLevelUps(clan, state.levelUps);
  });
}

function deletePlayer(name){
  if(!confirm(`Remove "${name}" from the known players list?\n\nTheir already-saved per-day results stay in your data, but their row will disappear from the Table view unless you add them back with the exact same name.`)) return;
  state.players = state.players.filter(p => p !== name);
  saveData();
  renderPlayersManageList();
  renderTables();
  const clan = state.ourClanName, players = [...state.players];
  bgSync(()=> remoteSavePlayers(clan, players));
}

document.getElementById("addKnownPlayerBtn").addEventListener("click", ()=>{
  const input = document.getElementById("newPlayerNameInput");
  const name = input.value.trim();
  if(!name) return;
  ensurePlayer(name);
  saveData();
  input.value = "";
  renderPlayersManageList();
  renderTables();
  const clan = state.ourClanName, players = [...state.players];
  bgSync(()=> remoteSavePlayers(clan, players));
});
document.getElementById("newPlayerNameInput").addEventListener("keydown", (e)=>{
  if(e.key === "Enter"){
    e.preventDefault();
    document.getElementById("addKnownPlayerBtn").click();
  }
});

// ---------------------------------------------------------
// EDITOR MODAL
// ---------------------------------------------------------
let editorKey = null; 
let editorFight = null;

// Every AI job belongs to the "session" of the currently open day. Closing
// or switching the day cancels the session: in-flight requests are aborted,
// retry countdowns stop, and late results are ignored.
let aiSessionId = 0;
let aiAbortController = new AbortController();
function cancelAiSession(){
  aiSessionId++;
  aiAbortController.abort();
  aiAbortController = new AbortController();
}

// Tracks how many AI calls are currently in flight for the open
// day, so the Save button stays disabled with a spinner until every
// upload has actually finished being read — prevents saving over an
// in-progress OCR result.
let aiProcessingCount = 0;
function setSaveButtonBusy(busy, reset=false){
  const btn = document.getElementById("saveFightBtn");
  if(!btn) return;
  if(reset){
    aiProcessingCount = 0;
  } else if(busy){
    aiProcessingCount++;
  } else {
    aiProcessingCount = Math.max(0, aiProcessingCount - 1);
  }
  const isBusy = aiProcessingCount > 0;
  btn.disabled = isBusy;
  btn.classList.toggle("is-loading", isBusy);
}

// ---------------------------------------------------------
// Map & fish set helpers. No predefined list is needed: names are read by
// the AI and then snapped (case-insensitively) to a spelling that already
// exists in saved fights of ANY clan, so the same map/fish always ends up
// spelled identically — which is what later analytics (per map / set /
// opponent) will group by.
// ---------------------------------------------------------
// "great LAKES" / "GREAT LAKES" -> "Great Lakes"
function titleCase(s){
  return String(s || "").trim().replace(/\s+/g, " ").toLowerCase()
    .replace(/(^|[\s\-(])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
}
function collectKnownMapsAndFish(){
  const maps = new Map(), fish = new Map(); // lowercase -> Title Case
  Object.values(clanStore.clans || {}).forEach(cl => {
    Object.values((cl && cl.fights) || {}).forEach(f => {
      if(!f) return;
      const mp = titleCase(f.mapName);
      if(mp && !maps.has(mp.toLowerCase())) maps.set(mp.toLowerCase(), mp);
      (f.fishSet || []).forEach(n => {
        const fn = titleCase(n);
        if(fn && !fish.has(fn.toLowerCase())) fish.set(fn.toLowerCase(), fn);
      });
    });
  });
  return { maps, fish };
}
// Map and fish names are always stored in Title Case so the same name always groups together.
function canonicalName(raw){
  const t = titleCase(raw), C = window.FishCatalog;
  if(!t || !C || !C.ready()) return t;
  return C.canonFish(t) || C.canonMap(t) || t; // official spelling from data.json when it is a known fish / map
}
function refreshMapSetSuggestions(){
  const { maps, fish } = collectKnownMapsAndFish();
  const C = window.FishCatalog;
  if(C && C.ready()){
    C.mapNames().forEach(n => { if(!maps.has(n.toLowerCase())) maps.set(n.toLowerCase(), n); });
    const onMap = C.fishForMap(document.getElementById("mapName").value);
    if(onMap.length){ // map is known -> only offer fish that exist on that map
      fish.clear();
      onMap.forEach(n => fish.set(n.toLowerCase(), n));
    } else C.fishNames().forEach(n => { if(!fish.has(n.toLowerCase())) fish.set(n.toLowerCase(), n); });
  }
  const fill = (id, m) => {
    const dl = document.getElementById(id);
    dl.innerHTML = [...m.values()].sort().map(v => `<option value="${escapeHtml(v)}"></option>`).join("");
  };
  fill("knownMapsList", maps);
  fill("knownFishList", fish);
}
function readMapSetFromInputs(){
  const { maps, fish } = collectKnownMapsAndFish();
  const mapName = canonicalName(document.getElementById("mapName").value, maps);
  const fishSet = [1,2,3,4]
    .map(i => canonicalName(document.getElementById("fish"+i).value, fish))
    .filter(Boolean);
  return { mapName, fishSet };
}

// Manual entry: typing a fish that belongs to exactly one set (together with the map / other fish
// already typed) fills the other 3 fish (and the map) automatically.
let autoSetFish = [], autoMap = "", clearedFish = new Set(); // clearedFish: slots the user emptied on purpose
function autofillSetFromFish(changedId){
  const C = window.FishCatalog;
  if(!C || !C.ready() || !isAdmin) return;
  const ins = [1,2,3,4].map(i => document.getElementById("fish"+i));
  const mapEl = document.getElementById("mapName");
  const low = v => String(v || "").trim().toLowerCase();
  const isAuto = v => !v.trim() || autoSetFish.includes(low(v));
  const mapVal = mapEl.value.trim();
  if(!document.getElementById(changedId).value.trim()) return; // the user just deleted this fish: do not refill it
  const typed = ins.map(i => i.value.trim()).filter(Boolean);
  if(!typed.length) return;
  let cands = C.setsWithFish(typed, mapVal);
  if(!cands.length) cands = C.setsWithFish(typed, "");
  if(!cands.length && changedId){ // one fish of an autofilled set was replaced -> look at that fish alone
    const only = document.getElementById(changedId).value.trim();
    if(only){
      cands = C.setsWithFish([only], mapVal);
      if(!cands.length) cands = C.setsWithFish([only], "");
    }
  }
  if(cands.length !== 1) return;
  const set = cands[0];
  const have = new Set();
  ins.forEach(i => { const c = C.canonFish(i.value); if(c && set.names.includes(c)) have.add(c); });
  const rest = set.names.filter(n => !have.has(n));
  ins.forEach(i => {
    const c = C.canonFish(i.value);
    if(c && set.names.includes(c)){ i.value = c; return; }
    if(i.id === changedId && i.value.trim()) return; // never overwrite what was just typed
    if(isAuto(i.value) && rest.length && !clearedFish.has(i.id)) i.value = rest.shift();
  });
  if(!mapVal || low(mapVal) === low(autoMap)){ mapEl.value = set.map; autoMap = set.map; refreshMapSetSuggestions(); }
  autoSetFish = set.names.map(low);
}
{ const mp = document.getElementById("mapName"); if(mp){ mp.addEventListener("input", refreshMapSetSuggestions); mp.addEventListener("change", refreshMapSetSuggestions); } }
document.querySelectorAll(".fishInput").forEach(inp => {
  // picking from the suggestion list fires "input" without inputType; typing fires "change" on blur
  inp.addEventListener("input", ev => {
    if(inp.value.trim()) clearedFish.delete(inp.id); else clearedFish.add(inp.id);
    if([1,2,3,4].every(i => !document.getElementById("fish"+i).value.trim())) clearedFish.clear();
    if(!ev.inputType || ev.inputType === "insertReplacementText") autofillSetFromFish(inp.id);
  });
  inp.addEventListener("change", () => autofillSetFromFish(inp.id));
});

function openEditor(y, m, d){
  cancelAiSession();
  editorKey = dateKey(y,m,d);
  const existing = state.fights[editorKey];
  editorFight = existing ? JSON.parse(JSON.stringify(existing)) : {
    opponentName:"", ourTrophies:"", ourPosition:"", ourLeague:"Warm-up",
    oppTrophies:"", oppPosition:"", oppLeague:"Warm-up",
    ourFinalScore:"", theirFinalScore:"",
    mapName:"", fishSet:[],
    playerRanks:{}, playerScores:{}
  };

  document.getElementById("editorDateLabel").textContent =
    `${d}. ${MONTHS[m]} ${y}.`;

  document.getElementById("ourTrophies").value = editorFight.ourTrophies || "";
  document.getElementById("ourPosition").value = editorFight.ourPosition || "";
  document.getElementById("ourLeague").value = editorFight.ourLeague || "Warm-up";
  ourLeagueTouched = false;
  document.getElementById("opponentName").value = editorFight.opponentName || "";
  document.getElementById("oppTrophies").value = editorFight.oppTrophies || "";
  document.getElementById("oppPosition").value = editorFight.oppPosition || "";
  document.getElementById("oppLeague").value = editorFight.oppLeague || "Warm-up";
  document.getElementById("ourFinalScore").value = editorFight.ourFinalScore ?? "";
  document.getElementById("theirFinalScore").value = editorFight.theirFinalScore ?? "";
  document.getElementById("manualResult").value = editorFight.result || "";
  
  document.getElementById("mapName").value = titleCase(editorFight.mapName);
  for(let i=1;i<=4;i++) document.getElementById("fish"+i).value = titleCase((editorFight.fishSet || [])[i-1]);
  refreshMapSetSuggestions();
  autoSetFish = []; autoMap = ""; clearedFish.clear();

  document.getElementById("beforeOcrStatus").textContent = "";
  document.getElementById("afterOcrStatus").textContent = "";

  renderPlayerRows();
  updateResultPreview();
  setSaveButtonBusy(false, true); // reset to idle for this fresh open

  // Viewers (not logged in as admin) get a read-only view.
  const readOnly = !isAdmin;
  document.querySelectorAll("#editorModal .modal-body input, #editorModal .modal-body select, #editorModal .modal-body button")
    .forEach(el => { el.disabled = readOnly; });

  document.getElementById("editorModal").classList.remove("hidden");
}
function closeEditorModal(){
  cancelAiSession();
  setSaveButtonBusy(false, true);
  document.getElementById("beforeOcrStatus").textContent = "";
  document.getElementById("afterOcrStatus").textContent = "";
  document.getElementById("editorModal").classList.add("hidden");
}
document.getElementById("closeEditor").addEventListener("click", closeEditorModal);

function renderPlayerRows(){
  const tbody = document.getElementById("playerRows");
  tbody.innerHTML = "";
  const entries = Object.entries(editorFight.playerRanks || {})
    .sort((a,b)=> (Number(a[1])||999) - (Number(b[1])||999));
  const scores = editorFight.playerScores || {};
  entries.forEach(([name, rank])=> addPlayerRow(name, rank, scores[name] ?? ""));
  updateScoreCheck();
  updateParticipationMarks();
}
function addPlayerRow(name="", rank="", score=""){
  const tbody = document.getElementById("playerRows");
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td><input type="text" inputmode="numeric" class="rankInput" value="${rank}"></td>
    <td><input type="text" class="nameInput" value="${escapeHtml(name)}" placeholder="Player name"></td>
    <td><input type="text" inputmode="numeric" class="scoreInput" value="${score}" placeholder="score"></td>
    <td><button class="row-del" title="Delete row">✕</button></td>
  `;
  tr.querySelector(".row-del").addEventListener("click", ()=>{ tr.remove(); updateScoreCheck(); updateParticipationMarks(); });
  tbody.appendChild(tr);
  updateScoreCheck();
  updateParticipationMarks();
}
document.getElementById("playerRows").addEventListener("input", ()=>{ updateScoreCheck(); updateParticipationMarks(); });
[1,2,3,4].forEach(i => { const el = document.getElementById("fish"+i); if(el) el.addEventListener("input", updateParticipationMarks); });
document.getElementById("addPlayerRow").addEventListener("click", ()=> addPlayerRow());

function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

["ourFinalScore","theirFinalScore","manualResult"].forEach(id=>{
  document.getElementById(id).addEventListener("input", updateResultPreview);
  document.getElementById(id).addEventListener("change", updateResultPreview);
});
function updateResultPreview(){
  const our = document.getElementById("ourFinalScore").value;
  const their = document.getElementById("theirFinalScore").value;
  const el = document.getElementById("resultPreview");
  const manual = document.getElementById("manualResult").value;
  if(our==="" || their==="" || parseScoreVal(our) == null || parseScoreVal(their) == null){
    // no readable scores -> fall back to the manually picked result
    el.textContent = manual || "—";
    el.className = "badge" + (manual ? " " + manual.toLowerCase() : "");
  } else {
    const o = parseScoreVal(our), t = parseScoreVal(their);
    if(o == null || t == null){
      el.textContent = "—";
      el.className = "badge";
    } else {
      const res = o > t ? "WIN" : (o < t ? "LOSS" : "DRAW");
      el.textContent = res;
      el.className = "badge " + res.toLowerCase();
    }
  }
  updateScoreCheck();
}

// "8 290" / "8,290" / "1.744" -> 8290 / 1744. Returns null if empty/invalid.
function parseScoreVal(v){
  if(v === null || v === undefined) return null;
  const t = String(v).replace(/[\s\u00a0,.]/g, "");
  if(t === "" || !/^-?\d+$/.test(t)) return null;
  return Number(t);
}
// Only the TOP 5 players (by rank) count towards the clan's final score,
// so the check adds up just those and compares with the AI-read final score.
const SCORE_COUNTING_PLAYERS = 5;
function updateScoreCheck(){
  const el = document.getElementById("scoreCheck");
  if(!el) return;
  const rows = Array.from(document.querySelectorAll("#playerRows tr")).map(tr => ({
    rank: parseScoreVal(tr.querySelector(".rankInput").value),
    score: parseScoreVal(tr.querySelector(".scoreInput").value)
  }));
  // top N by rank (rows without a rank go last)
  const top = rows
    .filter(r => r.rank !== null && r.rank <= SCORE_COUNTING_PLAYERS)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, SCORE_COUNTING_PLAYERS);
  const withScore = top.filter(r => r.score !== null);
  if(!withScore.length){
    el.textContent = "";
    el.className = "score-check";
    return;
  }
  const sum = withScore.reduce((n, r) => n + r.score, 0);
  const fmt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const ourFinal = parseScoreVal(document.getElementById("ourFinalScore").value);
  const label = `Σ top ${withScore.length} players`;
  let msg, cls;
  if(ourFinal === null){
    msg = `${label} = ${fmt(sum)} — enter our final score to compare.`;
    cls = "score-check warn";
  } else if(sum === ourFinal){
    msg = `✅ ${label} = ${fmt(sum)} matches our final score ${fmt(ourFinal)} — OCR looks consistent.`;
    cls = "score-check ok";
  } else {
    const diff = ourFinal - sum;
    const hint = diff > 0
      ? "a player is probably missing or a score was read too low."
      : "a score was probably read too high, or the final score was read wrong.";
    msg = `⚠️ ${label} = ${fmt(sum)} but our final score is ${fmt(ourFinal)} (difference ${diff > 0 ? "+" : "−"}${fmt(Math.abs(diff))}) — ${hint}`;
    cls = "score-check bad";
  }
  el.textContent = msg;
  el.className = cls;
}

// the league <select> defaults to "Warm-up", so a saved "Warm-up" alone is ambiguous (chosen vs. just the default).
// Picking a league by hand marks it as deliberate (ourLeagueSet) -> the calendar then trusts it.
let ourLeagueTouched = false;
document.getElementById("ourLeague").addEventListener("change", () => { ourLeagueTouched = true; });
document.getElementById("saveFightBtn").addEventListener("click", async ()=>{
  if(!isAdmin) return;
  const btn = document.getElementById("saveFightBtn");
  const clan = state.ourClanName;
  const key = editorKey;
  const fight = {
    opponentName: document.getElementById("opponentName").value.trim(), 
    ourTrophies: document.getElementById("ourTrophies").value,
    ourPosition: document.getElementById("ourPosition").value,
    ourLeague: document.getElementById("ourLeague").value,
    ourLeagueSet: !!(ourLeagueTouched || (editorFight && editorFight.ourLeagueSet)),
    oppTrophies: document.getElementById("oppTrophies").value,
    oppPosition: document.getElementById("oppPosition").value,
    oppLeague: document.getElementById("oppLeague").value,
    ourFinalScore: document.getElementById("ourFinalScore").value,
    theirFinalScore: document.getElementById("theirFinalScore").value,
    playerRanks: {},
    playerScores: {}
  };
  // manual result: only stored when there are no usable scores (scores always win in computeResult)
  const manualRes = document.getElementById("manualResult").value;
  if(manualRes && (parseScoreVal(fight.ourFinalScore) == null || parseScoreVal(fight.theirFinalScore) == null)) fight.result = manualRes;
  Object.assign(fight, readMapSetFromInputs()); // mapName + fishSet
  const playersAfter = [...state.players];
  document.querySelectorAll("#playerRows tr").forEach(tr=>{
    const rawName = tr.querySelector(".nameInput").value.trim();
    const rank = tr.querySelector(".rankInput").value;
    if(rawName && rank!==""){
      const name = resolvePlayerName(rawName, playersAfter);
      fight.playerRanks[name] = Number(rank);
      const sc = parseScoreVal(tr.querySelector(".scoreInput").value);
      if(sc !== null) fight.playerScores[name] = sc;
      if(!playersAfter.includes(name)) playersAfter.push(name);
    }
  });

  // Database first: if it fails the modal stays open and nothing is lost.
  if(sb){
    btn.disabled = true;
    try{
      await remoteUpsertFights(clan, { [key]: fight });
      await remoteSavePlayers(clan, playersAfter);
    }catch(err){
      console.error(err);
      alert("Couldn't save to the database: " + (err.message || err) + "\n\nNothing was changed — try again (are you still logged in?).");
      btn.disabled = aiProcessingCount > 0;
      return;
    }
    btn.disabled = aiProcessingCount > 0;
  }
  if(clan !== state.ourClanName) return; // clan was switched meanwhile (data is saved remotely)
  state.players = playersAfter;
  state.fights[key] = fight;
  saveData();
  closeEditorModal();
  renderCalendar();
  renderTables();
});
document.getElementById("deleteFightBtn").addEventListener("click", async ()=>{
  if(!isAdmin) return;
  if(!confirm("Delete data for this day?")) return;
  const clan = state.ourClanName, key = editorKey;
  if(sb){
    try{ await remoteDeleteFight(clan, key); }
    catch(err){ alert("Couldn't delete in the database: " + (err.message || err)); return; }
  }
  if(clan !== state.ourClanName) return;
  delete state.fights[key];
  saveData();
  closeEditorModal();
  renderCalendar();
  renderTables();
});

// Fetches an image from a direct URL (e.g. a Discord CDN attachment link)
// and returns it as a Blob, usable anywhere a File is used below.
// Note: only works for direct image links (ending in the image itself,
// like a Discord "Copy Image Address" link) — not a link to a Discord
// message/channel. Also requires the host to allow cross-origin fetches;
// Discord's CDN does, but not every image host will.
async function urlToImageBlob(url) {
  let response;
  try {
    response = await fetch(url, { mode: "cors" });
  } catch (err) {
    throw new Error(`Couldn't fetch image from link (blocked or invalid URL): ${url}`);
  }
  if (!response.ok) {
    throw new Error(`Couldn't fetch image from link (HTTP ${response.status}): ${url}`);
  }
  const blob = await response.blob();
  if (!blob.type || !blob.type.startsWith("image/")) {
    throw new Error(`Link didn't return an image file: ${url}`);
  }
  return blob;
}

// Parses a comma/newline separated list of URLs typed into one of the
// "paste image link(s)" boxes into a clean array of non-empty strings.
function parseUrlList(raw) {
  return raw
    .split(/[\n,]/)
    .map(s => s.trim())
    .filter(Boolean);
}

// Extracts image URL(s) out of a drag-and-drop event. Dragging an image
// straight out of a Discord message (in-browser) doesn't hand over an
// actual file — it hands over the image's URL as text, in one of a few
// possible formats depending on the browser, so we check all of them.
function extractUrlsFromDataTransfer(dt) {
  const urls = [];

  const uriList = dt.getData("text/uri-list");
  if (uriList) {
    uriList.split(/\r?\n/).forEach(l => { if (l && !l.startsWith("#")) urls.push(l.trim()); });
  }

  if (!urls.length) {
    const plain = dt.getData("text/plain");
    if (plain) {
      const matches = plain.match(/https?:\/\/\S+/g);
      if (matches) urls.push(...matches);
    }
  }

  if (!urls.length) {
    const html = dt.getData("text/html");
    if (html) {
      const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
      if (match) urls.push(match[1]);
    }
  }

  // Strip a trailing ">" or quote html sometimes leaves behind.
  return urls.map(u => u.replace(/["'>]+$/, "")).filter(Boolean);
}

// Wires up a drop zone: dropped images from local disk are queued straight
// away; dropped Discord/browser images (URL only, no real file) get their
// link appended into the paired URL input so they go through "Fetch".
function setupDropZone(zoneId, urlInputId, runFn) {
  const zone = document.getElementById(zoneId);
  const urlInput = document.getElementById(urlInputId);

  ["dragenter", "dragover"].forEach(evt => {
    zone.addEventListener(evt, (e) => {
      e.preventDefault();
      zone.classList.add("drag-over");
    });
  });
  ["dragleave", "dragend"].forEach(evt => {
    zone.addEventListener(evt, () => zone.classList.remove("drag-over"));
  });

  zone.addEventListener("drop", async (e) => {
    e.preventDefault();
    zone.classList.remove("drag-over");

    const dt = e.dataTransfer;

    // Real image file(s) dropped straight from disk — run OCR immediately.
    const files = Array.from(dt.files || []).filter(f => f.type.startsWith("image/"));
    if (files.length) {
      await runFn(files);
      return;
    }

    // Otherwise it's a link-only drop (e.g. dragged out of Discord) — append
    // it to the URL field so multiple drops just pile up comma-separated.
    const urls = extractUrlsFromDataTransfer(dt);
    if (!urls.length) return;
    const existing = parseUrlList(urlInput.value);
    urlInput.value = [...existing, ...urls].join(", ");
  });
}

// Helper for converting a file to Base64
async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = error => reject(error);
    reader.readAsDataURL(file);
  });
}

// ---------------------------------------------------------
// GEMINI AI API call (with automatic retry on rate limits / server overload)
// ---------------------------------------------------------

function makeAbortError(){
  const e = new Error("Cancelled");
  e.name = "AbortError";
  return e;
}

// Waits `ms` milliseconds, calling onTick once a second with the number of
// whole seconds remaining. Rejects with an AbortError as soon as `signal`
// is aborted (e.g. the day editor was closed), so retries stop immediately.
function waitWithCountdown(ms, onTick, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(makeAbortError()); return; }
    let remaining = Math.round(ms / 1000);
    if (onTick) onTick(remaining);
    if (remaining <= 0) { resolve(); return; }
    let interval = null;
    const onAbort = () => { clearInterval(interval); reject(makeAbortError()); };
    interval = setInterval(() => {
      remaining--;
      if (remaining <= 0) {
        clearInterval(interval);
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve();
      } else if (onTick) {
        onTick(remaining);
      }
    }, 1000);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

// ---------------------------------------------------------
// AI providers. All of them are called straight from the browser with the
// user's own key. To add another provider, add an entry here (request
// builder + response parser) and an <option> in index.html.
// ---------------------------------------------------------
const AI_PROVIDERS = {
  gemini: {
    label: "Google Gemini",
    defaultModel: "gemini-flash-lite-latest",
    hint: "Free tier available — create a key at aistudio.google.com/apikey. Tip: in the Model field you can list several models separated by commas (e.g. gemini-flash-lite-latest, gemini-flash-latest) — when one is rate-limited, the next is used automatically, because each model has its own free quota.",
    build(key, model, images, prompt){
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
        headers: { "Content-Type": "application/json" },
        body: { contents: [{ parts: [{ text: prompt }, ...images.map(im => ({ inline_data: { mime_type: im.mime, data: im.b64 } }))] }], generationConfig: { temperature: 0 } }
      };
    },
    parse(data){
      const t = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
      return t && t[0] ? t[0].text : null;
    }
  },
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-4o-mini",
    hint: "Paid (needs credit on your account) — platform.openai.com/api-keys. Any vision-capable model works.",
    build(key, model, images, prompt){
      return {
        url: "https://api.openai.com/v1/chat/completions",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
        body: { model, messages: [{ role: "user", content: [
          { type: "text", text: prompt },
          ...images.map(im => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.b64}` } }))
        ] }] }
      };
    },
    parse(data){ return data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : null; }
  },
  anthropic: {
    label: "Anthropic (Claude)",
    defaultModel: "claude-haiku-4-5-20251001",
    hint: "Paid — console.anthropic.com. Any Claude model with vision works.",
    build(key, model, images, prompt){
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true"
        },
        body: { model, max_tokens: 4000, temperature: 0, messages: [{ role: "user", content: [
          ...images.map(im => ({ type: "image", source: { type: "base64", media_type: im.mime, data: im.b64 } })),
          { type: "text", text: prompt }
        ] }] }
      };
    },
    parse(data){ return data.content && data.content[0] ? data.content[0].text : null; }
  },
  openrouter: {
    label: "OpenRouter",
    defaultModel: "openai/gpt-4o-mini",
    hint: "One key for many models (some free ones, marked “:free”) — openrouter.ai/keys. Put any vision-capable model id in the Model field.",
    build(key, model, images, prompt){
      return {
        url: "https://openrouter.ai/api/v1/chat/completions",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
        body: { model, temperature: 0, messages: [{ role: "user", content: [
          { type: "text", text: prompt },
          ...images.map(im => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.b64}` } }))
        ] }] }
      };
    },
    parse(data){ return data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : null; }
  }
};

function aiErrorMessage(data){
  if(!data) return "";
  const e = data.error;
  if(!e) return "";
  return typeof e === "string" ? e : (e.message || JSON.stringify(e));
}

const aiLastModelIdx = {};

// Pulls the JSON object out of an AI answer: ignores ``` fences, <think> blocks,
// chatter before/after the object and trailing commas.
function parseAiJson(text){
  const t = String(text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "").trim();
  try { return JSON.parse(t); } catch(e) {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if(a >= 0 && b > a){
    try { return JSON.parse(t.slice(a, b + 1).replace(/,\s*([}\]])/g, "$1")); } catch(e) {}
  }
  const snip = t.slice(0, 90).replace(/\s+/g, " ");
  throw new Error(`the AI didn't return valid JSON (it answered: "${snip}${t.length > 90 ? "…" : ""}")`);
}
// One provider, with retry + countdown on rate limits / overload / network errors.
// `files` = one image or an array of images; ALL of them go out in ONE request.
async function callProvider(providerId, files, promptText, opts = {}) {
  const { retries = 5, onStatus = null, signal = null } = opts;
  const prov = AI_PROVIDERS[providerId];
  const apiKey = (state.aiKeys[providerId] || "").trim();
  if (!apiKey) throw new Error(`${prov.label} API key is missing! Add it in Settings.`);
  // The model field may hold several models separated by commas: if one is rate-limited,
  // the next one is tried straight away (each model has its own quota).
  const models = ((state.aiModels[providerId] || "").split(",").map(x => x.trim()).filter(Boolean));
  if (!models.length) models.push(prov.defaultModel);
  let mi = Math.min(aiLastModelIdx[providerId] || 0, models.length - 1);
  let switches = 0;
  const fileList = Array.isArray(files) ? files : [files];
  const images = await Promise.all(fileList.map(async f => ({ b64: await fileToBase64(f), mime: f.type || "image/jpeg" })));
  const makeReq = m => prov.build(apiKey, m, images, promptText);
  let req = makeReq(models[mi]);

  let delay = 5000; // first retry waits 5s, then 10s, 20s, 40s...

  for (let attempt = 1; attempt <= retries; attempt++) {
    if (signal && signal.aborted) throw makeAbortError();
    try {
      const response = await fetch(req.url, {
        method: "POST",
        headers: req.headers,
        signal,
        body: JSON.stringify(req.body)
      });

      let data = null;
      try { data = await response.json(); } catch (e) { data = null; }
      const msg = aiErrorMessage(data);

      if (!response.ok || msg) {
        const isRetryable = response.status === 429 || response.status === 503 ||
          response.status === 529 || response.status >= 500 ||
          /high demand|quota|overloaded|rate.?limit/i.test(msg);

        if (isRetryable && models.length > 1 && switches < models.length - 1) {
          switches++;
          const from = models[mi];
          mi = (mi + 1) % models.length;
          req = makeReq(models[mi]);
          if (onStatus) onStatus(`${from} is rate-limited — switching to ${models[mi]}...`);
          attempt--; // switching models doesn't use up a retry
          continue;
        }
        if (isRetryable && attempt < retries) {
          switches = 0; // after waiting, every model gets another chance
          console.warn(`${prov.label} busy/rate-limited (attempt ${attempt}/${retries}). Waiting ${(delay/1000).toFixed(0)}s...`);
          await waitWithCountdown(delay, (secLeft) => {
            if (onStatus) onStatus(`${prov.label} is rate-limited — retrying in ${secLeft}s (attempt ${attempt}/${retries})...`);
          }, signal);
          delay *= 2;
          continue;
        }
        // Bad key, bad request, etc. — retrying can't fix these.
        const apiErr = new Error(msg || `${prov.label} error (HTTP ${response.status}).`);
        apiErr.fatal = true;
        throw apiErr;
      }

      const text = prov.parse(data);
      if (!text) throw new Error(`${prov.label} returned an invalid response.`);
      if (opts.expectJson) {
        try { parseAiJson(text); }
        catch (jerr) {
          // Bad answer (refusal, chatter, cut-off...) — try another model right away, otherwise retry.
          if (models.length > 1 && switches < models.length - 1) {
            switches++;
            const from = models[mi];
            mi = (mi + 1) % models.length;
            req = makeReq(models[mi]);
            if (onStatus) onStatus(`${from} gave an unreadable answer — switching to ${models[mi]}...`);
            attempt--;
            continue;
          }
          throw jerr; // non-fatal → outer catch waits and retries
        }
      }
      aiLastModelIdx[providerId] = mi; // next call starts with the model that just worked
      return text;

    } catch (err) {
      if (err.name === "AbortError" || (signal && signal.aborted)) throw makeAbortError();
      if (err.fatal || attempt === retries) throw err;
      await waitWithCountdown(delay, (secLeft) => {
        if (onStatus) onStatus(`Error contacting ${prov.label} (${err.message}) — retrying in ${secLeft}s (attempt ${attempt}/${retries})...`);
      }, signal);
      delay *= 2;
    }
  }
}

// ---------------------------------------------------------
// Downscale screenshots before sending them to the AI. Token cost grows with
// image size (pixels / tiles), so a 1080x2400 phone screenshot costs several
// times more than needed; the game text stays perfectly readable at ~1600 px
// on the long side. Images already small enough are sent untouched; anything
// that goes wrong falls back to the original file.
// To trade readability for savings, change these two numbers.
// ---------------------------------------------------------
const AI_IMG_MAX_SIDE = 1600;   // longest side in px (try 1280 for even cheaper, 2000 for sharper)
const AI_IMG_JPEG_QUALITY = 0.85;

async function shrinkImageForAi(file) {
  try {
    let bmp;
    if (typeof createImageBitmap === "function") {
      bmp = await createImageBitmap(file);
    } else {
      bmp = await new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode failed")); };
        img.src = url;
      });
    }
    const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
    const longest = Math.max(w, h);
    if (!w || !h || longest <= AI_IMG_MAX_SIDE) { if (bmp.close) bmp.close(); return file; }
    const scale = AI_IMG_MAX_SIDE / longest;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";                       // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    if (bmp.close) bmp.close();
    const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", AI_IMG_JPEG_QUALITY));
    return (blob && blob.size < file.size) ? blob : file;   // never make it bigger
  } catch (e) {
    console.warn("Image downscale failed, sending original:", e);
    return file;
  }
}

// Uses the selected provider; if "fallback" is on and it fails, tries every
// other provider that has a key saved.
async function callAiVision(files, promptText, opts = {}) {
  { // shrink once here, so fallback providers reuse the same small images
    const list = Array.isArray(files) ? files : [files];
    files = await Promise.all(list.map(shrinkImageForAi));
  }
  const hasKey = id => !!(state.aiKeys[id] || "").trim();
  let order = [state.aiProvider];
  if (state.aiFallback) {
    order = order.concat(Object.keys(AI_PROVIDERS).filter(id => id !== state.aiProvider && hasKey(id)));
  }
  if (!hasKey(state.aiProvider) && order.length > 1) order = order.filter(hasKey); // skip providers without a key
  let lastErr = null;
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const more = i < order.length - 1;
    try {
      return await callProvider(id, files, promptText, { ...opts, retries: more ? 2 : (opts.retries || 5) });
    } catch (err) {
      if (err.name === "AbortError") throw err;
      lastErr = err;
      if (more && opts.onStatus) {
        opts.onStatus(`${AI_PROVIDERS[id].label} failed (${err.message}) — trying ${AI_PROVIDERS[order[i + 1]].label}...`);
        await new Promise(r => setTimeout(r, 1500));
      }
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------
// Helper: automatically determine league based on trophy count
// ---------------------------------------------------------
function determineLeagueByTrophies(trophies) {
  const t = Number(trophies);
  if (isNaN(t)) return "Warm-up";
  if (t >= 200) return "Gold";
  if (t >= 100) return "Silver";
  if (t >= 50) return "Bronze";
  if (t >= 20) return "Novice";
  return "Warm-up";
}

// ---------------------------------------------------------
// AI — before fight image processing
// ---------------------------------------------------------
// Clans that exist several times under the SAME name and differ only by logo colour.
// The AI reads the logo colour and it is appended to the name: "NiceClan (White)".
// To add another such clan, add a line here (lowercase name -> allowed colours).
const AMBIGUOUS_CLANS = {
  niceclan: ["Red", "Blue", "White"],
  espana: ["White", "Gold"]   // "España" (accent/ñ ignored when matching); more colours: just add them here
};
// optional per-clan hint for the colour decision (otherwise the generic one below is used)
const AMBIGUOUS_HINTS = {
  niceclan: `Step 2: decide "color" using the DISC FILL, not the line art: "Red" only if the disc/emblem is clearly red; "Blue" only if the disc itself is filled with a clearly saturated blue; if the disc is white, off-white, light grey or pale and only the line art is blue-grey/teal, it is "White". When in doubt between Blue and White choose "White".`,
  espana: `Step 2: decide "color" using the DISC FILL and the emblem: "Gold" only if the disc/emblem is clearly gold / yellow / metallic orange; if the disc is white, off-white, light grey or pale (even with coloured line art or a red/yellow detail), it is "White". When in doubt choose "White".`
};
const baseClanName = n => String(n || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
// accent-insensitive key: "España" / "Espana" / "ESPAÑA" -> "espana"
const clanKey = n => baseClanName(n).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const ambiguousColors = n => AMBIGUOUS_CLANS[clanKey(n)] || null;

// Separate, focused AI call for same-name clans: only the logo colour, nothing else, so other
// screenshots in the same upload (blue buttons, badges, other cards) can't confuse the answer.
async function detectLogoColor(files, baseName, cols, opts){
  const prompt = `Among the attached screenshot(s), find the clan card/popup of the clan named "${baseName}": it has a purple panel on the left with a LARGE ROUND LOGO and the clan name under it. Look ONLY at that round logo. Ignore every other image and every other blue UI element (buttons, the STATS badge, icons, backgrounds).

Several different clans are called "${baseName}"; the only difference between them is the colour of the logo: ${cols.join(", ")}.
Step 1: describe the FILL colour of the logo's central disc (the area behind the fish/emblem) in "discFill", and the colour of the outline strokes/rings/line art in "lineColor".
${AMBIGUOUS_HINTS[clanKey(baseName)] || `Step 2: decide "color" using the DISC FILL, not the line art. Pick the allowed colour that best matches the disc fill.`}
If no such logo is visible in any image, return "color": "".

Return EXCLUSIVELY this JSON (no markdown fences): {"logoFound": true, "discFill": "", "lineColor": "", "color": ""}`;
  const out = parseAiJson(await callAiVision(files, prompt, Object.assign({ expectJson: true }, opts)));
  const raw = String((out && out.color) || "").trim().toLowerCase();
  return cols.find(c => c.toLowerCase() === raw) || "";
}

async function runBeforeOcr(files) {
  if(!files.length) return;
  const statusEl = document.getElementById("beforeOcrStatus");
  statusEl.textContent = `Analyzing ${files.length} image(s) (before fight)...`;
  const sess = aiSessionId;
  const signal = aiAbortController.signal;
  setSaveButtonBusy(true);

  try {
    let anyRejectedTrophies = false;
    let anyRejectedName = false;
    let missingLogoColor = false;
    { // single AI request for ALL pre-fight images
      statusEl.textContent = `Analyzing ${files.length} image(s) in one AI request...`;
      
      const ourName = (state.ourClanName || "our clan").trim();
      const catList = (window.FishCatalog && window.FishCatalog.promptList()) || "";
      const catBlock = catList ? `
      KNOWN SETS (official ENGLISH names from the game database; format "id | map | 4 fish"):
      ${catList.split("\n").join("\n      ")}
      The screenshot may be in ANY language (French, German, Spanish, Portuguese, ...), so the map and fish names can be localized (e.g. "Piranha rouge" = Red Piranha). Compare the 4 fish shown (their names AND their pictures) with the list above and put the id of the SAME set into "matchedSetId" (empty string if none matches). "mapName" and every entry of "fishSet" must be the ENGLISH names from this list, never in the screenshot's language. If the set is not in the list, give your best English names.
      ` : "";
      const prompt = `These are pre-fight screenshot(s) from Creatures of the Deep clan war. Our clan's name is literally "${ourName}".

      You may receive SEVERAL images in this one request (standings header, opponent clan card, map/set popup — in any order). Look at ALL of them and combine everything into ONE single JSON object: take each field from whichever image actually shows it, and leave a field empty only if NO image shows it. The rules below apply to each image individually.

      The image may ALSO be a map/set screenshot instead of a standings screenshot: it shows the name of the fishing MAP (e.g. "Great Lakes") and the SET of exactly 4 fish names for that map. If so, fill "mapName" and "fishSet" (the 4 fish names exactly as printed, in the order shown, left-to-right/top-to-bottom). A map/set popup has the map name as a title in a purple header and the text "TOURNAMENT FISH!" with 4 fish below; the dimmed background behind it is NOT relevant — for such an image leave ALL other fields null/empty (ourTrophies, ourPosition, opponentName, oppTrophies, oppPosition) and ignore the "#---" next to the trophy icon and the timer. If the image has no map/fish info, set "mapName" to "" and "fishSet" to []. Never invent fish names.${catBlock}

      Otherwise TWO kinds of info blocks appear:
      1. Our OWN status header: unlabeled (no clan name/logo), just a league name, "#position", and a trophy number next to a cup icon. Always belongs to "${ourName}".
      2. A clan card/popup (e.g. opened by tapping a clan): has that clan's short name and logo. If the name matches "${ourName}" it's ours; otherwise it's the opponent's — read "opponentName" from it.

      For "opponentName", use ONLY the clan's actual short name/title printed right next to its logo (usually just a few characters/words, e.g. "Turtle Town", "猪猪熊"). NEVER use a long description/bio/slogan/rules text box, and NEVER include any numeric IDs, member counts, or "group:"-style numbers you see elsewhere on the card — those are not the name.

      Trophies: use ONLY the number next to a PURPLE/LILAC trophy-cup icon. Ignore any number next to a PINK/MAGENTA diamond/gem icon — that's a different currency, not trophies. POSITION vs TROPHIES: the position is ALWAYS written with a "#" prefix (e.g. "#51"); the trophy count has NO "#" and sits right next to the cup icon. Never swap them, even if the trophy number is larger than the position. Sanity check: trophies here never reach 4 digits (max ~a few hundred); if your number is 1000+, you picked the wrong one — find the smaller purple-icon number instead.
      Position vs trophies — do NOT swap them: the POSITION is the rank printed with a leading \"#\" (e.g. \"#117\") and has NO cup icon; the TROPHIES are the plain number (no \"#\") next to the purple cup icon. A clan with ~100 trophies in Silver league usually ranks around #30–#150, so the \"#\" number is not automatically the larger one — decide by the \"#\" sign and the cup icon, never by which number is bigger.

      Return EXCLUSIVELY this JSON (no markdown fences), with real values from the image(s):
      {
        "ourLeagueName": "Silver",
        "ourTrophies": 137,
        "ourPosition": 6,
        "opponentName": "example clan name",
        "opponentNameLatin": "",
        "oppTrophies": 72,
        "oppPosition": 21,
        "mapName": "",
        "fishSet": [],
        "matchedSetId": ""
      }
      "opponentNameLatin": only if "opponentName" has Japanese/Korean/Chinese/other non-Latin script — give a romanization or short translation; otherwise leave "".
      Leave a field empty/null only if genuinely not visible. "ourLeagueName": the league name printed in OUR status header (Warm-up, Novice, Bronze, Silver or Gold), or "" if not visible.`;
      
      const jsonStr = await callAiVision(files, prompt, {
        signal,
        expectJson: true,
        onStatus: (msg) => { if(sess === aiSessionId) statusEl.textContent = msg; }
      });
      if(sess !== aiSessionId) return; // day was closed/switched meanwhile
      const parsed = parseAiJson(jsonStr);
      // Cross-check with the league NAME printed in the header: if the trophies don't match it but the
      // position does, the AI swapped trophies and position -> swap them back.
      {
        const shown = String(parsed.ourLeagueName || "").toLowerCase().replace(/[^a-z-]/g, "");
        const tr = parsed.ourTrophies, ps = parsed.ourPosition;
        if(["warm-up","novice","bronze","silver","gold"].includes(shown) && tr != null && tr !== "" && ps != null && ps !== ""){
          const lg = v => String(determineLeagueByTrophies(v)).toLowerCase();
          if(lg(tr) !== shown && lg(ps) === shown){ parsed.ourTrophies = ps; parsed.ourPosition = tr; }
        }
      }

      // Map & fish set. If this image is a map/set popup, apply ONLY that and
      // skip the standings fields: the blurred background of that popup shows
      // fragments of other screens (league, numbers) that must not be read.
      {
        const { maps, fish } = collectKnownMapsAndFish();
        const mapRaw = typeof parsed.mapName === "string" ? parsed.mapName : "";
        let names = Array.isArray(parsed.fishSet)
          ? parsed.fishSet.map(n => canonicalName(n, fish)).filter(Boolean).slice(0, 4)
          : [];
        let mapOut = mapRaw.trim() ? canonicalName(mapRaw, maps) : "";
        // Screenshot in another language: match against data.json and use the existing set (English names)
        const C = window.FishCatalog;
        const res = (C && C.ready() && names.length) ? C.resolve(names, mapRaw, String(parsed.matchedSetId || "").trim()) : null;
        if(res){
          names = res.names; mapOut = res.map;
          autoSetFish = res.names.map(n => n.toLowerCase()); autoMap = res.map; clearedFish.clear();
        }
        if(mapOut){ document.getElementById("mapName").value = mapOut; refreshMapSetSuggestions(); }
        if(names.length){
          for(let k=1;k<=4;k++) document.getElementById("fish"+k).value = names[k-1] || "";
        }
      }

      // Sanity check: trophy counts in this game never realistically reach
      // 4 digits. If the AI still grabbed the pink gem/currency number
      // instead of the purple trophy number, it'll be way past this — so we
      // refuse to write it into the field rather than silently saving junk.
      const MAX_PLAUSIBLE_TROPHIES = 999;
      const isPlausibleTrophies = (v) => {
        const n = Number(String(v).replace(/[,.\s]/g, ""));
        return !isNaN(n) && n <= MAX_PLAUSIBLE_TROPHIES;
      };
      // A real clan name is short and has no long digit runs (IDs, group
      // numbers, member counts). If it looks like that, the AI likely
      // grabbed a description/bio box instead of the actual name.
      const isPlausibleClanName = (name) => {
        if (!name) return false;
        const trimmed = name.trim();
        if (trimmed.length > 30) return false;
        if (/\d{5,}/.test(trimmed)) return false;
        return true;
      };
      let rejectedTrophies = false;
      let rejectedName = false;

      if(parsed.ourTrophies != null && parsed.ourTrophies !== "") {
        if(isPlausibleTrophies(parsed.ourTrophies)) {
          document.getElementById("ourTrophies").value = parsed.ourTrophies;
          {
            const nm = String(parsed.ourLeagueName || "").trim().toLowerCase(), opt = [...document.getElementById("ourLeague").options].find(o => o.value.toLowerCase() === nm);
            document.getElementById("ourLeague").value = opt ? opt.value : determineLeagueByTrophies(parsed.ourTrophies);
          }
        } else {
          rejectedTrophies = true;
        }
      }
      if(parsed.ourPosition != null && parsed.ourPosition !== "") {
        document.getElementById("ourPosition").value = parsed.ourPosition;
      }
      if(parsed.opponentName) {
        let oppName = parsed.opponentName.trim();
        if(isPlausibleClanName(oppName)) {
          const latin = (parsed.opponentNameLatin || "").trim();
          if(latin && latin.toLowerCase() !== oppName.toLowerCase()) {
            oppName = `${oppName} (${latin})`;
          }
          // same-name clans: append the logo colour -> "NiceClan (White)"
          const cols = ambiguousColors(oppName);
          if(cols){
            const base = baseClanName(oppName);
            let col = "";
            statusEl.textContent = `Checking the logo colour of ${base}...`;
            try{
              col = await detectLogoColor(files, base, cols, { signal, onStatus: (msg) => { if(sess === aiSessionId) statusEl.textContent = msg; } });
            }catch(e){
              if(e.name === "AbortError") throw e;
              console.warn("logo colour check failed:", e);
            }
            if(sess !== aiSessionId) return;
            if(!col){
              // keep a colour already in the field (e.g. from an earlier screenshot of the clan card)
              const cur = document.getElementById("opponentName").value.trim();
              const m = /\(([^)]*)\)\s*$/.exec(cur);
              if(m && clanKey(cur) === clanKey(base)) col = cols.find(c => c.toLowerCase() === m[1].trim().toLowerCase()) || "";
            }
            if(col) oppName = `${base} (${col})`;
            else { oppName = base; missingLogoColor = true; }
          }
          document.getElementById("opponentName").value = oppName;
        } else {
          rejectedName = true;
        }
      }
      if(parsed.oppTrophies != null && parsed.oppTrophies !== "") {
        if(isPlausibleTrophies(parsed.oppTrophies)) {
          document.getElementById("oppTrophies").value = parsed.oppTrophies;
          document.getElementById("oppLeague").value = determineLeagueByTrophies(parsed.oppTrophies);
        } else {
          rejectedTrophies = true;
        }
      }
      if(parsed.oppPosition != null && parsed.oppPosition !== "") {
        document.getElementById("oppPosition").value = parsed.oppPosition;
      }
      if(rejectedTrophies) anyRejectedTrophies = true;
      if(rejectedName) anyRejectedName = true;
    }
    
    const warnings = [];
    if(anyRejectedTrophies) warnings.push("implausible trophies number");
    if(anyRejectedName) warnings.push("implausible club name (looked like a description/ID, not a name)");
    if(missingLogoColor) warnings.push("logo colour of this same-name clan could not be read (add a screenshot showing the clan logo, or type e.g. \"NiceClan (White)\" manually)");
    statusEl.textContent = warnings.length
      ? `⚠️ Done, but AI returned ${warnings.join(" and ")} on at least one image — that field was left blank there, please check and enter it manually.`
      : "Done — data and leagues successfully synced!";
  } catch(err) {
    if(err.name === "AbortError" || sess !== aiSessionId) return;
    statusEl.textContent = "Error: " + err.message;
  } finally {
    if(sess === aiSessionId) setSaveButtonBusy(false);
  }
}

document.getElementById("beforeImgInput").addEventListener("change", async (e)=>{
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  await runBeforeOcr(files);
});

document.getElementById("beforeImgUrlBtn").addEventListener("click", async ()=>{
  const input = document.getElementById("beforeImgUrlInput");
  const statusEl = document.getElementById("beforeOcrStatus");
  const urls = parseUrlList(input.value);
  if(!urls.length) return;
  statusEl.textContent = `Fetching ${urls.length} image(s) from link(s)...`;
  try {
    const sess = aiSessionId;
    const blobs = await Promise.all(urls.map(urlToImageBlob));
    if(sess !== aiSessionId) return;
    input.value = "";
    await runBeforeOcr(blobs);
  } catch(err) {
    statusEl.textContent = "Error: " + err.message;
  }
});

// ---------------------------------------------------------
// AI — after fight image processing
// ---------------------------------------------------------
async function runAfterOcr(files) {
  if(!files.length) return;
  const statusEl = document.getElementById("afterOcrStatus");
  statusEl.textContent = `Analyzing ${files.length} image(s) with AI...`;
  const sess = aiSessionId;
  const signal = aiAbortController.signal;
  setSaveButtonBusy(true);

  try {
    { // single AI request for ALL result images
      statusEl.textContent = `Analyzing ${files.length} image(s) in one AI request...`;
      
      const knownPlayers = state.players.length
        ? `Known player names from this clan (use these EXACT spellings/capitalizations if a name in the image matches one of these, even approximately — do not "correct" or re-capitalize a name that's already on this list): ${state.players.join(", ")}.`
        : "";

      const prompt = `This is a clan-war result screenshot from a mobile game. The purple header shows two clans: OUR clan on the LEFT and the opponent on the RIGHT, with a big total score under each (e.g. "8 290" and "0"). Below it, the LEFT column lists OUR clan's players; the right column is the opponent's (often empty).
      ${knownPlayers}

      You may receive SEVERAL screenshots of the SAME result screen in this one request (e.g. the player list scrolled to different positions, so they can overlap). Combine them into ONE single JSON object: the final scores once, and "rows" = the union of all players visible across ALL images, without duplicates (the same rank/player appearing in two images is ONE row).

      Rules:
      - "ourFinalScore" = the big total under the LEFT clan; "theirFinalScore" = the big total under the RIGHT clan. Numbers may be grouped with a space ("8 290" means 8290) — return plain integers. If the opponent total is 0 (they did not play), return 0 — never null or empty.
      - Each player row has: a rank ("1.", "2.", …), a small level number next to the avatar (IGNORE it), a country flag (ignore), the player name, and the score followed by a round "P" coin icon. "score" is ONLY the number next to the P icon.
      - The FIRST row often shows a golden chest icon instead of a rank number — that row is rank 1.
      - The list may be cut off at the top or bottom. Only return rows you can read completely; never invent rows.
      - Only list players from the LEFT (our) column.

      Return EXCLUSIVELY a valid JSON object in this format (no markdown code fences):
      {
        "ourFinalScore": 1234,
        "theirFinalScore": 1000,
        "rows": [
          {"rank": 1, "name": "PlayerName", "score": 500}
        ]
      }`;
      
      const jsonStr = await callAiVision(files, prompt, {
        signal,
        expectJson: true,
        onStatus: (msg) => { if(sess === aiSessionId) statusEl.textContent = msg; }
      });
      if(sess !== aiSessionId) return; // day was closed/switched meanwhile
      const parsed = parseAiJson(jsonStr);

      // NOTE: 0 is a valid score (opponent didn't play), so don't use a
      // plain truthiness check here — only skip null/undefined/empty string.
      const hasScore = (v) => v !== null && v !== undefined && String(v).trim() !== "";
      const cleanScore = (v) => String(v).replace(/[\s,.]/g, "");
      // New screenshots OVERWRITE whatever is already in the final score fields.
      if(hasScore(parsed.ourFinalScore)){
        document.getElementById("ourFinalScore").value = cleanScore(parsed.ourFinalScore);
      }
      if(hasScore(parsed.theirFinalScore)){
        document.getElementById("theirFinalScore").value = cleanScore(parsed.theirFinalScore);
      }
      updateResultPreview();

      if(parsed.rows && Array.isArray(parsed.rows)){
        // New screenshots OVERWRITE existing players: a row is matched by rank first
        // (so a wrong/old name gets replaced), then by name; its name, rank and score
        // are all replaced with what the screenshot says. Rows the screenshot doesn't
        // cover (other ranks) are kept, so several uploads can be combined.
        const used = new Set();
        parsed.rows.forEach(r => {
          if(!r.name || r.rank == null) return;
          const rows = Array.from(document.querySelectorAll("#playerRows tr"));
          const rName = String(r.name).trim().toLowerCase();
          const sc = parseScoreVal(r.score);
          const match = rows.find(tr => !used.has(tr) && String(tr.querySelector(".rankInput").value).trim() === String(r.rank).trim())
                     || rows.find(tr => !used.has(tr) && tr.querySelector(".nameInput").value.trim().toLowerCase() === rName);

          if(match){
            used.add(match);
            match.querySelector(".rankInput").value = r.rank;
            match.querySelector(".nameInput").value = canonicalPlayerName(r.name);
            match.querySelector(".scoreInput").value = sc ?? "";
          } else {
            addPlayerRow(canonicalPlayerName(r.name), r.rank, sc ?? "");
            used.add(document.querySelector("#playerRows tr:last-child"));
          }
        });
      }
    }
    updateResultPreview(); // also refreshes the score check below the players table
    statusEl.textContent = "Done — AI processed all images in one request. Check the score verification below the players table.";
  } catch(err) {
    if(err.name === "AbortError" || sess !== aiSessionId) return;
    statusEl.textContent = "Error: " + err.message;
  } finally {
    if(sess === aiSessionId) setSaveButtonBusy(false);
  }
}

document.getElementById("afterImgInput").addEventListener("change", async (e)=>{
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  await runAfterOcr(files);
});

document.getElementById("afterImgUrlBtn").addEventListener("click", async ()=>{
  const input = document.getElementById("afterImgUrlInput");
  const statusEl = document.getElementById("afterOcrStatus");
  const urls = parseUrlList(input.value);
  if(!urls.length) return;
  statusEl.textContent = `Fetching ${urls.length} image(s) from link(s)...`;
  try {
    const sess = aiSessionId;
    const blobs = await Promise.all(urls.map(urlToImageBlob));
    if(sess !== aiSessionId) return;
    input.value = "";
    await runAfterOcr(blobs);
  } catch(err) {
    statusEl.textContent = "Error: " + err.message;
  }
});

// ---------------------------------------------------------
// Init
// ---------------------------------------------------------
setupDropZone("beforeDropZone", "beforeImgUrlInput", runBeforeOcr);
setupDropZone("afterDropZone", "afterImgUrlInput", runAfterOcr);

// ---------------------------------------------------------
// Admin login UI
// ---------------------------------------------------------
(function setupAuthUi(){
  const loginBtn = document.getElementById("loginBtn");
  const modal = document.getElementById("loginModal");
  const form = document.getElementById("loginForm");
  const msg = document.getElementById("loginMsg");
  const closeLogin = () => { modal.classList.add("hidden"); document.getElementById("loginPassword").value = ""; msg.textContent = ""; };
  document.getElementById("closeLogin").addEventListener("click", closeLogin);
  if(!sb){ loginBtn.style.display = "none"; return; }

  loginBtn.addEventListener("click", async ()=>{
    if(isAdmin){
      await sb.auth.signOut({ scope: 'local' });
      await refreshAdmin();
      return;
    }
    modal.classList.remove("hidden");
    document.getElementById("loginPassword").focus();
  });
  form.addEventListener("submit", async (e)=>{
    e.preventDefault();
    const email = ADMIN_EMAIL;
    const password = document.getElementById("loginPassword").value;
    msg.textContent = "Signing in…";
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if(error){ msg.textContent = /invalid login/i.test(error.message) ? "Wrong password." : error.message; return; }
    await refreshAdmin();
    if(!isAdmin){
      await sb.auth.signOut({ scope: 'local' });
      await refreshAdmin();
      msg.textContent = "This account is not an admin of the clan tracker.";
      return;
    }
    closeLogin();
  });
  // (don't await supabase calls directly inside this callback)
  sb.auth.onAuthStateChange(()=>{ setTimeout(refreshAdmin, 0); });
})();

renderAiSettings(); // (AI_PROVIDERS is defined further up, so this has to run here)
// Marks everyone with no fight in the last 30 days (or who never played) as "left clan".
// Shows the list first so idle-but-still-in-clan members can be spared by cancelling
// and un-ticking them afterwards.
document.getElementById("autoLeftBtn").addEventListener("click", ()=>{
  if(!isAdmin) return;
  const last = {};
  Object.entries(state.fights).forEach(([key, f])=>{
    Object.keys((f && f.playerRanks) || {}).forEach(n => { if(!last[n] || key > last[n]) last[n] = key; });
  });
  const lim = new Date(); lim.setDate(lim.getDate() - 30);
  const limKey = dateKey(lim.getFullYear(), lim.getMonth(), lim.getDate());
  const cand = state.players.filter(p => !hasLeft(p) && (!last[p] || last[p] < limKey)).sort((a,b)=> a.localeCompare(b));
  if(!cand.length){ alert("Everyone has played within the last 30 days (or is already marked as left)."); return; }
  if(!confirm(`Mark these ${cand.length} player(s) as "Left clan"?\n\n${cand.join(", ")}\n\n(They keep their old results. Members who are still in the clan but idle can be un-ticked afterwards in the list.)`)) return;
  state.leftPlayers = [...state.leftPlayers, ...cand];
  saveData();
  renderPlayersManageList();
  renderTables();
  if(sb){
    const clan = state.ourClanName, list = [...state.leftPlayers];
    bgSync(() => remoteSaveLeftPlayers(clan, list));
  }
});

// ---------------------------------------------------------
// ANALYTICS TAB
// Computed on the fly from state.fights of the active clan.
// Score-based sections need BOTH final scores. A "set" belongs to exactly
// one map (setKey = map + sorted fish). Rest months are left out unless the
// "Include rest months" switch is on.
// ---------------------------------------------------------
const anSort = {};
const anMonthsShort = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const anFmtN = n => (n == null || isNaN(n)) ? "—" : Math.round(n).toLocaleString("en-US").replace(/,/g, " ");
const anFmtSigned = n => (n == null || isNaN(n)) ? "—" : (n > 0 ? "+" : n < 0 ? "−" : "") + anFmtN(Math.abs(n));
const anPct = n => (n == null || isNaN(n)) ? "—" : Math.round(n) + "%";
const anFmtDate = d => d ? `${d.getDate()} ${anMonthsShort[d.getMonth()]} ${d.getFullYear()}` : "—";
const anEl = id => document.getElementById(id);

// allClans=true -> fights of EVERY clan in the store (each entry gets .clan); default = active clan only
function anCollectRaw(allClans){
  const out = [];
  const sources = allClans
    ? Object.keys(clanStore.clans).map(n => n === state.ourClanName
        ? [n, state.fights || {}, state.restMonths || []]
        : [n, clanStore.clans[n].fights || {}, clanStore.clans[n].restMonths || []])
    : [[state.ourClanName, state.fights || {}, state.restMonths || []]];
  sources.forEach(([clanName, fights, restList]) => {
  const rest = new Set(restList);
  Object.entries(fights).forEach(([key, f]) => {
    if(!f) return;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if(!m) return;
    const date = new Date(+m[1], +m[2] - 1, +m[3]);
    const our = parseScoreVal(f.ourFinalScore), their = parseScoreVal(f.theirFinalScore);
    const scored = our != null && their != null;
    const map = titleCase(f.mapName);
    const fish = (f.fishSet || []).map(titleCase).filter(Boolean)
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    out.push({
      clan: clanName,
      key, date, monthKey: key.slice(0, 7), isRest: rest.has(key.slice(0, 7)),
      scored, our, their,
      res: !scored ? null : our > their ? "WIN" : our < their ? "LOSS" : "DRAW",
      resAny: computeResult(f), // also covers fights that only have a manual WIN/LOSS (no scores)
      opp: (f.opponentName || "").trim(),
      map,
      setKey: fish.length ? map.toLowerCase() + "||" + fish.map(x => x.toLowerCase()).join("|") : "",
      setLabel: fish.join(" · "),
      trophies: parseScoreVal(f.ourTrophies),
      oppTrophies: parseScoreVal(f.oppTrophies),
      position: parseScoreVal(f.ourPosition),
      league: f.ourLeague || "",
      playerScores: f.playerScores || {},
      playerRanks: f.playerRanks || {}
    });
  });
  });
  out.sort((a, b) => a.date - b.date);
  return out;
}

function anStd(vals){
  const n = vals.length;
  if(n < 2) return null;
  const mean = vals.reduce((s, v) => s + v, 0) / n;
  return Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
}

function anAgg(list){
  const n = list.length;
  const cnt = r => list.filter(x => x.res === r).length;
  const w = cnt("WIN"), d = cnt("DRAW"), l = cnt("LOSS");
  const sumOur = list.reduce((s, x) => s + x.our, 0);
  const sumTheir = list.reduce((s, x) => s + x.their, 0);
  let best = null;
  list.forEach(x => { if(!best || x.our > best.our) best = x; });
  const ours = list.map(x => x.our);
  const std = anStd(ours);
  const avgOur = n ? sumOur / n : null;
  return {
    n, w, d, l,
    record: `${w}-${d}-${l}`,
    winPct: n ? w / n * 100 : null,
    avgOur,
    avgTheir: n ? sumTheir / n : null,
    avgMargin: n ? (sumOur - sumTheir) / n : null,
    best: best ? best.our : null,
    bestDate: best ? best.date : null,
    bestOpp: best ? best.opp : "",
    min: n ? Math.min(...ours) : null,
    std,
    cv: (std != null && avgOur) ? std / avgOur * 100 : null,
    last: n ? list[n - 1].date : null
  };
}

function anGroup(list, keyFn){
  const m = new Map();
  list.forEach(x => {
    const k = keyFn(x);
    if(!k) return;
    if(!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  });
  return m;
}

function anOpt(v, l){ return `<option value="${escapeHtml(v)}">${escapeHtml(l)}</option>`; }

// Generic sortable table. cols: {k, label, f?(row) -> text, cls?(row), left?}
function anTable(el, id, cols, rows, defKey, defDir, onRow){
  if(!rows.length){ el.innerHTML = '<p class="hint">No data yet.</p>'; return; }
  const st = anSort[id] || (anSort[id] = { key: defKey, dir: defDir });
  const sorted = [...rows].sort((a, b) => {
    const x = a[st.key], y = b[st.key];
    if(x == null && y == null) return 0;
    if(x == null) return 1;
    if(y == null) return -1;
    const c = (x instanceof Date && y instanceof Date) ? x - y
      : (typeof x === "number" && typeof y === "number") ? x - y
      : String(x).localeCompare(String(y));
    return st.dir === "asc" ? c : -c;
  });
  const arrow = k => st.key === k ? (st.dir === "asc" ? " ▲" : " ▼") : "";
  const head = cols.map(c => `<th data-k="${c.k}" class="${c.left ? "left" : ""}">${escapeHtml(c.label)}${arrow(c.k)}</th>`).join("");
  const body = sorted.map((r, i) => {
    const tds = cols.map(c => {
      const v = c.f ? c.f(r) : (r[c.k] == null || r[c.k] === "" ? "—" : r[c.k]);
      const clickable = !!c.onCell && (!c.cellOk || c.cellOk(r));
      const cls = (c.left ? "left " : "") + (c.wrap ? "wrap " : "") + (clickable ? "clickable-cell " : "") + (c.cls ? c.cls(r) : "");
      return `<td class="${cls}"${clickable ? ` data-ck="${c.k}" title="Open this fight"` : ""}>${escapeHtml(String(v))}</td>`;
    }).join("");
    return `<tr data-i="${i}" class="${onRow ? "clickable-row" : ""}">${tds}</tr>`;
  }).join("");
  el.innerHTML = `<div class="an-table-scroll"><table class="an-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  el.querySelectorAll("th[data-k]").forEach(th => th.addEventListener("click", () => {
    const k = th.dataset.k;
    st.dir = (st.key === k && st.dir === "desc") ? "asc" : "desc";
    st.key = k;
    anTable(el, id, cols, rows, defKey, defDir, onRow);
  }));
  if(onRow) el.querySelectorAll("tbody tr").forEach(tr => tr.addEventListener("click", () => onRow(sorted[Number(tr.dataset.i)])));
  el.querySelectorAll("td[data-ck]").forEach(td => td.addEventListener("click", ev => {
    ev.stopPropagation();
    const col = cols.find(c => c.k === td.dataset.ck);
    const row = sorted[Number(td.parentElement.dataset.i)];
    if(col && col.onCell && row) col.onCell(row);
  }));
}

// ---------------------------------------------------------
// PARTICIPATION CHECK (admin only)
// A player who did not catch all 4 fish of the set cannot have reached the
// minimum score: 300 per common, 400 per rare, 500 per epic fish.
// ---------------------------------------------------------
const PART_MIN_PER_FISH = { common: 300, rare: 400, epic: 500 };
function setMinScore(f){
  const C = window.FishCatalog;
  const fish = ((f && f.fishSet) || []).map(titleCase).filter(Boolean);
  if(!fish.length || !C || !C.ready()) return null; // set unknown -> cannot check
  return fish.reduce((sum, n) => sum + (PART_MIN_PER_FISH[C.rarityOf(n)] || PART_MIN_PER_FISH.common), 0);
}
// -> { min, score } when the player is below the minimum, otherwise null
function participationFlag(f, player){
  if(!f) return null;
  const min = setMinScore(f);
  const score = parseScoreVal((f.playerScores || {})[player]);
  if(min == null || score == null) return null;
  return score < min ? { min, score } : null;
}
// how many flagged fights the player has in the month of `key`, up to and including that fight
function participationMonthCount(fights, key, player){
  const ym = key.slice(0, 7);
  return Object.keys(fights || {}).filter(k => k.slice(0, 7) === ym && k <= key && participationFlag(fights[k], player)).length;
}

// ---------------------------------------------------------
// INCOMPLETE SETS LIST (admin only): players ranked by number of flagged fights,
// either for one month or since the player's first fight (all time).
// ---------------------------------------------------------
let incMode = "month";
let incSortKey = "incomplete";   // name | incomplete | absent | fought | pctAbsent | pctIncomplete
let incSortDir = "desc";
let incYear = today.getFullYear();
let incMonth = today.getMonth();

function incompleteStats(ym){ // ym = "YYYY-MM" or null for all time
  const fightKeys = getPlayerFightKeys();                    // player -> sorted keys of fights he fought
  const stats = {};
  const get = name => stats[name] || (stats[name] = { name, incomplete: 0, absent: 0, fought: 0, incDates: [], absDates: [] });
  Object.keys(state.fights || {}).sort().forEach(k => {
    if(ym && k.slice(0, 7) !== ym) return;
    const f = state.fights[k];
    const ranks = (f && f.playerRanks) || {};
    if(!Object.keys(ranks).length) return;                    // nobody entered -> fight not counted
    const names = new Set([...(state.players || []), ...Object.keys(ranks)]);
    names.forEach(p => {
      if(Object.prototype.hasOwnProperty.call(ranks, p)){
        const s = get(p);
        s.fought++;
        if(participationFlag(f, p)){ s.incomplete++; s.incDates.push(k); }
        return;
      }
      // not in this fight: absent only if he was a clan member at that time
      const keys = fightKeys[p];
      if(!keys || !keys.length || k < keys[0]) return;                       // not yet seen
      if(hasLeft(p) && k > keys[keys.length - 1]) return;                    // left after his last fight
      let prev = null, next = null;
      for(const x of keys){ if(x < k) prev = x; else if(x > k){ next = x; break; } }
      if(prev && next && keyToDays(next) - keyToDays(prev) >= AWAY_GAP_DAYS) return; // away, came back later
      const s = get(p);
      s.absent++; s.absDates.push(k);
    });
  });
  return Object.values(stats)
    .filter(s => s.incomplete > 0 || s.absent > 0)           // hide players with nothing to report
    .sort((x, y) => y.incomplete - x.incomplete || y.absent - x.absent || x.name.localeCompare(y.name));
}

function renderIncomplete(){
  const monthMode = incMode === "month";
  document.getElementById("incModeMonth").classList.toggle("active", monthMode);
  document.getElementById("incModeAll").classList.toggle("active", !monthMode);
  document.getElementById("incMonthNav").classList.toggle("hidden", !monthMode);
  document.getElementById("incMonthLabel").textContent = `${MONTHS[incMonth]} ${incYear}.`;
  const ym = monthMode ? `${incYear}-${String(incMonth + 1).padStart(2, "0")}` : null;
  const rows = incompleteStats(ym);
  const body = document.getElementById("incBody");
  if(!rows.length){
    body.innerHTML = `<p class="hint" style="text-align:left">No incomplete sets or absences ${monthMode ? "in this month" : "recorded"}. 🎉</p>`;
    return;
  }
  const dFmt = k => `${Number(k.slice(8, 10))}.${Number(k.slice(5, 7))}.`;
  const pct = (n, d) => d ? `${Math.round(100 * n / d)}%` : "–";
  const val = {
    name: r => r.name.toLowerCase(),
    incomplete: r => r.incomplete,
    absent: r => r.absent,
    fought: r => r.fought,
    pctAbsent: r => (r.fought + r.absent) ? r.absent / (r.fought + r.absent) : -1,
    pctIncomplete: r => r.fought ? r.incomplete / r.fought : -1
  }[incSortKey];
  const dir = incSortDir === "asc" ? 1 : -1;
  // rows arrive in default order (incomplete desc, absent desc, name); Array.sort is stable, so ties keep it
  rows.sort((x, y) => {
    const a = val(x), b = val(y);
    return (a < b ? -1 : a > b ? 1 : 0) * dir;
  });
  const th = (key, label, cls = "") => {
    const arrow = incSortKey === key ? (incSortDir === "asc" ? " ▲" : " ▼") : "";
    return `<th class="sortable ${cls}" data-sort="${key}">${label}${arrow}</th>`;
  };
  body.innerHTML = `<table class="inc-table"><thead><tr>
      ${th("name", "Player", "left")}${th("incomplete", "Incomplete")}${th("absent", "Absent")}${th("fought", "Fought")}${th("pctAbsent", "% absent")}${th("pctIncomplete", "% incomplete")}
    </tr></thead><tbody>` +
    rows.map(r => `<tr class="${hasLeft(r.name) ? "inc-left" : ""}">
      <td class="left">${escapeHtml(r.name)}${hasLeft(r.name) ? ' <span class="hint-inline">(left)</span>' : ""}</td>
      <td class="inc-n" title="${r.incDates.map(dFmt).join(", ")}">${r.incomplete}</td>
      <td class="inc-abs" title="${r.absDates.map(dFmt).join(", ")}">${r.absent}</td>
      <td>${r.fought}</td>
      <td>${pct(r.absent, r.fought + r.absent)}</td>
      <td>${pct(r.incomplete, r.fought)}</td>
    </tr>`).join("") + `</tbody></table>
    <p class="hint" style="text-align:left"><b>Fought</b> = fights with a placement. <b>Absent</b> = fights he missed while in the clan (not counted after leaving or during a 30+ day away period). <b>% absent</b> = absent / (fought + absent). <b>% incomplete</b> = incomplete / fought (score below the set minimum: 300 common / 400 rare / 500 epic per fish). Click a column header to sort, hover a number to see the dates.</p>`;
  body.querySelectorAll("th[data-sort]").forEach(h => h.addEventListener("click", () => {
    const key = h.dataset.sort;
    if(incSortKey === key) incSortDir = incSortDir === "asc" ? "desc" : "asc";
    else { incSortKey = key; incSortDir = key === "name" ? "asc" : "desc"; }
    renderIncomplete();
  }));
}

function openIncomplete(){
  if(!isAdmin) return;
  incYear = tableYear; incMonth = tableMonth;
  document.getElementById("incompleteModal").classList.remove("hidden");
  renderIncomplete();
}
function incShiftMonth(d){
  incMonth += d;
  if(incMonth < 0){ incMonth = 11; incYear--; }
  if(incMonth > 11){ incMonth = 0; incYear++; }
  renderIncomplete();
}
document.getElementById("incompleteBtn").addEventListener("click", openIncomplete);
document.getElementById("incompleteClose").addEventListener("click", () => document.getElementById("incompleteModal").classList.add("hidden"));
document.getElementById("incompleteModal").addEventListener("click", ev => { if(ev.target.id === "incompleteModal") ev.currentTarget.classList.add("hidden"); });
document.getElementById("incModeMonth").addEventListener("click", () => { incMode = "month"; renderIncomplete(); });
document.getElementById("incModeAll").addEventListener("click", () => { incMode = "all"; renderIncomplete(); });
document.getElementById("incPrev").addEventListener("click", () => incShiftMonth(-1));
document.getElementById("incNext").addEventListener("click", () => incShiftMonth(1));

// ---------------------------------------------------------
// PLAYER EFFECTIVENESS (admin only)
// Goal: find who consistently overperforms (e.g. in CD3) -> candidates for a move up.
// Only fights where the player actually fought have a placement; "top-5" = the
// placements that count towards the clan score.
//  - Fights / Absent / Part. %  : how often he shows up while being a member
//  - Top-5 %                    : top-5 finishes / fights fought (the core effectiveness number)
//  - Avg rank                   : average over the fights he fought (lower = better)
//  - Form (last 10)             : top-5 % over his last 10 fights (is he still good NOW?)
//  - Effectiveness              : Top-5 % smoothed with the clan average (k = 5 pseudo-fights),
//                                 so 3 lucky fights do not beat 40 solid ones.
// Rest months are skipped.
// ---------------------------------------------------------
let effPeriod = "all";      // "30" | "90" | "all"
let effMinFights = 10;
let effHideLeft = true;
let effSortKey = "eff";
let effSortDir = "desc";
const EFF_FORM_N = 10;
const EFF_PRIOR_K = 5;

function effStats(days){
  const fightKeys = getPlayerFightKeys();
  let cutoff = null;
  if(days){
    const d = new Date(); d.setDate(d.getDate() - days);
    cutoff = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  const rest = new Set(state.restMonths || []);
  const stats = {};
  const get = name => stats[name] || (stats[name] = { name, fought: 0, absent: 0, ranks: [], scores: [] });
  Object.keys(state.fights || {}).sort().forEach(k => {
    if(cutoff && k < cutoff) return;
    if(rest.has(k.slice(0, 7))) return;
    const f = state.fights[k];
    const ranks = (f && f.playerRanks) || {};
    if(!Object.keys(ranks).length) return;
    const names = new Set([...(state.players || []), ...Object.keys(ranks)]);
    names.forEach(p => {
      if(Object.prototype.hasOwnProperty.call(ranks, p)){
        const s = get(p);
        s.fought++;
        if(typeof ranks[p] === "number") s.ranks.push(ranks[p]);
        const sc = parseScoreVal((f.playerScores || {})[p]);
        if(sc != null) s.scores.push(sc);
        return;
      }
      // same "absent" rule as the Incomplete sets list
      const keys = fightKeys[p];
      if(!keys || !keys.length || k < keys[0]) return;
      if(hasLeft(p) && k > keys[keys.length - 1]) return;
      let prev = null, next = null;
      for(const x of keys){ if(x < k) prev = x; else if(x > k){ next = x; break; } }
      if(prev && next && keyToDays(next) - keyToDays(prev) >= AWAY_GAP_DAYS) return;
      get(p).absent++;
    });
  });
  const all = Object.values(stats);
  const totRanked = all.reduce((s, p) => s + p.ranks.length, 0);
  const totTop5 = all.reduce((s, p) => s + p.ranks.filter(r => r <= 5).length, 0);
  const prior = totRanked ? totTop5 / totRanked : 0;   // clan-wide top-5 rate
  return all.map(p => {
    const n = p.ranks.length;
    const top5 = p.ranks.filter(r => r <= 5).length;
    const form = p.ranks.slice(-EFF_FORM_N);
    return {
      name: p.name, fought: p.fought, absent: p.absent, n, top5,
      part: (p.fought + p.absent) ? p.fought / (p.fought + p.absent) : null,
      top5Pct: n ? top5 / n : null,
      avgRank: n ? p.ranks.reduce((a, b) => a + b, 0) / n : null,
      formPct: form.length ? form.filter(r => r <= 5).length / form.length : null,
      formN: form.length,
      avgScore: p.scores.length ? p.scores.reduce((a, b) => a + b, 0) / p.scores.length : null,
      eff: n ? (top5 + EFF_PRIOR_K * prior) / (n + EFF_PRIOR_K) : null
    };
  });
}

function renderEffectiveness(){
  document.querySelectorAll("#effModal [data-effp]").forEach(b => b.classList.toggle("active", b.dataset.effp === effPeriod));
  const days = effPeriod === "all" ? 0 : Number(effPeriod);
  const rows = effStats(days)
    .filter(r => r.n >= effMinFights && !(effHideLeft && hasLeft(r.name)));
  const body = document.getElementById("effBody");
  if(!rows.length){
    body.innerHTML = `<p class="hint" style="text-align:left">No players with at least ${effMinFights} fights in this period. Lower "Min. fights" or widen the period.</p>`;
    return;
  }
  const pct = v => v == null ? "–" : Math.round(v * 100) + "%";
  const val = {
    name: r => r.name.toLowerCase(), fought: r => r.fought, part: r => r.part == null ? -1 : r.part,
    top5Pct: r => r.top5Pct == null ? -1 : r.top5Pct,
    avgRank: r => r.avgRank == null ? 999 : r.avgRank,
    formPct: r => r.formPct == null ? -1 : r.formPct,
    avgScore: r => r.avgScore == null ? -1 : r.avgScore,
    eff: r => r.eff == null ? -1 : r.eff
  }[effSortKey];
  const dir = effSortDir === "asc" ? 1 : -1;
  rows.sort((x, y) => { const a = val(x), b = val(y); return (a < b ? -1 : a > b ? 1 : 0) * dir || x.name.localeCompare(y.name); });
  const th = (key, label, cls = "") => {
    const arrow = effSortKey === key ? (effSortDir === "asc" ? " ▲" : " ▼") : "";
    return `<th class="sortable ${cls}" data-sort="${key}">${label}${arrow}</th>`;
  };
  const cls = r => r.eff >= 0.6 ? "eff-high" : r.eff <= 0.25 ? "eff-low" : "";
  body.innerHTML = `<div class="an-table-scroll"><table class="inc-table eff-table"><thead><tr>
      ${th("name", "Player", "left")}${th("eff", "Effectiveness")}${th("top5Pct", "Top-5 %")}${th("avgRank", "Avg rank")}${th("formPct", `Form (last ${EFF_FORM_N})`)}${th("fought", "Fights")}${th("part", "Part. %")}${th("avgScore", "Avg score")}
    </tr></thead><tbody>` +
    rows.map(r => `<tr class="${hasLeft(r.name) ? "inc-left" : ""}">
      <td class="left">${escapeHtml(r.name)}${hasLeft(r.name) ? ' <span class="hint-inline">(left)</span>' : ""}</td>
      <td class="eff-val ${cls(r)}" title="${r.top5} top-5 in ${r.n} fights">${pct(r.eff)}</td>
      <td>${pct(r.top5Pct)} <span class="hint-inline">(${r.top5}/${r.n})</span></td>
      <td>${r.avgRank == null ? "–" : r.avgRank.toFixed(1)}</td>
      <td title="last ${r.formN} fights">${pct(r.formPct)}</td>
      <td>${r.fought}</td>
      <td title="absent ${r.absent}×">${pct(r.part)}</td>
      <td>${r.avgScore == null ? "–" : Math.round(r.avgScore).toLocaleString("en-US")}</td>
    </tr>`).join("") + `</tbody></table></div>
    <p class="hint" style="text-align:left"><b>Top-5 %</b> = top-5 finishes / fights he fought (only the top 5 count for the clan score) — the main number for "who consistently overperforms". <b>Avg rank</b> is averaged over fights he actually fought, so on its own it rewards players who show up rarely: read it together with Fights and Part. %. <b>Form</b> = top-5 % in his last ${EFF_FORM_N} fights (is he still strong now?). <b>Effectiveness</b> = Top-5 % pulled towards the clan average by ${EFF_PRIOR_K} pseudo-fights, so a few lucky fights can't beat a long solid record; green ≥ 60%, red ≤ 25%. <b>Part. %</b> = fought / (fought + absent). Rest months are ignored. Move-up candidates: high Effectiveness <i>and</i> high Form <i>and</i> high Part. %. Click a column header to sort.</p>`;
  body.querySelectorAll("th[data-sort]").forEach(h => h.addEventListener("click", () => {
    const key = h.dataset.sort;
    if(effSortKey === key) effSortDir = effSortDir === "asc" ? "desc" : "asc";
    else { effSortKey = key; effSortDir = (key === "name" || key === "avgRank") ? "asc" : "desc"; }
    renderEffectiveness();
  }));
}
function openEffectiveness(){
  if(!isAdmin) return;
  document.getElementById("effModal").classList.remove("hidden");
  renderEffectiveness();
}
document.getElementById("effBtn").addEventListener("click", openEffectiveness);
document.getElementById("effClose").addEventListener("click", () => document.getElementById("effModal").classList.add("hidden"));
document.getElementById("effModal").addEventListener("click", ev => { if(ev.target.id === "effModal") ev.currentTarget.classList.add("hidden"); });
document.querySelectorAll("#effModal [data-effp]").forEach(b => b.addEventListener("click", () => { effPeriod = b.dataset.effp; renderEffectiveness(); }));
document.getElementById("effMin").addEventListener("change", ev => { effMinFights = Number(ev.target.value); renderEffectiveness(); });
document.getElementById("effHideLeft").addEventListener("change", ev => { effHideLeft = ev.target.checked; renderEffectiveness(); });


// Editor: live red "!" next to each player's score input (admin only), based on the
// fish currently typed in the editor and the scores currently typed in the rows.
function updateParticipationMarks(){
  const rows = Array.from(document.querySelectorAll("#playerRows tr"));
  rows.forEach(tr => { const old = tr.querySelector(".part-warn"); if(old) old.remove(); });
  if(!isAdmin || !editorKey) return;
  const fishSet = [1,2,3,4].map(i => titleCase((document.getElementById("fish"+i) || {}).value)).filter(Boolean);
  const cur = { fishSet, playerScores: {} };
  rows.forEach(tr => { const n = tr.querySelector(".nameInput").value.trim(); if(n) cur.playerScores[n] = tr.querySelector(".scoreInput").value; });
  const ym = editorKey.slice(0, 7);
  rows.forEach(tr => {
    const name = tr.querySelector(".nameInput").value.trim();
    const flag = name ? participationFlag(cur, name) : null;
    if(!flag) return;
    const earlier = Object.keys(state.fights || {}).filter(k => k.slice(0, 7) === ym && k < editorKey && participationFlag(state.fights[k], name)).length;
    const tip = `Incomplete set: scored ${anFmtN(flag.score)}, minimum for this set is ${anFmtN(flag.min)} (300 per common, 400 per rare, 500 per epic fish). ` +
      `Flagged ${earlier + 1}× this month (incl. this fight).`;
    const span = document.createElement("span");
    span.className = "part-warn admin-only";
    span.title = tip;
    span.textContent = "!";
    tr.querySelector(".scoreInput").parentElement.appendChild(span);
  });
}

// open the day editor for a fight date (used by clickable dates in Analytics)
function anOpenFight(date, clan){
  if(!(date instanceof Date) || isNaN(date)) return;
  const y = date.getFullYear(), m = date.getMonth(), d = date.getDate();
  const ourName = (clan && clanStore.clans[clan]) ? clan : state.ourClanName;
  const fightsOf = ourName === state.ourClanName ? state.fights : clanStore.clans[ourName].fights;
  const f = (fightsOf || {})[dateKey(y, m, d)];
  if(!f) return;

  const val = v => (v == null || String(v).trim() === "") ? "—" : escapeHtml(String(v));
  const num = v => { const n = parseScoreVal(v); return n == null ? val(v) : escapeHtml(anFmtN(n)); };

  const res = computeResult(f);
  const score = res
    ? `<span class="badge ${res.toLowerCase()}">${res}</span> <span class="fv-score-nums">${num(f.ourFinalScore)} : ${num(f.theirFinalScore)}</span>`
    : '<span class="hint-inline">No final score saved</span>';

  const clanBox = (title, name, tr, pos, lg) =>
    `<div class="fv-col"><h4>${escapeHtml(title)}</h4>
      <div class="fv-name">${val(name)}</div>
      <div>Trophies: <b>${num(tr)}</b></div>
      <div>Position: <b>${pos == null || String(pos).trim() === "" ? "—" : "#" + escapeHtml(String(pos).replace(/^#/, ""))}</b></div>
      <div>League: <b>${val(lg)}</b></div></div>`;

  const fish = (f.fishSet || []).map(titleCase).filter(Boolean);
  const mapSet = (f.mapName || fish.length)
    ? `<div class="fv-section"><h4>Map &amp; Set</h4><div>Map: <b>${val(titleCase(f.mapName))}</b></div><div>Set: <b>${fish.length ? escapeHtml(fish.join(" · ")) : "—"}</b></div></div>`
    : "";

  const ranks = f.playerRanks || {}, scores = f.playerScores || {};
  const entries = Object.entries(ranks).sort((a, b) => (Number(a[1]) || 999) - (Number(b[1]) || 999));
  const board = entries.length
    ? `<div class="fv-section"><h4>Scoreboard</h4><table class="fv-table"><thead><tr><th>Rank</th><th>Player</th><th>Score</th></tr></thead><tbody>` +
      entries.map(([name, rank]) => {
        let warn = "";
        const flag = isAdmin ? participationFlag(f, name) : null; // admin only
        if(flag){
          const cnt = participationMonthCount(fightsOf, dateKey(y, m, d), name);
          const tip = `Incomplete set: scored ${anFmtN(flag.score)}, minimum for this set is ${anFmtN(flag.min)} (300 per common, 400 per rare, 500 per epic fish). ` +
            `Flagged ${cnt}× this month (incl. this fight).`;
          warn = ` <span class="part-warn admin-only" title="${escapeHtml(tip)}">!</span>`;
        }
        return `<tr class="${Number(rank) <= SCORE_COUNTING_PLAYERS ? "fv-top" : ""}"><td>${escapeHtml(String(rank))}</td><td class="left">${escapeHtml(name)}</td><td>${scores[name] == null ? "—" : num(scores[name])}${warn}</td></tr>`;
      }).join("") + `</tbody></table><p class="hint" style="text-align:left">Bold rows = top ${SCORE_COUNTING_PLAYERS}, the players that count towards the clan score.</p></div>`
    : '<div class="fv-section"><h4>Scoreboard</h4><p class="hint" style="text-align:left">No scoreboard saved for this day.</p></div>';

  document.getElementById("fvTitle").textContent = `${d}. ${MONTHS[m]} ${y}.`;
  document.getElementById("fvBody").innerHTML =
    `<div class="fv-result">${score}</div>
     <div class="fv-grid">${clanBox("Our Clan", ourName, f.ourTrophies, f.ourPosition, f.ourLeague)}${clanBox("Opponent", f.opponentName, f.oppTrophies, f.oppPosition, f.oppLeague)}</div>
     ${mapSet}${board}`;
  document.getElementById("fightViewModal").classList.remove("hidden");
}
function closeFightView(){ document.getElementById("fightViewModal").classList.add("hidden"); }
document.getElementById("fvClose").addEventListener("click", closeFightView);
document.getElementById("fightViewModal").addEventListener("click", ev => { if(ev.target.id === "fightViewModal") closeFightView(); });
document.addEventListener("keydown", ev => { if(ev.key === "Escape") closeFightView(); });

const anStatCols = (firstKey, firstLabel) => [
  { k: firstKey, label: firstLabel, left: true, wrap: firstKey === "set" },
  { k: "n", label: "Fights" },
  { k: "winPct", label: "W-D-L / Win %", f: r => `${r.record}  (${anPct(r.winPct)})` },
  { k: "avgOur", label: "Avg our", f: r => anFmtN(r.avgOur) },
  { k: "best", label: "Record", f: r => anFmtN(r.best) + (r.bestDate ? ` (${anFmtDate(r.bestDate)})` : ""), onCell: r => anOpenFight(r.bestDate), cellOk: r => !!r.bestDate },
  { k: "avgTheir", label: "Avg their", f: r => anFmtN(r.avgTheir) },
  { k: "avgMargin", label: "Avg margin", f: r => anFmtSigned(r.avgMargin), cls: r => r.avgMargin > 0 ? "pos" : r.avgMargin < 0 ? "neg" : "" }
];

// ---- filters -------------------------------------------------------------
function anFiltered(){
  const includeRest = anEl("anIncludeRest").checked;
  const raw = anCollectRaw();
  const restExcluded = includeRest ? 0 : raw.filter(x => x.isRest).length;
  const base = includeRest ? raw : raw.filter(x => !x.isRest);

  const period = anEl("anPeriod").value;
  const now = new Date();
  let from = null;
  if(period === "30" || period === "90") from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - Number(period));
  if(period === "month") from = new Date(now.getFullYear(), now.getMonth(), 1);
  const inPeriod = base.filter(x => !from || x.date >= from);
  const scoredPeriod = inPeriod.filter(x => x.scored);

  // map dropdown
  const mapSel = anEl("anMapFilter");
  const maps = [...new Set(scoredPeriod.map(x => x.map).filter(Boolean))].sort();
  const curMap = mapSel.value;
  mapSel.innerHTML = '<option value="">All maps</option>' + maps.map(m => anOpt(m, m)).join("");
  if(maps.includes(curMap)) mapSel.value = curMap;
  const mapF = mapSel.value;

  // set dropdown: only sets that belong to the selected map
  const setSel = anEl("anSetFilter");
  const sets = new Map();
  scoredPeriod.forEach(x => {
    if(x.setKey && (!mapF || x.map === mapF) && !sets.has(x.setKey)) sets.set(x.setKey, { label: x.setLabel, map: x.map });
  });
  const entries = [...sets.entries()].sort((a, b) => a[1].map.localeCompare(b[1].map) || a[1].label.localeCompare(b[1].label));
  const curSet = setSel.value;
  let html = '<option value="">All sets</option>';
  if(mapF){
    html += entries.map(([k, s]) => anOpt(k, s.label)).join("");
  } else {
    const byMap = anGroup(entries.map(([k, s]) => ({ k, s })), e => e.s.map || "(no map)");
    byMap.forEach((arr, mp) => {
      html += `<optgroup label="${escapeHtml(mp)}">` + arr.map(e => anOpt(e.k, e.s.label)).join("") + "</optgroup>";
    });
  }
  setSel.innerHTML = html;
  if(sets.has(curSet)) setSel.value = curSet;
  const setF = setSel.value;

  const list = scoredPeriod.filter(x => (!mapF || x.map === mapF) && (!setF || x.setKey === setF));
  const growth = inPeriod.filter(x => x.trophies != null || x.position != null);
  // Season-end standings (final place + trophies after the last fight) are real data points
  // for the trophy / position charts, but NOT fights: they are added here only.
  Object.entries(state.seasonEnds || {}).forEach(([key, se]) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if(!m || !se || se.checkpoint) return;
    const date = new Date(+m[1], +m[2] - 1, +m[3]);
    if(from && date < from) return;
    if(!includeRest && (state.restMonths || []).includes(key.slice(0, 7))) return;
    const trophies = parseScoreVal(se.trophies), position = parseScoreVal(se.place);
    if(trophies == null && position == null) return;
    growth.push({ date, key, monthKey: key.slice(0, 7), trophies, position, league: se.league || "", seasonEnd: true });
  });
  growth.sort((a, b) => a.date - b.date || (a.seasonEnd ? 1 : 0) - (b.seasonEnd ? 1 : 0));
  const draws = inPeriod.filter(x => x.map);
  return { list, growth, draws, scoredTotal: base.filter(x => x.scored).length, restExcluded };
}

// ---- cards ---------------------------------------------------------------
function anCards(list){
  const a = anAgg(list);
  let cur = { res: null, n: 0 }, bestWin = 0, run = 0;
  list.forEach(x => {
    run = x.res === "WIN" ? run + 1 : 0;
    bestWin = Math.max(bestWin, run);
    if(cur.res === x.res) cur.n++; else cur = { res: x.res, n: 1 };
  });
  const cards = [
    ["Fights", a.n, a.n ? `${a.record} (W-D-L)` : ""],
    ["Win rate", anPct(a.winPct), ""],
    ["Avg our score", anFmtN(a.avgOur), `their avg ${anFmtN(a.avgTheir)}`],
    ["Avg margin", anFmtSigned(a.avgMargin), ""],
    ["Our record score", anFmtN(a.best), a.bestDate ? `${anFmtDate(a.bestDate)}${a.bestOpp ? " vs " + a.bestOpp : ""}` : ""],
    ["Consistency", a.cv == null ? "—" : anPct(a.cv), a.std == null ? "needs 2+ fights" : `std dev ${anFmtN(a.std)} · lower = steadier`],
    ["Current streak", a.n ? `${cur.n} ${cur.res}` : "—", `longest win streak: ${bestWin}`]
  ];
  anEl("anCards").innerHTML = cards.map(([t, v, s]) =>
    `<div class="an-card"><div class="an-card-title">${escapeHtml(t)}</div><div class="an-card-val">${escapeHtml(String(v))}</div><div class="an-card-sub">${escapeHtml(s)}</div></div>`
  ).join("");
}

// ---- charts --------------------------------------------------------------
function anTrend(list){
  const el = anEl("anTrend");
  const data = list.slice(-40);
  if(data.length < 2){ el.innerHTML = '<p class="hint">Not enough fights for a trend.</p>'; return; }
  const W = 800, H = 230, pl = 52, pr = 12, pt = 12, pb = 28;
  const max = Math.max(...data.map(x => x.our), 1);
  const X = i => pl + (W - pl - pr) * i / (data.length - 1);
  const Y = v => pt + (H - pt - pb) * (1 - v / max);
  let grid = "";
  for(let g = 0; g <= 4; g++){
    const v = max * g / 4, y = Y(v);
    grid += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="#e3e6ea"/>` +
            `<text x="${pl - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="#888">${anFmtN(v)}</text>`;
  }
  const line = (k, c) => `<polyline fill="none" stroke="${c}" stroke-width="2" points="${data.map((x, i) => X(i).toFixed(1) + "," + Y(x[k]).toFixed(1)).join(" ")}"/>`;
  const dots = (k, c, label) => data.map((x, i) =>
    `<circle cx="${X(i).toFixed(1)}" cy="${Y(x[k]).toFixed(1)}" r="3.5" fill="${c}"><title>${escapeHtml(anFmtDate(x.date) + " — " + label + ": " + anFmtN(x[k]) + (x.opp ? " (vs " + x.opp + ")" : "") + " — " + x.res)}</title></circle>`).join("");
  const xl = [0, Math.floor((data.length - 1) / 2), data.length - 1]
    .map(i => `<text x="${X(i)}" y="${H - 8}" text-anchor="${i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}" font-size="11" fill="#888">${anFmtDate(data[i].date)}</text>`).join("");
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="an-svg">${grid}${line("our", "#7cb648")}${dots("our", "#7cb648", "Our score")}${xl}</svg>` +
    `<div class="an-legend"><span style="color:#7cb648">● Our score</span> <span class="hint-inline">(last ${data.length} fights)</span></div>`;
}

// Line chart on a real time axis. pts: [{date, y, tip}] ascending by date.
const AN_LEAGUES = ["Warm-up", "Novice", "Bronze", "Silver", "Gold"];
const AN_LEAGUE_COLORS = { "Warm-up": "#8a8f98", Novice: "#4f9d8f", Bronze: "#b0743a", Silver: "#7c8794", Gold: "#c9a21b" };
// Line chart on a time axis. pts: [{date, y, lines:[...tooltip lines]}] ascending by date.
// Long stretches without data (more than AN_GAP_DAYS between two points, e.g. rest months)
// are squeezed to a short fixed width, joined by a dashed line and an axis break mark.
// marks: { h: [{v, label, color}] horizontal lines, vl: [{t, label, color}] vertical lines (t = ms) }
const AN_GAP_DAYS = 4, AN_GAP_UNITS = 4;
function anTimeChart(el, pts, { invert = false, color = "#3d6fd6", fmt = anFmtN, marks = null, height = 210, yRange = null, yTicks = null, bands = null } = {}){
  if(pts.length < 2){ el.innerHTML = '<p class="hint">Not enough data points yet.</p>'; return; }
  const W = 800, H = height, pl = 52, pr = 12, pt = 12, pb = 28;
  const DAY = 86400000;
  // piecewise-linear "compressed" time axis
  const u = [0], isGap = [false];
  for(let i = 1; i < pts.length; i++){
    const dd = (pts[i].date - pts[i - 1].date) / DAY;
    const gap = dd > AN_GAP_DAYS;
    isGap.push(gap);
    u.push(u[i - 1] + (gap ? AN_GAP_UNITS : Math.max(dd, 0.5)));
  }
  const uTot = u[u.length - 1] || 1;
  const px = uu => pl + (W - pl - pr) * uu / uTot;
  const Xi = i => px(u[i]);
  const Xt = t => {
    if(t <= pts[0].date.getTime()) return Xi(0);
    for(let i = 1; i < pts.length; i++){
      const t1 = pts[i].date.getTime();
      if(t <= t1){
        if(isGap[i]) return Xi(i);
        const t0 = pts[i - 1].date.getTime();
        return px(u[i - 1] + (u[i] - u[i - 1]) * (t - t0) / ((t1 - t0) || 1));
      }
    }
    return Xi(pts.length - 1);
  };
  let lo = Math.min(...pts.map(p => p.y)), hi = Math.max(...pts.map(p => p.y));
  if(yRange){ lo = yRange[0]; hi = yRange[1]; }
  else {
    if(lo === hi){ lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  }
  const frac = v => (v - lo) / (hi - lo);
  const Y = v => pt + (H - pt - pb) * (invert ? frac(v) : 1 - frac(v));
  let grid = "";
  // league bands (background + name)
  (bands || []).forEach(b => {
    grid += `<rect x="${pl}" y="${Y(b.v1)}" width="${W - pl - pr}" height="${Y(b.v0) - Y(b.v1)}" fill="${b.color}" fill-opacity="0.13"/>` +
            `<line x1="${pl}" x2="${W - pr}" y1="${Y(b.v1)}" y2="${Y(b.v1)}" stroke="${b.color}" stroke-width="1.5"/>`;
  });
  if(yTicks){
    yTicks.forEach(t => {
      grid += `<line x1="${pl}" x2="${W - pr}" y1="${Y(t.v)}" y2="${Y(t.v)}" stroke="#e3e6ea" stroke-width="0.7"/>` +
              `<text x="${pl - 6}" y="${Y(t.v) + 4}" text-anchor="end" font-size="10" fill="#888">${escapeHtml(t.label)}</text>`;
    });
  } else {
    for(let g = 0; g <= 4; g++){
      const f = g / 4, y = pt + (H - pt - pb) * f;
      const v = invert ? lo + (hi - lo) * f : hi - (hi - lo) * f;
      grid += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="#e3e6ea"/>` +
              `<text x="${pl - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="#888">${fmt(v)}</text>`;
    }
  }
  const halo0 = 'stroke="#fff" stroke-width="3" paint-order="stroke" stroke-linejoin="round"';
  (bands || []).forEach(b => {
    grid += `<text x="${W - pr - 6}" y="${Y(b.v1) + 14}" text-anchor="end" font-size="12" font-weight="700" fill="${b.color}" ${halo0}>${escapeHtml(b.label)}</text>`;
  });
  // line: solid inside a stretch, dashed grey across a gap
  let poly = "", seg = [];
  const flush = () => { if(seg.length > 1) poly += `<polyline fill="none" stroke="${color}" stroke-width="2" points="${seg.join(" ")}"/>`; seg = []; };
  pts.forEach((p, i) => {
    const pt_ = Xi(i).toFixed(1) + "," + Y(p.y).toFixed(1);
    if(isGap[i]){
      flush();
      poly += `<line x1="${Xi(i - 1).toFixed(1)}" y1="${Y(pts[i - 1].y).toFixed(1)}" x2="${Xi(i).toFixed(1)}" y2="${Y(p.y).toFixed(1)}" stroke="#9aa1ab" stroke-width="1.5" stroke-dasharray="3 4"/>`;
    }
    seg.push(pt_);
  });
  flush();
  // final standing of a season (p.end) gets its own colour and a slightly bigger dot
  const dots = pts.map((p, i) => `<circle class="an-dot" data-r="${p.end ? 5.5 : 3.5}" cx="${Xi(i).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="${p.end ? 5.5 : 3.5}" fill="${p.end ? "#e8590c" : color}"${p.end ? ' stroke="#fff" stroke-width="1.5"' : ""}/>`).join("");
  const hits = pts.map((p, i) => `<circle class="an-hit" data-i="${i}" cx="${Xi(i).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="9" fill="transparent" style="cursor:pointer"/>`).join("");
  // axis break marks (//) in the middle of every gap
  let breaks = "";
  isGap.forEach((g, i) => {
    if(!g) return;
    const x = (Xi(i - 1) + Xi(i)) / 2, y = H - pb;
    breaks += `<rect x="${x - 4}" y="${y - 5}" width="8" height="10" fill="#fff"/>` +
      `<line x1="${x - 5}" y1="${y + 4}" x2="${x - 1}" y2="${y - 4}" stroke="#666" stroke-width="1.5"/>` +
      `<line x1="${x + 1}" y1="${y + 4}" x2="${x + 5}" y2="${y - 4}" stroke="#666" stroke-width="1.5"/>`;
  });
  // x labels: first, start of every new stretch, last — skipping ones that would overlap
  const want = [0]; isGap.forEach((g, i) => { if(g) want.push(i); });
  if(want.length === 1) want.push(Math.floor((pts.length - 1) / 2));
  want.push(pts.length - 1);
  const labelIdx = []; let lastX = -1e9;
  [...new Set(want)].sort((a, b) => a - b).forEach(i => {
    const x = Xi(i);
    if(x - lastX < 78 && i !== pts.length - 1) return;
    if(i === pts.length - 1 && labelIdx.length && x - lastX < 78) labelIdx.pop();
    labelIdx.push(i); lastX = x;
  });
  const xl = labelIdx.map(i => {
    const x = Xi(i), anchor = i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle";
    return `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="${anchor}" font-size="11" fill="#888">${anFmtDate(pts[i].date)}</text>`;
  }).join("");
  // league marks (labels get a white halo and are stacked so they don't overlap)
  const halo = 'stroke="#fff" stroke-width="3" paint-order="stroke" stroke-linejoin="round"';
  let mk = "";
  if(marks){
    (marks.h || []).forEach(m => {
      if(m.v < lo || m.v > hi) return;
      const y = Y(m.v);
      mk += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="${m.color}" stroke-width="1.5" stroke-dasharray="6 4"/>` +
            `<text x="${pl + 4}" y="${y - 4}" text-anchor="start" font-size="11" font-weight="700" fill="${m.color}" ${halo}>${escapeHtml(m.label)}</text>`;
    });
    const rows = [];
    [...(marks.vl || [])].map(m => Object.assign({ x: Xt(m.t) }, m)).sort((a, b) => a.x - b.x).forEach(m => {
      const w = m.label.length * 6.6 + 6, right = m.x > W - pr - w - 10;
      const x0 = right ? m.x - 4 - w : m.x + 4, x1 = x0 + w;
      let r = 0;
      while(r < rows.length && rows[r] > x0 - 2) r++;
      rows[r] = x1;
      mk += `<line x1="${m.x}" x2="${m.x}" y1="${pt}" y2="${H - pb}" stroke="${m.color}" stroke-width="1.5" stroke-dasharray="6 4"/>` +
            `<text x="${right ? m.x - 4 : m.x + 4}" y="${pt + 11 + r * 13}" text-anchor="${right ? "end" : "start"}" font-size="11" font-weight="700" fill="${m.color}" ${halo}>${escapeHtml(m.label)}</text>`;
    });
  }
  el.style.position = "relative";
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="an-svg">${grid}${mk}${poly}${dots}${breaks}${xl}${hits}</svg><div class="an-tip" style="display:none"></div>`;
  // hover tooltip
  const tip = el.querySelector(".an-tip"), dotEls = el.querySelectorAll(".an-dot");
  el.querySelectorAll(".an-hit").forEach(h => {
    const i = Number(h.dataset.i);
    h.addEventListener("mouseenter", () => {
      dotEls[i].setAttribute("r", "6");
      tip.innerHTML = pts[i].lines.map((l, k) => k === 0 ? `<b>${escapeHtml(l)}</b>` : escapeHtml(l)).join("<br>");
      tip.style.display = "block";
    });
    h.addEventListener("mousemove", e => {
      const r = el.getBoundingClientRect();
      let left = e.clientX - r.left + 14;
      if(left + tip.offsetWidth > r.width) left = e.clientX - r.left - tip.offsetWidth - 14;
      tip.style.left = Math.max(0, left) + "px";
      tip.style.top = Math.max(0, e.clientY - r.top - tip.offsetHeight - 10) + "px";
    });
    h.addEventListener("mouseleave", () => { dotEls[i].setAttribute("r", dotEls[i].dataset.r || "3.5"); tip.style.display = "none"; });
  });
}

// ---- range slider (from-to) under the growth charts ---------------------------
// The slider works on the distinct dates of the data points (so rest months / gaps do not
// take up slider space). The chosen range is remembered as timestamps (null = open end),
// so a re-render keeps it and a "to the end" selection keeps following new data.
let anGrowthLo = null, anGrowthHi = null;
function anGrowth(growth){
  let box = document.getElementById("anGrowthRange");
  if(!box){
    box = document.createElement("div"); box.id = "anGrowthRange";
    anEl("anGrowthPosition").insertAdjacentElement("afterend", box);
  }
  const ds = [...new Set(growth.map(x => x.date.getTime()))].sort((a, b) => a - b), n = ds.length;
  if(n < 4){ box.innerHTML = ""; anGrowthDraw(growth); return; }
  let lo = 0, hi = n - 1;
  if(anGrowthLo != null){ lo = ds.findIndex(t => t >= anGrowthLo); if(lo < 0) lo = n - 1; }
  if(anGrowthHi != null){ hi = -1; ds.forEach((t, k) => { if(t <= anGrowthHi) hi = k; }); if(hi < 0) hi = 0; }
  if(hi - lo < 1){ if(hi < n - 1) hi = lo + 1; else lo = hi - 1; }
  box.innerHTML = `<div class="an-range">
    <div class="an-range-top"><span id="anRangeLbl"></span><button type="button" class="an-range-btn" id="anRangeAll">Show all</button></div>
    <div class="an-range-track"><div class="an-range-bar"><div id="anRangeSel"></div></div>
      <input type="range" id="anRangeLo" min="0" max="${n - 1}" step="1" value="${lo}" aria-label="From">
      <input type="range" id="anRangeHi" min="0" max="${n - 1}" step="1" value="${hi}" aria-label="To"></div></div>`;
  const rLo = anEl("anRangeLo"), rHi = anEl("anRangeHi");
  const apply = () => {
    const a = +rLo.value, b = +rHi.value;
    anGrowthLo = a === 0 ? null : ds[a];
    anGrowthHi = b === n - 1 ? null : ds[b];
    const sel = anEl("anRangeSel");
    sel.style.left = (100 * a / (n - 1)) + "%"; sel.style.width = (100 * (b - a) / (n - 1)) + "%";
    const sub = growth.filter(x => { const t = x.date.getTime(); return t >= ds[a] && t <= ds[b]; });
    anEl("anRangeLbl").textContent = `${anFmtDate(new Date(ds[a]))} → ${anFmtDate(new Date(ds[b]))}  (${sub.length} of ${growth.length} points)`;
    anGrowthDraw(sub);
  };
  rLo.addEventListener("input", () => { if(+rLo.value > +rHi.value - 1) rLo.value = +rHi.value - 1; apply(); });
  rHi.addEventListener("input", () => { if(+rHi.value < +rLo.value + 1) rHi.value = +rLo.value + 1; apply(); });
  anEl("anRangeAll").addEventListener("click", () => { rLo.value = 0; rHi.value = n - 1; apply(); });
  apply();
}

function anGrowthDraw(growth){
  const longDate = d => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const mk = x => ({
    date: x.date, end: !!x.seasonEnd,
    lines: [longDate(x.date),
      x.trophies != null ? `Trophies: ${x.trophies}` : null,
      x.position != null ? `Position: #${x.position}` : null,
      x.league ? `League: ${x.league}` : null,
      x.seasonEnd ? "🏁 Season end (final standing)" : null].filter(Boolean)
  });
  const tro = growth.filter(x => x.trophies != null).map(x => Object.assign(mk(x), { y: x.trophies }));
  const lgIdx = l => AN_LEAGUES.findIndex(x => x.toLowerCase() === String(l || "").toLowerCase());
  const LEAGUE_MIN = { Novice: 20, Bronze: 50, Silver: 100, Gold: 200 };
  const hMarks = Object.entries(LEAGUE_MIN).map(([name, v]) => ({ v, label: name + " ▲ " + v, color: AN_LEAGUE_COLORS[name] }));
  anTimeChart(anEl("anGrowthTrophies"), tro, { color: "#7b4fc2", marks: { h: hMarks } });

  // Position chart: a position (#1..#N) is only comparable inside its own league, so the
  // chart is split into one band per league (higher league = higher band, #1 at the top
  // of each band). #4 in Gold therefore always plots above #1 in Silver.
  const pos = growth.filter(x => x.position != null).map(x => Object.assign(mk(x), { raw: x.position, li: lgIdx(x.league), y: x.position }));
  const posOk = pos.length >= 2 && pos.every(p => p.li >= 0);
  if(posOk){
    const minLi = Math.min(...pos.map(p => p.li)), maxLi = Math.max(...pos.map(p => p.li));
    // Every league band has the same height; its size N is the worst position
    // actually seen in THAT league (a lower bound of the real league size).
    const Nl = {};
    pos.forEach(p => { Nl[p.li] = Math.max(Nl[p.li] || 0, p.raw); });
    for(let li = minLi; li <= maxLi; li++) Nl[li] = Math.max(Nl[li] || 0, 5);
    pos.forEach(p => { p.y = (p.li - minLi) + (Nl[p.li] + 1 - p.raw) / (Nl[p.li] + 1); });
    const bands = [], yTicks = [];
    for(let li = minLi; li <= maxLi; li++){
      const N = Nl[li], base = li - minLi;
      bands.push({ v0: base, v1: base + 1, color: AN_LEAGUE_COLORS[AN_LEAGUES[li]], label: `${AN_LEAGUES[li]} (#1–#${N})` });
      const tickPos = [1]; for(let k = 5; k <= N; k += 5) tickPos.push(k); if(N - tickPos[tickPos.length - 1] >= 2) tickPos.push(N);
      tickPos.forEach(tp => yTicks.push({ v: base + (N + 1 - tp) / (N + 1), label: "#" + tp }));
    }
    anTimeChart(anEl("anGrowthPosition"), pos, { color: "#3d6fd6", height: 120 + 90 * (maxLi - minLi + 1), yRange: [0, maxLi - minLi + 1], yTicks, bands });
  } else {
    // league unknown for some points → fall back to the plain position chart
    anTimeChart(anEl("anGrowthPosition"), pos, { invert: true, color: "#3d6fd6", fmt: v => "#" + Math.max(1, Math.round(v)) });
  }
  const parts = [];
  if(tro.length){
    const first = tro[0], last = tro[tro.length - 1], peak = Math.max(...tro.map(p => p.y));
    parts.push(`Trophies: ${first.y} → ${last.y} (${anFmtSigned(last.y - first.y)}), peak ${peak}`);
  }
  if(pos.length){
    const first = pos[0], last = pos[pos.length - 1], bestPos = Math.min(...pos.map(p => p.raw));
    parts.push(`Position: #${first.raw} (${first.li >= 0 ? AN_LEAGUES[first.li] : "?"}) → #${last.raw} (${last.li >= 0 ? AN_LEAGUES[last.li] : "?"}), best #${bestPos}`);
  }
  anEl("anGrowthSummary").textContent = parts.join("  ·  ");
}

// ---- consistency -----------------------------------------------------------
function anConsistency(el, id, groups, nameFn, firstLabel, extraCol){
  const rows = [];
  groups.forEach(g => {
    if(g.length < 2) return;
    const a = anAgg(g);
    rows.push(Object.assign({ name: nameFn(g[0]), map: g[0].map }, a));
  });
  const cols = [{ k: "name", label: firstLabel, left: true, wrap: !!extraCol }];
  if(extraCol) cols.push({ k: "map", label: "Map", left: true });
  cols.push(
    { k: "n", label: "Fights" },
    { k: "avgOur", label: "Avg", f: r => anFmtN(r.avgOur) },
    { k: "min", label: "Lowest", f: r => anFmtN(r.min) },
    { k: "best", label: "Highest", f: r => anFmtN(r.best) },
    { k: "std", label: "Std dev", f: r => anFmtN(r.std) },
    { k: "cv", label: "Variation", f: r => anPct(r.cv) }
  );
  anTable(el, id, cols, rows, "cv", "asc");
}

// ---- players ---------------------------------------------------------------
let anPlayersList = [];
function anPlayers(list){
  anPlayersList = list;
  const m = new Map();
  list.forEach(x => {
    Object.entries(x.playerScores).forEach(([name, sc]) => {
      if(typeof sc !== "number") return;
      const p = m.get(name) || { name, scores: [], best: -1, bestDate: null, rankSum: 0, rankN: 0, top5: 0 };
      p.scores.push(sc);
      if(sc > p.best){ p.best = sc; p.bestDate = x.date; }
      const r = x.playerRanks[name];
      if(typeof r === "number"){ p.rankSum += r; p.rankN++; if(r <= 5) p.top5++; }
      m.set(name, p);
    });
  });
  const rows = [...m.values()].map(p => {
    const n = p.scores.length, avg = p.scores.reduce((s, v) => s + v, 0) / n, std = anStd(p.scores);
    return {
      name: p.name, n, avg, best: p.best, bestDate: p.bestDate,
      std, cv: (std != null && avg) ? std / avg * 100 : null,
      avgRank: p.rankN ? p.rankSum / p.rankN : null, top5: p.top5
    };
  });
  anTable(anEl("anPlayers"), "players", [
    { k: "name", label: "Player", left: true, cls: () => "an-player-name" },
    { k: "n", label: "Fights" },
    { k: "avg", label: "Avg score", f: r => anFmtN(r.avg) },
    { k: "best", label: "Best score", f: r => anFmtN(r.best) + (r.bestDate ? ` (${anFmtDate(r.bestDate)})` : ""), onCell: r => anOpenFight(r.bestDate), cellOk: r => !!r.bestDate },
    { k: "cv", label: "Variation", f: r => anPct(r.cv) },
    { k: "avgRank", label: "Avg rank", f: r => r.avgRank == null ? "—" : r.avgRank.toFixed(1) },
    { k: "top5", label: "Top-5 finishes" }
  ], rows, "avg", "desc");
}

// ---- hover chart: a player's placement over time ------------------------------------
function anPlayerSeries(name){
  const out = [];
  anPlayersList.forEach(x => {
    const r = x.playerRanks[name];
    if(typeof r !== "number") return;
    out.push({ date: x.date, rank: r, res: x.res });
  });
  return out;
}
let anPlayerTipW = 380;
function anPlayerChartHtml(name){
  const s = anPlayerSeries(name);
  anPlayerTipW = 380;
  const head = `<div class="pt-name">${escapeHtml(name)} — placement over time</div>`;
  if(s.length < 2) return head + `<div class="pt-note">${s.length ? "Only 1 fight" : "No fights"} in this view — not enough for a chart.</div>`;
  const n = s.length;
  const W = Math.min(window.innerWidth - 40, Math.max(380, Math.min(1000, 70 + n * 12)));
  const H = 190, pl = 34, pr = 10, pt = 10, pb = 24;
  anPlayerTipW = W + 24;
  const maxR = Math.max(...s.map(p => p.rank));
  const lo = 0.7, hi = Math.max(maxR, 5) + 0.3;
  const Y = v => pt + (H - pt - pb) * (v - lo) / (hi - lo);
  const X = i => pl + (W - pl - pr) * i / (s.length - 1);
  const step = hi <= 11 ? 1 : hi <= 21 ? 5 : 10;
  const ticks = [1];
  for(let v = step; v <= Math.max(maxR, 5); v += step) if(v > 1) ticks.push(v);
  let grid = `<rect x="${pl}" y="${pt}" width="${W - pl - pr}" height="${Y(5.5) - pt}" fill="#7cb648" fill-opacity="0.12"/>` +
             `<text x="${W - pr - 4}" y="${pt + 11}" text-anchor="end" font-size="10" fill="#5a8a2c">top 5 (counts)</text>`;
  ticks.forEach(v => {
    grid += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e3e6ea" stroke-width="0.7"/>` +
            `<text x="${pl - 6}" y="${Y(v) + 3.5}" text-anchor="end" font-size="10" fill="#888">#${v}</text>`;
  });
  const col = r => r === "WIN" ? "#7cb648" : r === "LOSS" ? "#e08b3a" : r === "DRAW" ? "#9aa1ab" : "#3d6fd6";
  const smooth = n >= 8;
  const line = `<polyline fill="none" stroke="#3d6fd6" stroke-opacity="${smooth ? 0.4 : 1}" stroke-width="${smooth ? 1.2 : 1.8}" points="${s.map((p, i) => X(i).toFixed(1) + "," + Y(p.rank).toFixed(1)).join(" ")}"/>`;
  const MA = 5;
  const ma = smooth
    ? `<polyline fill="none" stroke="#1f3f8f" stroke-width="2.6" stroke-linejoin="round" points="${s.map((p, i) => {
        const w = s.slice(Math.max(0, i - MA + 1), i + 1);
        return X(i).toFixed(1) + "," + Y(w.reduce((a, q) => a + q.rank, 0) / w.length).toFixed(1);
      }).join(" ")}"/>`
    : "";
  const dr = n > 60 ? 2.2 : n > 30 ? 2.8 : 3.6;
  const dots = s.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.rank).toFixed(1)}" r="${dr}" fill="${col(p.res)}" stroke="#fff" stroke-width="0.8"/>`).join("");
  const xl = `<text x="${pl}" y="${H - 7}" text-anchor="start" font-size="10" fill="#888">${anFmtDate(s[0].date)}</text>` +
             `<text x="${W - pr}" y="${H - 7}" text-anchor="end" font-size="10" fill="#888">${anFmtDate(s[s.length - 1].date)}</text>`;
  const avg = s.reduce((a, p) => a + p.rank, 0) / s.length;
  const best = Math.min(...s.map(p => p.rank));
  return head +
    `<div class="pt-meta">${s.length} fights · avg rank ${avg.toFixed(1)} · best #${best} · latest #${s[s.length - 1].rank}</div>` +
    `<svg viewBox="0 0 ${W} ${H}" class="pt-svg">${grid}${line}${dots}${ma}${xl}</svg>` +
    `<div class="pt-note">#1 is at the top. One dot per fight (evenly spaced); dot colour = fight result (green win, orange loss, grey draw).${smooth ? ` Dark line = average of the last ${MA} fights.` : ""} Follows the filters above.</div>`;
}
(function(){
  const box = anEl("anPlayers");
  if(!box) return;
  let tip = null, cur = null;
  const getTip = () => {
    if(!tip){ tip = document.createElement("div"); tip.className = "an-player-tip"; document.body.appendChild(tip); }
    return tip;
  };
  const place = ev => {
    const t = getTip(), w = t.offsetWidth, h = t.offsetHeight;
    let left = ev.clientX + 16;
    if(left + w > window.innerWidth - 8) left = ev.clientX - w - 16;
    let top = ev.clientY - h / 2;
    top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
    t.style.left = Math.max(8, left) + "px";
    t.style.top = top + "px";
  };
  const hide = () => { cur = null; if(tip) tip.style.display = "none"; };
  box.addEventListener("mouseover", ev => {
    const td = ev.target.closest("td.an-player-name");
    if(!td || td === cur) return;
    cur = td;
    const t = getTip();
    t.innerHTML = anPlayerChartHtml(td.textContent.trim());
    t.style.width = anPlayerTipW + "px";
    t.style.display = "block";
    place(ev);
  });
  box.addEventListener("mousemove", ev => { if(cur) place(ev); });
  box.addEventListener("mouseout", ev => { if(ev.target.closest("td.an-player-name")) hide(); });
  window.addEventListener("scroll", hide, true);
})();

// ---- opponents / head-to-head -----------------------------------------------
function anOpponents(list){
  const groups = anGroup(list.filter(x => x.opp), x => x.opp.toLowerCase());
  const rows = [...groups.values()].map(g => Object.assign({ opponent: g[0].opp }, anAgg(g)));
  const cols = anStatCols("opponent", "Opponent");
  cols.push({ k: "last", label: "Last fight", f: r => anFmtDate(r.last), onCell: r => anOpenFight(r.last), cellOk: r => !!r.last });
  anTable(anEl("anOpponents"), "opponents", cols, rows, "n", "desc", r => {
    anEl("anOppSelect").value = r.opponent.toLowerCase();
    anH2H(list);
  });
  const sel = anEl("anOppSelect");
  const cur = sel.value;
  const opts = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[1][0].opp.localeCompare(b[1][0].opp));
  sel.innerHTML = '<option value="">— pick an opponent —</option>' +
    opts.map(([k, g]) => anOpt(k, `${g[0].opp} (${g.length})`)).join("");
  if(groups.has(cur)) sel.value = cur;
  anH2H(list);
}

function anH2H(list){
  const key = anEl("anOppSelect").value;
  const box = anEl("anH2H");
  if(!key){ box.innerHTML = '<p class="hint">Pick an opponent above (or click a row in the table) to see all fights against them.</p>'; return; }
  const fights = list.filter(x => x.opp.toLowerCase() === key);
  const a = anAgg(fights);
  const summary = `<p class="an-summary"><b>${escapeHtml(fights[0] ? fights[0].opp : "")}</b>: ${a.n} fight(s), record ${a.record} (${anPct(a.winPct)} wins) · avg ${anFmtN(a.avgOur)} vs ${anFmtN(a.avgTheir)} · our best ${anFmtN(a.best)}</p>`;
  box.innerHTML = summary + '<div id="anH2HTable"></div>';
  const rows = fights.map(x => ({ date: x.date, map: x.map, set: x.setLabel, our: x.our, their: x.their, res: x.res, margin: x.our - x.their }));
  anTable(anEl("anH2HTable"), "h2h", [
    { k: "date", label: "Date", f: r => anFmtDate(r.date), left: true, onCell: r => anOpenFight(r.date), cellOk: r => !!r.date },
    { k: "map", label: "Map", left: true },
    { k: "set", label: "Set", left: true, wrap: true },
    { k: "our", label: "Our score", f: r => anFmtN(r.our) },
    { k: "their", label: "Their score", f: r => anFmtN(r.their) },
    { k: "margin", label: "Margin", f: r => anFmtSigned(r.margin) },
    { k: "res", label: "Result", cls: r => r.res === "WIN" ? "pos" : r.res === "LOSS" ? "neg" : "" }
  ], rows, "date", "desc");
}

// ---- map / set draw randomness -----------------------------------------------
function anDraw(draws){
  const sum = anEl("anDrawSummary"), elMaps = anEl("anDrawMaps"), elSets = anEl("anDrawSets");
  if(!sum || !elMaps || !elSets) return;
  if(!draws.length){
    sum.textContent = "";
    elMaps.innerHTML = '<p class="hint">No fights with a map saved yet.</p>';
    elSets.innerHTML = "";
    return;
  }
  const total = draws.length;
  const mapCnt = new Map();
  draws.forEach(x => mapCnt.set(x.map, (mapCnt.get(x.map) || 0) + 1));

  // consecutive days only (a missing day breaks the chain)
  let pairs = 0, repeats = 0;
  const after = new Map(); // map -> { w, l }
  for(let i = 1; i < draws.length; i++){
    const a = draws[i - 1], b = draws[i];
    if(Math.round((b.date - a.date) / 864e5) !== 1) continue;
    pairs++;
    if(a.map === b.map) repeats++;
    if(a.res === "WIN" || a.res === "LOSS"){
      const o = after.get(b.map) || { w: 0, l: 0 };
      if(a.res === "WIN") o.w++; else o.l++;
      after.set(b.map, o);
    }
  }
  const expRepeat = [...mapCnt.values()].reduce((s, c) => s + (c / total) ** 2, 0) * 100;
  sum.textContent =
    `${total} fight(s) with a map · ${mapCnt.size} different map(s) seen. ` +
    (pairs
      ? `Same map two days in a row: ${repeats} of ${pairs} (${anPct(repeats / pairs * 100)}). If maps were drawn independently with these frequencies you'd expect about ${anPct(expRepeat)}.`
      : "Not enough consecutive days to check repeats yet.");

  const mapRows = [...mapCnt.entries()].map(([map, n]) => {
    const o = after.get(map) || { w: 0, l: 0 };
    return { map, n, share: n / total * 100, afterWin: o.w, afterLoss: o.l };
  });
  anTable(elMaps, "drawMaps", [
    { k: "map", label: "Map", left: true },
    { k: "n", label: "Times drawn" },
    { k: "share", label: "Share", f: r => anPct(r.share) },
    { k: "afterWin", label: "Came after a win" },
    { k: "afterLoss", label: "Came after a loss" }
  ], mapRows, "n", "desc");

  const withSet = draws.filter(x => x.setKey);
  const mapTotals = new Map();
  withSet.forEach(x => mapTotals.set(x.map, (mapTotals.get(x.map) || 0) + 1));
  const setGroups = anGroup(withSet, x => x.setKey);
  const setRows = [...setGroups.values()].map(g => ({
    map: g[0].map, set: g[0].setLabel, n: g.length,
    share: g.length / mapTotals.get(g[0].map) * 100
  }));
  anTable(elSets, "drawSets", [
    { k: "map", label: "Map", left: true },
    { k: "set", label: "Set (4 fish)", left: true, wrap: true },
    { k: "n", label: "Times drawn" },
    { k: "share", label: "Share of map's draws", f: r => anPct(r.share) }
  ], setRows, "map", "asc");
}

// ---- main render ----------------------------------------------------------
function renderAnalytics(){
  if(!anEl("anCards")) return;
  const { list, growth, draws, scoredTotal, restExcluded } = anFiltered();
  anEl("anInfo").textContent =
    (scoredTotal ? `${list.length} of ${scoredTotal} completed fight(s) match the filters.` : "No completed fights yet — fights need both final scores.") +
    (restExcluded ? ` ${restExcluded} fight(s) in rest months are left out (switch above).` : "");
  window.donAnalytics?.();
  anCards(list);
  anTrend(list);
  anGrowth(growth);

  const withMap = list.filter(x => x.map);
  const mapGroups = anGroup(withMap, x => x.map);
  anTable(anEl("anMaps"), "maps", anStatCols("map", "Map"),
    [...mapGroups.entries()].map(([k, g]) => Object.assign({ map: k }, anAgg(g))), "n", "desc");

  const withSet = list.filter(x => x.setKey);
  const setGroups = anGroup(withSet, x => x.setKey);
  const setCols = anStatCols("set", "Set (4 fish)");
  setCols.splice(1, 0, { k: "map", label: "Map", left: true });
  anTable(anEl("anSets"), "sets", setCols,
    [...setGroups.values()].map(g => Object.assign({ set: g[0].setLabel, map: g[0].map }, anAgg(g))), "n", "desc");

  const missing = list.length - withSet.length;
  anEl("anMissing").textContent = missing > 0
    ? `${missing} fight(s) in this view have no map/set saved yet — they are left out of the Maps and Sets tables.` : "";

  anDraw(draws);
  anConsistency(anEl("anConsSets"), "consSets", setGroups, g => g.setLabel, "Set (4 fish)", true);
  anConsistency(anEl("anConsMaps"), "consMaps", mapGroups, g => g.map, "Map", false);

  anOpponents(list);
  anPlayers(list);
  if(window.recRender) window.recRender();
}
function renderAnalyticsIfActive(){
  const p = document.getElementById("tab-analytics");
  if(p && p.classList.contains("active")) renderAnalytics();
}
["anPeriod", "anMapFilter", "anSetFilter", "anIncludeRest"].forEach(id => anEl(id).addEventListener("change", renderAnalytics));
anEl("anOppSelect").addEventListener("change", () => anH2H(anFiltered().list));


renderCalendar();
renderTables();
renderPlayersManageList();

// Then: check the admin session and pull the real data from Supabase.
(async ()=>{
  await refreshAdmin();
  await loadFromRemote();
})();

// =====================================================================
// CLAN LOGO (picked + cropped in the browser, stored as a small JPEG data URL)
// =====================================================================
let newClanLogo = "";

function setLogoImg(img, src){
  if(!img) return;
  if(src){ img.src = src; img.classList.remove("hidden"); }
  else { img.removeAttribute("src"); img.classList.add("hidden"); }
}
function refreshClanLogoUI(){
  const logo = state.clanLogo;
  setLogoImg(document.getElementById("clanLogoPreview"), logo);
  setLogoImg(document.getElementById("brandLogo"), logo);
  const rm = document.getElementById("clanLogoRemoveBtn");
  if(rm) rm.classList.toggle("hidden", !logo);
  const emoji = document.getElementById("brandEmoji");
  if(emoji) emoji.classList.toggle("hidden", !!logo);
}
function refreshNewClanLogoUI(){
  setLogoImg(document.getElementById("newClanLogoPreview"), newClanLogo);
}

// Opens the file chooser, then the crop dialog. Resolves with a data URL, or null.
function pickClanLogo(){
  return new Promise(resolve => {
    const input = document.getElementById("logoFileInput");
    input.value = "";
    input.onchange = () => {
      const file = input.files && input.files[0];
      if(!file) return resolve(null);
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); openLogoCrop(img, resolve); };
      img.onerror = () => { URL.revokeObjectURL(url); alert("Couldn't read that image."); resolve(null); };
      img.src = url;
    };
    input.click();
  });
}

function openLogoCrop(img, done){
  const modal = document.getElementById("logoCropModal");
  const cv = document.getElementById("logoCropCanvas");
  const ctx = cv.getContext("2d");
  const zoomEl = document.getElementById("logoZoom");
  const S = cv.width, M = 6; // M = margin between canvas edge and the crop circle
  const base = S / Math.min(img.width, img.height);
  let z = 1, ox = 0, oy = 0;
  const dims = () => ({ w: img.width * base * z, h: img.height * base * z });
  const clamp = () => {
    const d = dims();
    ox = Math.min(0, Math.max(S - d.w, ox));
    oy = Math.min(0, Math.max(S - d.h, oy));
  };
  const draw = () => {
    clamp();
    const d = dims();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, S, S);
    ctx.drawImage(img, ox, oy, d.w, d.h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, S, S);
    ctx.arc(S / 2, S / 2, S / 2 - M, 0, Math.PI * 2, true);
    ctx.fillStyle = "rgba(0,0,0,.55)";
    ctx.fill("evenodd");
    ctx.restore();
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, S / 2 - M, 0, Math.PI * 2);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
  };
  // start top-aligned (the round badge is usually at the top, the name text below it)
  z = 1; zoomEl.value = "1";
  ox = (S - dims().w) / 2; oy = 0;
  draw();

  let drag = null;
  cv.onpointerdown = e => { drag = { x: e.clientX, y: e.clientY, ox, oy }; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = e => {
    if(!drag) return;
    const k = S / cv.getBoundingClientRect().width;
    ox = drag.ox + (e.clientX - drag.x) * k;
    oy = drag.oy + (e.clientY - drag.y) * k;
    draw();
  };
  cv.onpointerup = cv.onpointercancel = () => { drag = null; };
  zoomEl.oninput = () => {
    const cx = (S / 2 - ox) / (base * z), cy = (S / 2 - oy) / (base * z); // image point under the centre
    z = Number(zoomEl.value);
    ox = S / 2 - cx * base * z;
    oy = S / 2 - cy * base * z;
    draw();
  };
  const close = result => { modal.classList.add("hidden"); cv.onpointerdown = cv.onpointermove = cv.onpointerup = cv.onpointercancel = null; done(result); };
  document.getElementById("logoCropClose").onclick = () => close(null);
  document.getElementById("logoCropOk").onclick = () => {
    clamp();
    const d = dims(), OUT = 256, k = OUT / (S - 2 * M);
    const out = document.createElement("canvas");
    out.width = out.height = OUT;
    const c2 = out.getContext("2d");
    c2.fillStyle = "#fff";
    c2.fillRect(0, 0, OUT, OUT);
    c2.drawImage(img, (ox - M) * k, (oy - M) * k, d.w * k, d.h * k);
    close(out.toDataURL("image/jpeg", 0.88));
  };
  modal.classList.remove("hidden");
}

function applyLogoToSelectedClan(data){
  const clan = state.ourClanName;
  state.clanLogo = data;
  saveData();
  refreshClanLogoUI();
  bgSync(() => remoteSaveLogo(clan, data));
}
document.getElementById("clanLogoBtn").addEventListener("click", async () => {
  const data = await pickClanLogo();
  if(!data) return;
  applyLogoToSelectedClan(data);
});
document.getElementById("clanLogoRemoveBtn").addEventListener("click", () => {
  const clan = state.ourClanName;
  state.clanLogo = "";
  saveData();
  refreshClanLogoUI();
  bgSync(() => remoteSaveLogo(clan, ""));
});
// The "Logo" button next to the new-clan name box is context-aware:
//  - name box empty  -> the picked logo is applied straight to the selected (existing) clan
//  - name typed in   -> the logo is kept for the new clan and used when "+ Add Clan" is pressed
const newClanNameInputEl = document.getElementById("newClanNameInput");
const newClanLogoBtnEl = document.getElementById("newClanLogoBtn");
function refreshNewClanLogoBtnHint(){
  const creating = !!newClanNameInputEl.value.trim();
  newClanLogoBtnEl.title = creating
    ? "Pick a logo for the new clan you are adding"
    : "Pick a logo for the selected clan (type a new clan name first to set it for the new clan instead)";
}
newClanNameInputEl.addEventListener("input", refreshNewClanLogoBtnHint);
refreshNewClanLogoBtnHint();
newClanLogoBtnEl.addEventListener("click", async () => {
  const data = await pickClanLogo();
  if(!data) return;
  if(newClanNameInputEl.value.trim()){
    newClanLogo = data;
    refreshNewClanLogoUI();
  } else {
    applyLogoToSelectedClan(data);
  }
});
refreshClanLogoUI();

// =====================================================================
// MONTH RECAP — a shareable portrait PNG: clan numbers + friendly shout-outs.
// Shout-outs compare players with THEMSELVES or reward showing up; there is no
// leaderboard and nobody is ever listed as "worst".
// =====================================================================
const RECAP_ITEMS = [
  { k: "seasonend", label: "🏁 Season end rank & league" },
  { k: "avg", label: "Average clan score" },
  { k: "bigwin", label: "Biggest win" },
  { k: "closewin", label: "Closest win" },
  { k: "closeloss", label: "Closest loss" },
  { k: "best", label: "Best clan score" },
  { k: "streak", label: "Longest win streak" },
  { k: "trophies", label: "Trophies" },
  { k: "position", label: "League position" },
  { k: "map", label: "Most frequent map" },
  { k: "set", label: "Most frequent set" },
  { k: "toughest", label: "Toughest opponent" },
  { k: "players", label: "Players in action" },
  { k: "rising", label: "🌟 Rising Star" },
  { k: "iron", label: "🎣 Iron Angler" },
  { k: "fresh", label: "🐟 Fresh Fin" },
  { k: "levelup", label: "🆙 Level Up" },
  { k: "records", label: "🏆 New set records" }
];
const recapOff = new Set();
// Name of the "new level" shout-out — change the text here to rename it.
const RECAP_LEVELUP = { icon: "🆙", title: "LEVEL UP", desc: "reached a new level this month — congrats!" };
function recapLevelUpNames(key){
  const arr = (state.levelUps || {})[key];
  return Array.isArray(arr) ? [...arr].sort((a, b) => a.localeCompare(b)) : [];
}
function recapSetLevelUp(key, name, on){
  const n = String(name).toLowerCase();
  const rest = recapLevelUpNames(key).filter(x => String(x).toLowerCase() !== n);
  const next = Object.assign({}, state.levelUps);
  const list = on ? [...rest, name] : rest;
  if(list.length) next[key] = list; else delete next[key];
  state.levelUps = next;
  saveData();
  if(sb){
    const clan = state.ourClanName;
    bgSync(() => remoteSaveLevelUps(clan, next));
  }
}
let recapKey = "";
let recapFreshOff = new Set();   // Fresh Fin players the admin unticked (reset when the month changes)
let recapRecSel = null;          // ids of the picked records (max 3); null = default: the 3 with the biggest jump over the old record
const RECAP_MAX_RECORDS = 3;

function recapPrevKey(key){
  const [y, m] = key.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
function recapMonthName(key){
  const [y, m] = key.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
function recapMonthOptions(){
  const seen = new Set();
  anCollectRaw().forEach(x => { if(x.scored) seen.add(x.monthKey); });
  return [...seen].sort().reverse();
}
function recapNameList(arr, max){
  return arr.length <= max ? arr.join(", ") : arr.slice(0, max).join(", ") + ` +${arr.length - max} more`;
}
// per player: fights played and average score (only fights where a score was read)
function recapPlayerStats(list){
  const m = new Map();
  list.forEach(x => Object.keys(x.playerRanks || {}).forEach(name => {
    const o = m.get(name) || { n: 0, sum: 0, sc: 0 };
    o.n++;
    const s = parseScoreVal((x.playerScores || {})[name]);
    if(s != null){ o.sum += s; o.sc++; }
    m.set(name, o);
  }));
  return m;
}

function recapBuild(key){
  const all = anCollectRaw();
  const cur = all.filter(x => x.monthKey === key);
  const curS = cur.filter(x => x.scored);       // fights with both scores (averages, margins, best score...)
  const curR = cur.filter(x => x.resAny);       // fights with a result, incl. manual WIN/LOSS without scores (W-D-L, win %, streak)
  const prevKey = recapPrevKey(key);
  const prev = all.filter(x => x.monthKey === prevKey);
  const prevS = prev.filter(x => x.scored);
  const prevName = recapMonthName(prevKey).split(" ")[0];
  const fmtD = d => `${d.getDate()} ${anMonthsShort[d.getMonth()]}`;
  const vs = x => `${x.opp ? "vs " + x.opp : "vs opponent"} · ${fmtD(x.date)}`;
  const margin = x => Math.abs(x.our - x.their);
  const out = { key, name: recapMonthName(key), n: curR.length, isRest: !!(curR[0] && curR[0].isRest), tiles: [], awards: [] };
  { // season end standing that closes this month (a season end dated in the first 3 days of the next month counts too)
    const [yy, mm] = key.split("-").map(Number), nk = mm === 12 ? `${yy + 1}-01` : `${yy}-${String(mm + 1).padStart(2, "0")}`;
    const hit = Object.entries(state.seasonEnds || {})
      .filter(([k, v]) => v && !v.checkpoint && (v.place || v.trophies) && (k.slice(0, 7) === key || (k.slice(0, 7) === nk && +k.slice(8, 10) <= 3)))
      .sort((p, q) => p[0].localeCompare(q[0])).pop();
    if(hit) out.seasonEnd = { place: parseScoreVal(hit[1].place), trophies: parseScoreVal(hit[1].trophies), league: String(hit[1].league || "").trim() };
  }
  if(!curR.length) return out;
  out.w = curR.filter(x => x.resAny === "WIN").length;
  out.d = curR.filter(x => x.resAny === "DRAW").length;
  out.l = curR.filter(x => x.resAny === "LOSS").length;
  out.winPct = out.w / curR.length * 100;
  if(!curS.length) return out;                  // only manual results: no score-based tiles
  const tile = (k, label, value, sub, cls) => out.tiles.push({ k, label, value, sub: sub || "", cls: cls || "" });

  const wins = curS.filter(x => x.res === "WIN");
  const draws = curS.filter(x => x.res === "DRAW");
  const losses = curS.filter(x => x.res === "LOSS");

  // --- clan numbers ---
  const avg = curS.reduce((s, x) => s + x.our, 0) / curS.length;
  let avgSub = "";
  if(prevS.length){
    const pa = prevS.reduce((s, x) => s + x.our, 0) / prevS.length;
    if(pa > 0){
      const ch = (avg - pa) / pa * 100;
      avgSub = `${ch >= 0 ? "+" : "−"}${Math.abs(ch).toFixed(1)}% vs ${prevName}`;
    }
  }
  tile("avg", "AVERAGE CLAN SCORE", anFmtN(avg), avgSub);

  let big = null;
  if(wins.length){
    big = wins.reduce((a, b) => margin(b) > margin(a) ? b : a);
    tile("bigwin", "BIGGEST WIN", "+" + anFmtN(margin(big)), vs(big));
  }
  if(wins.length > 1){
    const cl = wins.reduce((a, b) => margin(b) < margin(a) ? b : a);
    if(cl !== big) tile("closewin", "CLOSEST WIN", "+" + anFmtN(margin(cl)), vs(cl));
  }
  if(losses.length){
    const cl = losses.reduce((a, b) => margin(b) < margin(a) ? b : a);
    tile("closeloss", "CLOSEST LOSS", "−" + anFmtN(margin(cl)), vs(cl));
  }
  const bestFight = curS.reduce((a, b) => b.our > a.our ? b : a);
  tile("best", "BEST CLAN SCORE", anFmtN(bestFight.our), vs(bestFight));

  let streak = { len: 0, from: null, to: null }, run = 0, from = null;
  curR.forEach(x => {
    if(x.resAny === "WIN"){
      if(run === 0) from = x;
      run++;
      if(run > streak.len) streak = { len: run, from, to: x };
    } else run = 0;
  });
  if(streak.len >= 2) tile("streak", "LONGEST WIN STREAK", `${streak.len} wins`, `${fmtD(streak.from.date)} – ${fmtD(streak.to.date)}`);

  // The season end standing (final place + trophies) closes the month, so it is the END value;
  // the last pre-fight is only used when no season end was entered.
  const se = out.seasonEnd || {};
  const tr = cur.filter(x => x.trophies != null);
  if(tr.length){
    const a = tr[0];
    const endT = se.trophies != null ? se.trophies : tr[tr.length - 1].trophies;
    if(tr.length >= 2 || se.trophies != null){
      tile("trophies", "TROPHIES", anFmtSigned(endT - a.trophies), `${anFmtN(a.trophies)} → ${anFmtN(endT)}`);
    }
  }
  const ps = cur.filter(x => x.position != null);
  if(ps.length){
    const a = ps[0], last = ps[ps.length - 1];
    const endP = se.place != null ? se.place : last.position;
    const endL = se.league || last.league;
    if(ps.length >= 2 || se.place != null){
      tile("position", "LEAGUE POSITION", `#${a.position} → #${endP}`, endL ? endL + " league" : "");
    }
  }

  const mapCnt = new Map();
  cur.forEach(x => { if(x.map) mapCnt.set(x.map, (mapCnt.get(x.map) || 0) + 1); });
  if(mapCnt.size){
    const [mn, c] = [...mapCnt.entries()].sort((a, b) => b[1] - a[1])[0];
    tile("map", "MOST FREQUENT MAP", mn, `${c} of ${cur.filter(x => x.map).length} fights`);
  }
  { // most frequent set (the 4 fish); ties are all shown (max 2 + "+N")
    const setCnt = new Map();
    cur.forEach(x => { if(x.setKey && x.setLabel){ const o = setCnt.get(x.setKey) || { label: x.setLabel, c: 0 }; o.c++; setCnt.set(x.setKey, o); } });
    if(setCnt.size){
      const top = Math.max(...[...setCnt.values()].map(o => o.c));
      const win = [...setCnt.values()].filter(o => o.c === top).map(o => o.label).sort();
      const val = win.slice(0, 2).join(" | ") + (win.length > 2 ? ` +${win.length - 2} more` : "");
      tile("set", "MOST FREQUENT SET", val, `${top} of ${cur.filter(x => x.setKey).length} fights${win.length > 1 ? " (tied)" : ""}`, "rc-tv-sm");
    }
  }
  const withOpp = curS.filter(x => x.opp);
  if(withOpp.length){
    const t = withOpp.reduce((a, b) => b.their > a.their ? b : a);
    tile("toughest", "TOUGHEST OPPONENT", t.opp, `${anFmtN(t.their)} vs our ${anFmtN(t.our)}`);
  }

  // --- players ---
  const stats = recapPlayerStats(cur);
  const perFight = cur.map(x => Object.keys(x.playerRanks || {}).length).filter(n => n > 0);
  if(stats.size && perFight.length){
    tile("players", "PLAYERS IN ACTION", String(stats.size), `avg ${(perFight.reduce((a, b) => a + b, 0) / perFight.length).toFixed(1)} per fight`);
  }

  // --- shout-outs ---
  const prevStats = recapPlayerStats(prev);
  let rising = null;
  stats.forEach((o, name) => {
    const p = prevStats.get(name);
    if(!p || o.n < 3 || p.n < 3 || o.sc < 3 || p.sc < 3) return;
    const ca = o.sum / o.sc, pa = p.sum / p.sc;
    if(pa <= 0) return;
    const ch = (ca - pa) / pa * 100;
    if(ch > 0 && (!rising || ch > rising.ch)) rising = { name, ch };
  });
  if(rising) out.awards.push({ k: "rising", icon: "🌟", title: "RISING STAR", who: rising.name, desc: `+${Math.round(rising.ch)}% average score vs ${prevName}` });

  let max = 0;
  stats.forEach(o => { if(o.n > max) max = o.n; });
  if(max >= 2){
    let winners = [...stats.entries()].filter(([, o]) => o.n === max).map(([nm]) => nm).sort();
    const others = winners.filter(nm => !rising || nm !== rising.name);
    if(others.length) winners = others; // keep the awards spread over different people
    out.awards.push({
      k: "iron", icon: "🎣", title: "IRON ANGLER", who: recapNameList(winners, 10),
      desc: winners.length > 1 ? `each fished ${max} of ${cur.length} fights` : `fished ${max} of ${cur.length} fights`
    });
  }

  const firstSeen = new Map();
  all.forEach(x => Object.keys(x.playerRanks || {}).forEach(nm => { if(!firstSeen.has(nm)) firstSeen.set(nm, x.monthKey); }));
  if(all.length && all[0].monthKey < key){ // otherwise everybody would look "new"
    const fresh = [...firstSeen.entries()].filter(([, mk]) => mk === key).map(([nm]) => nm).sort();
    out.freshAll = fresh;
    const shown = fresh.filter(nm => !recapFreshOff.has(nm));
    if(shown.length) out.awards.push({ k: "fresh", icon: "🐟", title: "FRESH FIN", who: recapNameList(shown, 16), desc: "new on the scoreboard this month — welcome aboard!" });
  }
  { // players who reached a new level this month (ticked by the admin in the picker); no ticks = no section
    const lu = recapLevelUpNames(key);
    if(lu.length) out.awards.push({ k: "levelup", icon: RECAP_LEVELUP.icon, title: RECAP_LEVELUP.title, who: recapNameList(lu, 16), desc: RECAP_LEVELUP.desc });
  }
  window.donRecapAwards?.(out, key);
  if(window.recNewRecordList){
    const cands = window.recNewRecordList(key);
    out.recCands = cands;
    const sel = recapRecSel ? cands.filter(c => recapRecSel.has(c.id)) : cands.slice(0, RECAP_MAX_RECORDS);
    const shownRec = sel.slice(0, RECAP_MAX_RECORDS);
    shownRec.forEach(c => out.awards.push(window.recRecordAward(c)));
    const moreRec = cands.length - shownRec.length;
    if(shownRec.length && moreRec > 0) out.awards[out.awards.length - 1].desc += ` · +${moreRec} more record(s)`;
  }
  return out;
}

function recapCardHtml(data){
  const esc = escapeHtml;
  const logo = state.clanLogo;
  const logoHtml = logo ? `<img class="rc-logo" src="${logo}" alt="">` : `<div class="rc-logo rc-logo-emoji">🎣</div>`;
  const tiles = data.tiles.filter(t => !recapOff.has(t.k));
  const awards = data.awards.filter(a => !recapOff.has(a.k));
  const rec = `${data.w}W` + (data.d ? ` · ${data.d}D` : "") + ` · ${data.l}L`;
  return `<div class="rc-card">
    <div class="rc-head">${logoHtml}
      <div class="rc-head-txt"><div class="rc-clan">${esc(state.ourClanName)}</div><div class="rc-month">Clan Wars · ${esc(data.name)}</div></div>
    </div>
    ${data.seasonEnd && !recapOff.has("seasonend") ? `<div class="rc-season"><div class="rc-se-l">🏁 SEASON END</div>${data.seasonEnd.place != null ? `<div class="rc-se-rank">#${esc(anFmtN(data.seasonEnd.place))}</div>` : ""}${data.seasonEnd.league ? `<div class="rc-se-league">${esc(data.seasonEnd.league)} league</div>` : ""}${data.seasonEnd.trophies != null ? `<div class="rc-se-tr">${esc(anFmtN(data.seasonEnd.trophies))} 🏆</div>` : ""}</div>` : ""}
    <div class="rc-record">
      <div class="rc-rec-big">${rec}</div>
      <div class="rc-rec-sub">${data.n} fights · ${Math.round(data.winPct)}% win rate</div>
    </div>
    ${tiles.length ? `<div class="rc-tiles">${tiles.map(t => `<div class="rc-tile"><div class="rc-tl">${esc(t.label)}</div><div class="rc-tv${t.cls ? " " + t.cls : ""}">${esc(t.value)}</div><div class="rc-ts">${esc(t.sub)}</div></div>`).join("")}</div>` : ""}
    ${awards.length ? `<div class="rc-section">Shout-outs</div>` + awards.map(a => `<div class="rc-award"><div class="rc-ico">${a.icon}</div><div class="rc-atxt"><div class="rc-atitle">${esc(a.title)}</div><div class="rc-awho${a.who.length > 90 ? " rc-awho-xs" : a.who.length > 38 ? " rc-awho-sm" : ""}">${esc(a.who)}</div><div class="rc-adesc">${esc(a.desc)}</div></div></div>`).join("") : ""}
    <div class="rc-foot">Every fight counts — thank you all! 🎣</div>
  </div>`;
}

function recapFit(){
  const wrap = document.getElementById("recapPreviewWrap");
  const card = document.querySelector("#recapCard .rc-card");
  if(!wrap || !card) { if(wrap) wrap.style.height = "0px"; return; }
  const s = wrap.clientWidth / card.offsetWidth;
  card.style.transformOrigin = "top left";
  card.style.transform = `scale(${s})`;
  wrap.style.height = Math.ceil(card.offsetHeight * s) + "px";
}

// "Choose who / which" lists under the toggles: Fresh Fin players + new set records
function recapRenderPickers(data){
  const box = document.getElementById("recapPickers");
  if(!box) return;
  const esc = escapeHtml;
  let html = "";
  if(data.freshAll && data.freshAll.length){
    html += `<div class="recap-pick"><div class="recap-pick-t">🐟 Fresh Fin — who to show</div>` +
      data.freshAll.map(nm => `<label class="recap-toggle"><input type="checkbox" data-fresh="${esc(nm)}" ${recapFreshOff.has(nm) ? "" : "checked"}> ${esc(nm)}</label>`).join("") + `</div>`;
  }
  { // everybody still in the clan + anyone already ticked for this month (even if they left since)
    const ticked = recapLevelUpNames(data.key);
    const names = state.players.filter(p => !hasLeft(p));
    ticked.forEach(t => { if(!names.some(x => x.toLowerCase() === t.toLowerCase())) names.push(t); });
    names.sort((a, b) => a.localeCompare(b));
    if(names.length){
      const on = new Set(ticked.map(x => x.toLowerCase()));
      html += `<div class="recap-pick"><div class="recap-pick-t">${RECAP_LEVELUP.icon} ${esc(RECAP_LEVELUP.title)} — who got a new level this month <span style="font-weight:400">· nobody ticked = no section on the picture</span></div>` +
        `<div class="recap-pick-grid">` +
        names.map(nm => `<label class="recap-toggle"><input type="checkbox" data-lvl="${esc(nm)}" ${on.has(nm.toLowerCase()) ? "checked" : ""}> ${esc(nm)}</label>`).join("") + `</div></div>`;
    }
  }
  if(data.recCands && data.recCands.length){
    const selIds = recapRecSel || new Set(data.recCands.slice(0, RECAP_MAX_RECORDS).map(c => c.id));
    const full = selIds.size >= RECAP_MAX_RECORDS;
    html += `<div class="recap-pick"><div class="recap-pick-t">🏆 New set records — pick up to ${RECAP_MAX_RECORDS} (${data.recCands.length} this month) <span style="font-weight:400">· default: the ${RECAP_MAX_RECORDS} with the biggest jump over the old record</span></div>` +
      data.recCands.map(c => {
        const on = selIds.has(c.id);
        return `<label class="recap-toggle"><input type="checkbox" data-rec="${esc(c.id)}" ${on ? "checked" : ""} ${!on && full ? "disabled" : ""}> ${esc(c.name)} · ${esc(anFmtN(c.score))} (+${esc(anFmtN(c.jump))}) — ${esc(c.set)}${c.scn ? " (" + esc(c.scn) + " OOS)" : ""}</label>`;
      }).join("") + `</div>`;
  }
  box.innerHTML = html;
  box.querySelectorAll("input[data-fresh]").forEach(cb => cb.addEventListener("change", () => {
    if(cb.checked) recapFreshOff.delete(cb.dataset.fresh); else recapFreshOff.add(cb.dataset.fresh);
    recapRender(true);
  }));
  box.querySelectorAll("input[data-lvl]").forEach(cb => cb.addEventListener("change", () => {
    recapSetLevelUp(data.key, cb.dataset.lvl, cb.checked);
    recapRender(true);
  }));
  box.querySelectorAll("input[data-rec]").forEach(cb => cb.addEventListener("change", () => {
    const cur = new Set(recapRecSel || data.recCands.slice(0, RECAP_MAX_RECORDS).map(c => c.id));
    if(cb.checked) cur.add(cb.dataset.rec); else cur.delete(cb.dataset.rec);
    recapRecSel = cur;
    recapRender(true);
  }));
}

function recapRender(keepPicks){
  const key = document.getElementById("recapMonth").value;
  if(keepPicks !== true && key !== recapKey){ recapFreshOff = new Set(); recapRecSel = null; } // new month -> fresh picks
  recapKey = key;
  const data = recapBuild(key);
  recapRenderPickers(data);
  const msg = document.getElementById("recapMsg");
  const dl = document.getElementById("recapDownload");
  const holder = document.getElementById("recapCard");
  if(!data.n){
    msg.textContent = "No finished fights in this month.";
    holder.innerHTML = "";
    dl.disabled = true;
    recapFit();
    return;
  }
  msg.textContent = data.isRest ? "Note: this month is marked as a rest month." : "";
  holder.innerHTML = recapCardHtml(data);
  dl.disabled = false;
  recapFit();
}

function openRecap(){
  const months = recapMonthOptions();
  if(!months.length){ alert("No finished fights yet."); return; }
  const sel = document.getElementById("recapMonth");
  sel.innerHTML = months.map(k => `<option value="${k}">${recapMonthName(k)}</option>`).join("");
  const wanted = `${tableYear}-${String(tableMonth + 1).padStart(2, "0")}`;
  sel.value = months.includes(wanted) ? wanted : months[0];
  const tg = document.getElementById("recapToggles");
  tg.innerHTML = RECAP_ITEMS.map(it => `<label class="recap-toggle"><input type="checkbox" data-k="${it.k}" ${recapOff.has(it.k) ? "" : "checked"}> ${it.label}</label>`).join("");
  tg.querySelectorAll("input").forEach(cb => cb.addEventListener("change", () => {
    if(cb.checked) recapOff.delete(cb.dataset.k); else recapOff.add(cb.dataset.k);
    recapRender();
  }));
  document.getElementById("recapModal").classList.remove("hidden");
  recapRender();
}

async function recapDownload(){
  const src = document.querySelector("#recapCard .rc-card");
  if(!src) return;
  const btn = document.getElementById("recapDownload");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Rendering…";
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-20000px;top:0;";
  const clone = src.cloneNode(true);
  clone.style.transform = "none";
  host.appendChild(clone);
  document.body.appendChild(host);
  try{
    const canvas = await html2canvas(clone, { backgroundColor: null, scale: 1, useCORS: true });
    const slug = state.ourClanName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "clan";
    const link = document.createElement("a");
    link.download = `${slug}-recap-${recapKey}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }catch(err){
    alert("PNG export failed: " + err.message);
  }finally{
    host.remove();
    btn.textContent = label;
    btn.disabled = false;
  }
}

document.getElementById("recapBtn").addEventListener("click", openRecap);
document.getElementById("recapClose").addEventListener("click", () => document.getElementById("recapModal").classList.add("hidden"));
document.getElementById("recapModal").addEventListener("click", ev => { if(ev.target.id === "recapModal") ev.currentTarget.classList.add("hidden"); });
document.getElementById("recapMonth").addEventListener("change", () => recapRender());
document.getElementById("recapDownload").addEventListener("click", recapDownload);
window.addEventListener("resize", recapFit);

// =====================================================================
// ALL CLANS RECAP — one portrait PNG with every clan: logo, final rank,
// trophies, W / D / L and win %. Rank + trophies come from the clan's
// season end entry that closes the chosen month; W/D/L from its fights.
// =====================================================================
const crOff = new Set();   // clan names the admin unticked
let crKey = "";

function crSeasonEnd(seasonEnds, key){
  const [yy, mm] = key.split("-").map(Number), nk = mm === 12 ? `${yy + 1}-01` : `${yy}-${String(mm + 1).padStart(2, "0")}`;
  const hit = Object.entries(seasonEnds || {})
    .filter(([k, v]) => v && !v.checkpoint && (v.place || v.trophies) && (k.slice(0, 7) === key || (k.slice(0, 7) === nk && +k.slice(8, 10) <= 3)))
    .sort((p, q) => p[0].localeCompare(q[0])).pop();
  if(!hit) return null;
  return { place: parseScoreVal(hit[1].place), trophies: parseScoreVal(hit[1].trophies), league: String(hit[1].league || "").trim() };
}
function crMonthOptions(){
  const seen = new Set();
  anCollectRaw(true).forEach(x => { if(x.resAny) seen.add(x.monthKey); });
  return [...seen].sort().reverse();
}
// Mid-month checkpoints ("📍") of one clan inside a month: [[dateKey, entry], ...]
function crClanCheckpoints(seasonEnds, key){
  return Object.entries(seasonEnds || {}).filter(([k, v]) => v && v.checkpoint && k.slice(0, 7) === key);
}
// every checkpoint date of the month, across all clans (for the "Snapshot" dropdown)
function crCheckpointDates(key){
  const set = new Set();
  Object.keys(clanStore.clans).forEach(n => {
    const c = clanStore.clans[n] || {};
    crClanCheckpoints(c.seasonEnds, key).forEach(([k]) => set.add(k));
  });
  return [...set].sort();
}
// the clan's checkpoint closest to the chosen date (clans may mark day 14 / 15 / 16), max 3 days away
function crCheckpointFor(seasonEnds, cpKey, fights){
  const day = k => +k.slice(8, 10);
  const hit = crClanCheckpoints(seasonEnds, cpKey.slice(0, 7))
    .map(([k, v]) => ({ k, v, dist: Math.abs(day(k) - day(cpKey)) }))
    .filter(x => x.dist <= 3).sort((p, q) => p.dist - q.dist)[0];
  const own = hit ? { place: parseScoreVal(hit.v.place), trophies: parseScoreVal(hit.v.trophies), league: String(hit.v.league || "").trim() } : null;
  // anything the saved checkpoint lacks (or the whole thing, for a clan that has none) = pre-fight of the next day
  if(own && own.place != null && own.trophies != null) return own;
  const st = standingFromNextPrefight(fights, hit ? hit.k : cpKey);
  if(!own) return st;
  if(!st) return (own.place != null || own.trophies != null) ? own : null;
  return { place: own.place != null ? own.place : st.place, trophies: own.trophies != null ? own.trophies : st.trophies, league: own.league || st.league };
}
function crBuild(key, cpKey){
  // cpKey = "" -> whole month + season end; "YYYY-MM-DD" -> only fights up to that day + the checkpoint standing
  const cpDay = cpKey ? +cpKey.slice(8, 10) : 0;
  const all = anCollectRaw(true).filter(x => x.monthKey === key && x.resAny && (!cpDay || +x.key.slice(8, 10) <= cpDay));
  const rows = Object.keys(clanStore.clans).map(name => {
    const c = clanStore.clans[name] || {};
    const fs = all.filter(x => x.clan === name);
    const w = fs.filter(x => x.resAny === "WIN").length, d = fs.filter(x => x.resAny === "DRAW").length, l = fs.filter(x => x.resAny === "LOSS").length;
    const sEnds = c.seasonEnds && typeof c.seasonEnds === "object" ? c.seasonEnds : {};
    const se = (cpKey ? crCheckpointFor(sEnds, cpKey, c.fights || {}) : crSeasonEnd(sEnds, key)) || {};
    return { name, logo: c.logo || "", n: fs.length, w, d, l, winPct: fs.length ? w / fs.length * 100 : null,
      place: se.place != null ? se.place : null, trophies: se.trophies != null ? se.trophies : null, league: se.league || "" };
  }).filter(r => r.n || r.place != null || r.trophies != null);
  rows.sort((x, y) => x.name.localeCompare(y.name));
  const cpLabel = cpKey ? `${+cpKey.slice(8, 10)}. ${MONTHS[+cpKey.slice(5, 7) - 1]}` : "";
  return { key, cpKey: cpKey || "", cpLabel, name: recapMonthName(key), rows };
}
const CR_LEAGUE_COLORS = { warmup: "#b4bac4", novice: "#5fd0bd", bronze: "#e39a5b", silver: "#d3dce6", gold: "#ffd23f" };
function crLeagueColor(lg){
  const k = String(lg || "").toLowerCase().replace(/[^a-z]/g, "");
  return CR_LEAGUE_COLORS[k] || "#e8f1ff";
}
function crCardHtml(data){
  const esc = escapeHtml;
  const rows = data.rows.filter(r => !crOff.has(r.name));
  const list = rows.map(r => {
    const logo = r.logo ? `<img class="cr-logo" src="${r.logo}" alt="">` : `<div class="cr-logo cr-logo-emoji">🎣</div>`;
    const rec = r.n ? `${r.w}W · ${r.d}D · ${r.l}L` : "—";
    const lg = r.league ? `<div class="cr-lg" style="color:${crLeagueColor(r.league)}">${esc(r.league)} league</div>` : "";
    return `<div class="cr-row">
      ${logo}
      <div class="cr-name"><div class="cr-cn">${esc(r.name)}</div></div>
      <div class="cr-col cr-col-rank"><div class="cr-cl">${data.cpKey ? "RANK" : "FINAL RANK"}</div><div class="cr-rk">${r.place != null ? "#" + esc(anFmtN(r.place)) : "—"}</div>${lg}</div>
      <div class="cr-col cr-col-tr"><div class="cr-cl">TROPHIES</div><div class="cr-cv">${r.trophies != null ? esc(anFmtN(r.trophies)) + " 🏆" : "—"}</div></div>
      <div class="cr-col cr-col-rec"><div class="cr-cl">W · D · L</div><div class="cr-cv">${rec}</div></div>
      <div class="cr-col cr-col-pct"><div class="cr-cl">WIN %</div><div class="cr-cv cr-cv-big">${r.winPct != null ? Math.round(r.winPct) + "%" : "—"}</div></div>
    </div>`;
  }).join("");
  return `<div class="rc-card cr-card">
    <div class="cr-title">Carp Diem family recap</div>
    <div class="cr-sub">${esc(data.name)}${data.cpKey ? ` · standing after ${esc(data.cpLabel)}` : ""}</div>
    <div class="cr-list">${list}</div>
  </div>`;
}
function crFit(){
  const wrap = document.getElementById("crPreviewWrap");
  const card = document.querySelector("#crCard .rc-card");
  if(!wrap || !card){ if(wrap) wrap.style.height = "0px"; return; }
  const s = wrap.clientWidth / card.offsetWidth;
  card.style.transformOrigin = "top left";
  card.style.transform = `scale(${s})`;
  wrap.style.height = Math.ceil(card.offsetHeight * s) + "px";
}
function crRender(keepPoint){
  const key = document.getElementById("crMonth").value;
  const ps = document.getElementById("crPoint");
  if(key !== crKey || keepPoint !== true){
    // (re)fill the snapshot dropdown when the month changes
    if(key !== crKey){
      const cps = crCheckpointDates(key);
      ps.innerHTML = `<option value="">Month end (final rank)</option>` + cps.map(k => `<option value="${k}">📍 ${+k.slice(8, 10)}. ${MONTHS[+k.slice(5, 7) - 1]} (checkpoint)</option>`).join("");
      ps.value = "";
    }
  }
  crKey = key;
  const cpKey = ps.value;
  document.getElementById("crPointWrap").classList.toggle("hidden", ps.options.length < 2);
  const data = crBuild(key, cpKey);
  const box = document.getElementById("crToggles");
  box.innerHTML = data.rows.map(r => `<label class="recap-toggle"><input type="checkbox" data-clan="${escapeHtml(r.name)}" ${crOff.has(r.name) ? "" : "checked"}> ${escapeHtml(r.name)}</label>`).join("");
  box.querySelectorAll("input").forEach(cb => cb.addEventListener("change", () => {
    if(cb.checked) crOff.delete(cb.dataset.clan); else crOff.add(cb.dataset.clan);
    crRender();
  }));
  const msg = document.getElementById("crMsg"), dl = document.getElementById("crDownload"), holder = document.getElementById("crCard");
  if(!data.rows.length || data.rows.every(r => crOff.has(r.name))){
    msg.textContent = "No clan data in this month.";
    holder.innerHTML = ""; dl.disabled = true; crFit(); return;
  }
  msg.textContent = "";
  holder.innerHTML = crCardHtml(data);
  dl.disabled = false;
  crFit();
}
function openClansRecap(){
  const months = crMonthOptions();
  if(!months.length){ alert("No finished fights yet."); return; }
  const sel = document.getElementById("crMonth");
  sel.innerHTML = months.map(k => `<option value="${k}">${recapMonthName(k)}</option>`).join("");
  const wanted = `${tableYear}-${String(tableMonth + 1).padStart(2, "0")}`;
  sel.value = months.includes(wanted) ? wanted : months[0];
  crKey = ""; // force the snapshot dropdown to refill
  document.getElementById("clansRecapModal").classList.remove("hidden");
  crRender();
}
async function crDownload(){
  const src = document.querySelector("#crCard .rc-card");
  if(!src) return;
  const btn = document.getElementById("crDownload");
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = "Rendering…";
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-20000px;top:0;";
  const clone = src.cloneNode(true);
  clone.style.transform = "none";
  host.appendChild(clone);
  document.body.appendChild(host);
  try{
    const canvas = await html2canvas(clone, { backgroundColor: null, scale: 1, useCORS: true });
    const link = document.createElement("a");
    const cpSel = document.getElementById("crPoint").value;
    link.download = `all-clans-recap-${cpSel || crKey}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }catch(err){
    alert("PNG export failed: " + err.message);
  }finally{
    host.remove(); btn.textContent = label; btn.disabled = false;
  }
}
document.getElementById("clansRecapBtn").addEventListener("click", openClansRecap);
document.getElementById("crClose").addEventListener("click", () => document.getElementById("clansRecapModal").classList.add("hidden"));
document.getElementById("clansRecapModal").addEventListener("click", ev => { if(ev.target.id === "clansRecapModal") ev.currentTarget.classList.add("hidden"); });
document.getElementById("crMonth").addEventListener("change", () => crRender());
document.getElementById("crPoint").addEventListener("change", () => crRender(true));
document.getElementById("crDownload").addEventListener("click", crDownload);
window.addEventListener("resize", crFit);