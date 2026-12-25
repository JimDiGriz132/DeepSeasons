// FL-tool: round magnifier that follows the pointer on every tab and modal.
// Renders a live copy of the page inside a shadow root, so app queries never see it.
(function(){
const LS_ON = "fltool_on", LS_ZOOM = "fltool_zoom", LS_SIZE = "fltool_size";
const get = k => { try { return localStorage.getItem(k); } catch(e) { return null; } };
const put = (k,v) => { try { localStorage.setItem(k, v); } catch(e) {} };
const touch = matchMedia("(pointer: coarse)").matches;
let zoom = Number(get(LS_ZOOM)) || 300;
let diameter = Number(get(LS_SIZE)) || 420;
let list = null;
let host = null, lens, stage, observer, timer = 0;
let x = innerWidth / 2, y = innerHeight / 2;
const size = () => Math.min(diameter, innerWidth * .9, innerHeight * .9);

// ---- toggle button, left of the Calendar tab
const btn = document.createElement("button");
btn.type = "button"; btn.className = "tab-btn";
// icon: local fltool-icon.png if present, else the FishMetrics logo, else the emoji
const icon = new Image();
icon.alt = "";
icon.style.cssText = "height:14px;width:auto;vertical-align:middle;margin-right:6px";
const sources = ["fltool-icon.png", "https://fish-metrics.com/logo.png"];
icon.onerror = () => sources.length ? icon.src = sources.shift() : icon.replaceWith("🔍 ");
icon.src = sources.shift();
btn.append(icon, "FL-tool"); btn.title = "Magnifier (Esc turns it off)";
btn.setAttribute("aria-pressed", "false");
const tabs = document.querySelector(".tabs");
tabs.prepend(btn);

btn.onclick = () => host ? off() : on();
const style = document.createElement("style");
style.textContent = `.tabs [aria-pressed="true"]{outline:3px solid var(--accent);outline-offset:1px}`;
document.head.appendChild(style);

// ---- setting (saved in this browser, visible to everyone)
const group = document.createElement("div");
group.style.cssText = "display:flex;flex-wrap:wrap;gap:8px 24px;margin-top:24px;padding-top:12px;border-top:1px solid rgba(128,128,128,.3);font-size:12px;font-weight:400;opacity:.7;text-align:left";
const field = "flex:1 1 140px;margin:0;font:inherit";
group.innerHTML = `<label style="${field}">FL-tool zoom: <span></span><br><input type="range" min="125" max="600" step="25" style="width:100%"></label>`;
const out = group.querySelector("span"), range = group.querySelector("input");
range.value = zoom; out.textContent = zoom + "%";
range.oninput = () => { zoom = Number(range.value); out.textContent = zoom + "%"; put(LS_ZOOM, zoom); place(); };
const sizeBox = document.createElement("label");
sizeBox.style.cssText = field;
sizeBox.innerHTML = `FL-tool circle: <span></span><br><input type="range" min="200" max="700" step="20" style="width:100%">`;
const sizeOut = sizeBox.querySelector("span"), sizeRange = sizeBox.querySelector("input");
sizeRange.value = diameter; sizeOut.textContent = diameter + " px";
sizeRange.oninput = () => { diameter = Number(sizeRange.value); sizeOut.textContent = diameter + " px"; put(LS_SIZE, diameter); place(); };
group.appendChild(sizeBox);
document.querySelector("#tab-settings .settings-box").appendChild(group);

function place(){
  if(!host) return;
  const d = size(), r = d / 2, z = zoom / 100;
  host.style.width = host.style.height = d + "px";
  host.style.transform = `translate(${x - r}px,${y - r}px)`;
  stage.style.transform = `translate(${r - x * z}px,${r - y * z}px) scale(${z})`;
  const page = stage.firstChild;
  if(page){ page.style.left = -scrollX + "px"; page.style.top = -scrollY + "px"; }
}

function render(){
  timer = 0;
  if(!host) return;
  const root = document.documentElement;
  const page = document.createElement("html"), body = document.body.cloneNode(true);
  page.style.cssText = `display:block;position:relative;width:${root.clientWidth}px`;
  body.style.minHeight = root.scrollHeight + "px";
  page.appendChild(body);
  const from = document.body.querySelectorAll("*"), to = body.querySelectorAll("*");
  from.forEach((a,i) => {
    const b = to[i];
    if(a.tagName === "INPUT" && a.type !== "file"){ b.value = a.value; b.checked = a.checked; }
    else if(a.tagName === "TEXTAREA") b.value = a.value;
    else if(a.tagName === "SELECT") b.selectedIndex = a.selectedIndex;
    else if(a.tagName === "CANVAS" && a.width && a.height) b.getContext("2d").drawImage(a, 0, 0);
  });
  stage.style.width = innerWidth + "px"; stage.style.height = innerHeight + "px";
  stage.replaceChildren(page);
  // scroll positions only stick once the copy is in the document
  from.forEach((a,i) => { if(a.scrollTop || a.scrollLeft){ to[i].scrollTop = a.scrollTop; to[i].scrollLeft = a.scrollLeft; } });
  body.querySelectorAll("script,iframe").forEach(e => e.remove());
  lens.style.background = getComputedStyle(document.body).backgroundColor;
  place();
}
const schedule = () => { if(host && !timer) timer = setTimeout(render, 120); };

function on(){
  host = document.createElement("div");
  host.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none";
  const shadow = host.attachShadow({ mode: "open" });
  document.querySelectorAll('link[rel="stylesheet"],style').forEach(s => {
    const c = s.cloneNode(true); if(c.tagName === "LINK") c.onload = schedule; shadow.appendChild(c);
  });
  const own = document.createElement("style");
  own.textContent = `.fl-lens{position:absolute;inset:0;border-radius:50%;overflow:hidden;border:4px solid #333;box-shadow:0 6px 24px rgba(0,0,0,.45),0 0 0 2px #ddd;isolation:isolate}
    .fl-stage{position:absolute;left:0;top:0;transform-origin:0 0;pointer-events:none}
    .fl-stage *{animation:none!important;transition:none!important}
    .fl-cursor{position:absolute;left:50%;top:50%;z-index:2}
    .fl-close{position:absolute;right:0;top:0;width:40px;height:40px;border-radius:50%;border:2px solid #ddd;background:#333;color:#fff;font-size:18px;pointer-events:auto}`;
  shadow.appendChild(own);
  lens = document.createElement("div"); lens.className = "fl-lens";
  stage = document.createElement("div"); stage.className = "fl-stage";
  // the border would shift the content off-center, so compensate
  stage.style.margin = "-4px 0 0 -4px";
  lens.appendChild(stage); shadow.appendChild(lens);
  if(touch) touchControls(shadow);
  document.documentElement.appendChild(host);
  observer = new MutationObserver(schedule);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  btn.setAttribute("aria-pressed", "true"); put(LS_ON, "1");
  render();
}
function off(){
  closeList();
  observer.disconnect(); clearTimeout(timer); timer = 0;
  host.remove(); host = null;
  btn.setAttribute("aria-pressed", "false"); put(LS_ON, "0");
}

// ---- phones/tablets: drag the lens like a trackpad, tap it to click what is in the center
function touchControls(shadow){
  lens.style.pointerEvents = "auto"; lens.style.touchAction = "none";
  lens.insertAdjacentHTML("beforeend", `<svg class="fl-cursor" width="22" height="30" viewBox="0 0 11 15"><path d="M0 0v12l3-3 2 5 2-1-2-4h4z" fill="#fff" stroke="#000"/></svg>`);
  const close = document.createElement("button");
  close.className = "fl-close"; close.textContent = "✕"; close.setAttribute("aria-label", "Turn off FL-tool");
  close.onclick = off; shadow.appendChild(close);
  let last = null, moved = 0;
  lens.onpointerdown = e => { last = [e.clientX, e.clientY]; moved = 0; lens.setPointerCapture(e.pointerId); };
  lens.onpointermove = e => {
    if(!last) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1]; last = [e.clientX, e.clientY];
    moved += Math.abs(dx) + Math.abs(dy);
    x = Math.min(innerWidth - 1, Math.max(0, x + dx)); y = Math.min(innerHeight - 1, Math.max(0, y + dy));
    place();
  };
  lens.onpointercancel = () => last = null;
  lens.onpointerup = () => {
    if(!last) return; last = null;
    if(moved > 8) return;
    host.style.display = "none";
    const el = document.elementFromPoint(x, y);
    host.style.display = "";
    if(!el) return;
    if(el.focus) el.focus();
    if(isDropdown(el)) openList(el);
    else el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  };
}

// ---- dropdowns: the system popup can't be magnified, so show our own list while FL-tool is on
const isDropdown = el => el.tagName === "SELECT" && !el.multiple && !(el.size > 1) && !el.disabled;
function closeList(){ if(list){ list.remove(); list = null; } }
function openList(sel){
  closeList();
  const r = sel.getBoundingClientRect(), below = innerHeight - r.bottom - 8, up = below < 200 && r.top > below;
  list = document.createElement("div");
  list.style.cssText = `position:fixed;z-index:2147483646;box-sizing:border-box;overflow:auto;background:#fff;color:#111;border:1px solid #888;border-radius:6px;box-shadow:0 6px 20px rgba(0,0,0,.3);font:${getComputedStyle(sel).font};min-width:${r.width}px;max-height:${Math.min(360, up ? r.top - 8 : below)}px;left:${r.left}px;` + (up ? `bottom:${innerHeight - r.top}px` : `top:${r.bottom}px`);
  let group = null;
  [...sel.options].forEach((o,i) => {
    if(o.hidden) return;
    const g = o.parentElement.tagName === "OPTGROUP" ? o.parentElement.label : null;
    if(g && g !== group){ const h = document.createElement("div"); h.textContent = g; h.style.cssText = "padding:4px 8px;font-weight:700"; list.appendChild(h); }
    group = g;
    const item = document.createElement("div");
    const base = i === sel.selectedIndex ? "#cfdcf8" : "";
    item.textContent = o.textContent;
    item.style.cssText = `padding:6px 12px;white-space:nowrap;cursor:pointer;background:${base};opacity:${o.disabled ? .4 : 1}`;
    item.onpointerenter = () => item.style.background = "#e6e9ef";
    item.onpointerleave = () => item.style.background = base;
    item.onclick = e => {
      e.stopPropagation();
      if(o.disabled) return;
      const changed = sel.selectedIndex !== i;
      sel.selectedIndex = i; closeList();
      if(changed) ["input","change"].forEach(t => sel.dispatchEvent(new Event(t, { bubbles: true })));
    };
    list.appendChild(item);
  });
  document.body.appendChild(list);
  const w = list.getBoundingClientRect();
  if(w.right > innerWidth) list.style.left = Math.max(0, innerWidth - w.width) + "px";
}
addEventListener("mousedown", e => {
  if(!host || (list && list.contains(e.target))) return;
  closeList();
  if(!touch && e.button === 0 && isDropdown(e.target)){ e.preventDefault(); e.target.focus(); openList(e.target); }
}, true);

// ---- follow the mouse
if(!touch){
  const follow = e => { x = e.clientX; y = e.clientY; if(host){ host.style.visibility = ""; place(); } };
  ["pointermove", "pointerdown", "dragover"].forEach(t => addEventListener(t, follow, true));
  document.addEventListener("mouseleave", () => { if(host) host.style.visibility = "hidden"; });
}
addEventListener("keydown", e => {
  if(e.key === "Escape" && host){ e.preventDefault(); e.stopImmediatePropagation(); list ? closeList() : off(); }
}, true);
addEventListener("scroll", e => { if(e.target === document) place(); else schedule(); }, true);
addEventListener("resize", schedule);
["input", "change", "load"].forEach(t => addEventListener(t, schedule, true));
if(get(LS_ON) === "1") on();
})();