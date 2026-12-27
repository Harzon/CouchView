'use strict';
/* TV Home — home screen logic: clock, tiles, settings, dark mode, controller + keyboard navigation. */

const host = window.tvhost || null; // provided by preload.js inside the Windows app
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------------- Config ---------------- */
const DEFAULT_APPS = [
  { name: 'YouTube', type: 'browser', target: 'https://www.youtube.com', color: '#e62117' },
  { name: 'Netflix', type: 'browser', target: 'https://www.netflix.com/browse', color: '#b20710' },
  { name: 'Prime Video', type: 'browser', target: 'https://www.primevideo.com', color: '#1a8cff' },
  { name: 'Disney+', type: 'browser', target: 'https://www.disneyplus.com', color: '#11306e' },
  { name: 'Shahid', type: 'browser', target: 'https://shahid.mbc.net', color: '#0f9d6b' },
  { name: 'Spotify', type: 'browser', target: 'https://open.spotify.com', color: '#1aa34a' },
  { name: 'Twitch', type: 'browser', target: 'https://www.twitch.tv', color: '#7c3aed' },
  { name: 'Xbox Cloud Gaming', type: 'browser', target: 'https://www.xbox.com/play', color: '#107c10' },
  { name: 'Steam Big Picture', type: 'uri', target: 'steam://open/bigpicture', color: '#1b2838' },
  { name: 'File Explorer', type: 'exe', target: 'explorer.exe', color: '#c98a12' },
];
const SWATCHES = ['#e62117', '#b20710', '#e2561b', '#c98a12', '#0f9d6b', '#1aa34a', '#107c10', '#0e7490',
  '#1a8cff', '#2f6fed', '#11306e', '#7c3aed', '#be185d', '#1b2838', '#3f3f46', '#000000'];
const TYPE_NOTES = {
  browser: 'Opens in the browser you picked under Settings → Default browser.',
  exe: 'Starts a program or shortcut on this PC. Use Browse to pick a .exe or .lnk file.',
  uri: 'Opens an app link such as steam://open/bigpicture or ms-settings:.',
};
const STORE = 'tvhome.v1';
const clone = (o) => JSON.parse(JSON.stringify(o));

// Dark is now the main look. Once, move users still on Auto (the old default) over to it; Light stays Light,
// and Auto can be picked again afterwards.
try {
  if (!localStorage.getItem('tvhome.darkDefault')) {
    Object.keys(localStorage).filter((k) => k === STORE || k.startsWith(STORE + '.')).forEach((k) => {
      try {
        const c = JSON.parse(localStorage.getItem(k));
        if (c && (!c.theme || c.theme === 'auto')) localStorage.setItem(k, JSON.stringify({ ...c, theme: 'dark' }));
      } catch {}
    });
    localStorage.setItem('tvhome.darkDefault', '1');
  }
} catch {}

function loadCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(STORE));
    if (c && Array.isArray(c.apps)) {
      // older versions had "TV window" and "Edge full screen" — those now open in the default browser
      c.apps.forEach((a) => { if (a.type === 'tv' || a.type === 'edge') a.type = 'browser'; delete a.ua; });
      // the old Games folder tile is gone: games now have their own page (the Games button)
      c.apps = c.apps.filter((a) => a.type !== 'games');
      delete c.gamesFolder;
      return { theme: 'dark', clock24: true, browser: { id: 'default' }, ...c };
    }
  } catch {}
  return { theme: 'dark', clock24: true, browser: { id: 'default' }, apps: clone(DEFAULT_APPS) };
}
let cfg = loadCfg();
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(cfg)); return true; }
  catch { return false; }
}

/* ---------------- Toast & splash ---------------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}
function iconUrl(a) {
  if (/^https?:\/\//i.test(a.target)) {
    try { return `https://www.google.com/s2/favicons?domain=${new URL(a.target).hostname}&sz=128`; } catch {}
  }
  return null;
}
function fillBadge(badge, a) {
  badge.innerHTML = '<img alt=""><span class="mono"></span>';
  const img = $('img', badge), mono = $('.mono', badge);
  mono.textContent = (a.name.trim()[0] || '?').toUpperCase();
  badge.style.setProperty('--c', a.color);
  img.onload = () => { if (img.naturalWidth > 16) badge.classList.add('has-img'); };
  img.onerror = () => badge.classList.remove('has-img');
  if (a.image && a.imageMode === 'icon') { img.src = a.image; return; }
  const url = iconUrl(a);
  if (url) img.src = url;
  else if (a.type === 'exe') {
    // Programs and shortcuts show their own icon. It's remembered so the next start is instant.
    if (a.autoIcon && a.autoIconFor === a.target) { img.src = a.autoIcon; return; }
    if (host) host.fileIcon(a.target).then((d) => {
      if (!d) return;
      img.src = d;
      if (cfg.apps.includes(a)) { a.autoIcon = d; a.autoIconFor = a.target; save(); }
    });
  }
}

/* ---------------- Shortcuts (.lnk / .url / .exe) ---------------- */
const SHORTCUT_EXT = /\.(lnk|url|exe|bat|cmd)$/i;
// Fill the open editor from a shortcut: target, name and its icon as the tile picture.
async function useShortcut(p) {
  if (!p) return;
  setType('exe');
  $('#edTarget').value = p;
  const base = p.split(/[\\/]/).pop().replace(SHORTCUT_EXT, '');
  if (!$('#edName').value.trim()) $('#edName').value = base;
  updatePreview();
  if (!host || !host.shortcutInfo) return;
  toast('Getting the shortcut picture…');
  const info = await host.shortcutInfo(p);
  if (info && info.icon && !edImage) {
    try { edImage = await shrinkImage(info.icon); edImageMode = 'icon'; } catch {}
  }
  updatePreview();
}
function editorOpen() { return overlayStack.some((o) => o.el.id === 'editor'); }

// Drag a shortcut, program or picture onto TV Home.
let dragDepth = 0;
document.addEventListener('dragenter', (e) => {
  e.preventDefault(); dragDepth++;
  $('#dropHint div').textContent = editorOpen() ? 'Drop a picture or shortcut to use it for this tile' : 'Drop a shortcut or program to add it as an app';
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0; document.body.classList.remove('dragging');
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (!f) return;
  if (SHORTCUT_EXT.test(f.name)) {
    const p = host && host.pathForFile ? host.pathForFile(f) : '';
    if (!p) { toast('Drop shortcuts on the Windows app to add them'); return; }
    if (!editorOpen()) { closeAll(); openEditor(null); edImage = null; }
    await useShortcut(p);
    $('#edSave').focus();
  } else if (/^image\//.test(f.type)) {
    if (!editorOpen()) { toast('Open an app\'s edit screen (✎ in Settings), then drop the picture on it'); return; }
    const r = new FileReader();
    r.onload = async () => {
      try { edImage = await shrinkImage(r.result); edImageMode = 'fill'; updatePreview(); }
      catch { toast("That file isn't a picture TV Home can read"); }
    };
    r.readAsDataURL(f);
  } else {
    toast('Drop a shortcut, a program or a picture');
  }
});
function splash(a) {
  const s = $('#splash');
  s.style.setProperty('--c', a.color);
  fillBadge($('.splash-badge', s), a);
  $('.splash-name', s).textContent = a.name;
  s.classList.remove('show'); void s.offsetWidth; s.classList.add('show');
}

/* ---------------- Launching ---------------- */
let launching = false;
async function launch(a) {
  if (launching) return;
  launching = true; setTimeout(() => (launching = false), 1200);
  SFX.launch();
  splash(a);
  try {
    if (host) {
      const err = await host.launch({ type: a.type, target: a.target, browser: cfg.browser });
      if (err) toast(err);
    } else if (/^https?:\/\//i.test(a.target)) {
      window.open(a.target, '_blank', 'noopener');
    } else {
      toast('Programs and app links open from the Windows app');
    }
  } catch (e) { toast(String(e)); }
}

/* ---------------- Clock ---------------- */
function tick() {
  const d = new Date(), h = d.getHours();
  $('#greet').textContent = h < 5 ? 'GOOD NIGHT' : h < 12 ? 'GOOD MORNING' : h < 17 ? 'GOOD AFTERNOON' : h < 22 ? 'GOOD EVENING' : 'GOOD NIGHT';
  const m = String(d.getMinutes()).padStart(2, '0');
  const clock = $('#clock');
  if (cfg.clock24) clock.textContent = `${String(h).padStart(2, '0')}:${m}`;
  else clock.innerHTML = `${h % 12 || 12}:${m}<small>${h < 12 ? 'AM' : 'PM'}</small>`;
  $('#date').textContent = d.toLocaleDateString(({ ar: 'ar-u-nu-latn', fr: 'fr', es: 'es', de: 'de', tr: 'tr', ru: 'ru' })[window.UI_LANG], { weekday: 'long', month: 'long', day: 'numeric' });
  if (cfg.theme === 'auto') applyTheme();
}

/* ---------------- Theme ---------------- */
function actualTheme() {
  if (cfg.theme !== 'auto') return cfg.theme;
  const h = new Date().getHours();
  return h >= 18 || h < 6 ? 'dark' : 'light';
}
function applyTheme() {
  const t = actualTheme();
  if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
$$('#segTheme button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === cfg.theme)));
}
/* Settings groups open as their own page: the other groups hide, B (or Back) returns to the list */
let settingsPage = null;
function settingsEnterPage(group) {
  const head = group.querySelector('.group-head'), body = group.querySelector('.group-body');
  settingsPage = group; body.hidden = false; head.setAttribute('aria-expanded', 'true'); group.classList.add('page-active');
  $('#settings').classList.add('paged'); $('#setBack').hidden = false;
  $('#settingsTitle').textContent = head.querySelector('span').textContent;
  $('#settings .panel').scrollTop = 0;
  (body.querySelector('[data-nav]:not(:disabled)') || $('#setBack')).focus();
}
function settingsLeavePage(silent) {
  if (!settingsPage) return false;
  setLangOpen(false);
  const g = settingsPage, head = g.querySelector('.group-head'); settingsPage = null;
  g.querySelector('.group-body').hidden = true; head.setAttribute('aria-expanded', 'false'); g.classList.remove('page-active');
  $('#settings').classList.remove('paged'); $('#setBack').hidden = true; $('#settingsTitle').textContent = 'Settings';
  if (!silent) head.focus();
  return true;
}
$$('.group.collapsible .group-head').forEach((h) => h.addEventListener('click', () => settingsEnterPage(h.parentElement)));
$('#setBack').addEventListener('click', () => settingsLeavePage());
/* Sound output picker */
function renderAudio(r) {
  const box = $('#segAudio'), note = $('#audioNote');
  box.innerHTML = '';
  if (!r || r.error || !r.devices || !r.devices.length) { note.textContent = (r && r.error) || 'No sound output found.'; return; }
  note.textContent = 'Changes the Windows sound output.';
  r.devices.forEach((d) => {
    const b = document.createElement('button');
    b.dataset.nav = ''; b.textContent = d.name; b.setAttribute('aria-pressed', String(d.def));
    b.addEventListener('click', async () => { note.textContent = 'Switching…'; renderAudio(await host.setAudio(d.id)); const on = $('#segAudio button[aria-pressed="true"]'); if (on) on.focus({ preventScroll: true }); });
    box.appendChild(b);
  });
}
async function loadAudio() {
  $('#audioGroup').hidden = !host;
  if (!host) return;
  try { renderAudio(await host.audioDevices()); } catch { renderAudio({ error: "Couldn't read the sound output." }); }
}
/* ---------------- Tiles ---------------- */
let lastTile = 0;
let mouseFocus = false;
let view = 'apps'; // 'apps' or 'games' — picked with the Apps / Games buttons
function renderTiles() {
  if (view === 'games') { renderGameTiles(); return; }
  const row = $('#row'); row.innerHTML = '';
  cfg.apps.forEach((a, i) => {
    const b = document.createElement('button');
    b.className = 'tile'; b.dataset.nav = ''; b.dataset.idx = i;
    b.style.setProperty('--c', a.color);
    b.innerHTML = '<span class="badge"></span><span class="tname"></span>';
    $('.tname', b).textContent = a.name;
    fillBadge($('.badge', b), a);
    applyTilePicture(b, a);
    b.addEventListener('click', () => launch(a));
    row.append(b);
  });
  const add = document.createElement('button');
  add.className = 'tile add'; add.dataset.nav = ''; add.dataset.idx = cfg.apps.length;
  add.innerHTML = '<span class="plus">＋</span><span class="tname">Add app</span>';
  add.addEventListener('click', () => openEditor(null));
  row.append(add);
  wireTiles((i) => (cfg.apps[i] ? cfg.apps[i].name : 'Add an app'));
}
function wireTiles(titleFor) {
  $$('#row .tile').forEach((b) => {
    b.addEventListener('focus', () => {
      lastTile = +b.dataset.idx;
      setTitle(titleFor(lastTile));
      if (!mouseFocus) scrollRowTo(b);
    });
    b.addEventListener('mousemove', (e) => { if (mouseMoved(e) && !overlayStack.length && document.activeElement !== b) { mouseFocus = true; b.focus({ preventScroll: true }); mouseFocus = false; } });
  });
}
function tiles() { return $$('#row .tile'); }

/* ---------------- Motion: title, row scrolling, gliding focus ring ---------------- */
let reduceMotion = cfg.motion === false;
function applyMotion() {
  reduceMotion = cfg.motion === false;
  document.documentElement.classList.toggle('no-motion', reduceMotion);
  $('#btnMotion').setAttribute('aria-pressed', String(!reduceMotion));
}
$('#btnMotion').addEventListener('click', () => { cfg.motion = reduceMotion; save(); applyMotion(); });
/* ---------------- Sound effects ---------------- */
function applySound() {
  const on = cfg.sound !== false;
  SFX.setEnabled(on);
  $('#btnSound').setAttribute('aria-pressed', String(on));
}
$('#btnSound').addEventListener('click', () => { cfg.sound = cfg.sound === false; save(); applySound(); if (cfg.sound !== false) SFX.select(); });
applySound();
let sfxReady = false; setTimeout(() => { sfxReady = true; }, 900); // no tick while the screen is still loading
document.addEventListener('focusin', (e) => { if (sfxReady && e.target.matches && e.target.matches('[data-nav]')) SFX.move(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-nav]');
  if (!b || b.matches('#btnApps, #btnGames, #btnSound, .tile:not(.add)')) return; // those have their own sounds
  SFX.select();
}, true);
function setTitle(text) {
  const t = $('#appTitle');
  if (t.textContent === text) return;
  t.textContent = text;
  // the new name grows smoothly into place
  if (!reduceMotion) t.animate([{ opacity: 0, transform: 'scale(.72)' }, { opacity: 1, transform: 'scale(1.06)', offset: .6 }, { opacity: 1, transform: 'scale(1)' }],
    { duration: 520, easing: 'cubic-bezier(.22,1,.36,1)' });
}
let rowTarget = null;
function scrollRowTo(tile) {
  const row = $('#row');
  const max = row.scrollWidth - row.clientWidth;
  const center = tile.offsetLeft + tile.offsetWidth / 2 - row.clientWidth / 2;
  rowTarget = Math.max(0, Math.min(max, center));
  if (reduceMotion) { row.scrollLeft = rowTarget; rowTarget = null; }
}
// The ring eases toward whatever is focused on the home screen, every frame.
const ring = { x: 0, y: 0, w: 0, h: 0, ready: false };
function motionLoop() {
  const row = $('#row');
  if (rowTarget != null) {
    const d = rowTarget - row.scrollLeft;
    if (Math.abs(d) < 0.5) { row.scrollLeft = rowTarget; rowTarget = null; }
    else row.scrollLeft += d * 0.16;
  }
  const el = document.activeElement;
  const ringEl = $('#ring');
  const onHome = el && el.matches && el.matches('#home [data-nav]') && !overlayStack.length;
  if (onHome) {
    const r = el.getBoundingClientRect();
    // measure the element at its final (focused) size so the ring never lags the zoom
    const scale = el.classList.contains('tile') ? 1.18 : 1.07;
    const w0 = el.offsetWidth, h0 = el.offsetHeight;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const pad = 4;
    const tw = w0 * scale + pad * 2, th = h0 * scale + pad * 2, tx = cx - tw / 2, ty = cy - th / 2;
    const k = ring.ready && !reduceMotion ? 0.22 : 1;
    ring.x += (tx - ring.x) * k; ring.y += (ty - ring.y) * k;
    ring.w += (tw - ring.w) * k; ring.h += (th - ring.h) * k;
    ring.ready = true;
    ringEl.style.transform = `translate(${ring.x.toFixed(2)}px, ${ring.y.toFixed(2)}px)`;
    ringEl.style.width = `${ring.w.toFixed(2)}px`;
    ringEl.style.height = `${ring.h.toFixed(2)}px`;
    const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12;
    ringEl.style.borderRadius = `${radius * scale + pad}px`;
    ringEl.classList.add('on');
  } else {
    ringEl.classList.remove('on');
  }
  requestAnimationFrame(motionLoop);
}
requestAnimationFrame(motionLoop);
function focusTile(i) {
  const t = tiles(); if (!t.length) return;
  t[Math.max(0, Math.min(i, t.length - 1))].focus({ preventScroll: true });
}

/* ---------------- Overlays ---------------- */
const overlayStack = [];
const closeTimers = new WeakMap();
function syncMenuState() { document.body.classList.toggle('menu-open', overlayStack.some((o) => o.el.id !== 'osk')); }
function openOverlay(el, focusEl) {
  clearTimeout(closeTimers.get(el));
  el.classList.remove('closing');
  el.hidden = false;
  overlayStack.push({ el, ret: document.activeElement });
  syncMenuState();
  SFX.menuOpen();
  (focusEl || $('[data-nav]', el))?.focus({ preventScroll: true });
}
function closeTop() {
  if (profileLock && overlayStack[overlayStack.length - 1]?.el.id === 'setup') { Setup.back(); return; } // B steps back through setup
  if (profileLock && overlayStack.length === 1) return; // a user has to be picked first
  const last = overlayStack[overlayStack.length - 1];
  if (last && last.el.id === 'settings' && langOpen()) { setLangOpen(false); SFX.menuClose(); langHead.focus({ preventScroll: true }); return; }
  if (last && last.el.id === 'settings' && settingsLeavePage()) return; // B inside a settings page goes back to the list first
  const top = overlayStack.pop(); if (!top) return;
  const el = top.el;
  SFX.menuClose();
  el.classList.add('closing'); // play the exit animation, then hide
  closeTimers.set(el, setTimeout(() => { el.hidden = true; el.classList.remove('closing'); }, 280));
  if (el.id === 'osk') oskTarget = null;
  syncMenuState();
  if (top.ret && document.contains(top.ret) && !top.ret.closest('[hidden]') && !top.ret.closest('.closing')) top.ret.focus({ preventScroll: true });
  else if (overlayStack.length) $('[data-nav]', overlayStack[overlayStack.length - 1].el)?.focus({ preventScroll: true });
  else focusTile(lastTile);
}
function closeAll() { if (profileLock) return; while (overlayStack.length) closeTop(); }
function scope() { return overlayStack.length ? overlayStack[overlayStack.length - 1].el : $('#home'); }

/* ---------------- Spatial navigation ---------------- */
function visible(el) { return !el.disabled && el.offsetParent !== null && !el.closest('[inert]'); }
function nav(dir) {
  const root = scope();
  const items = $$('[data-nav]', root).filter(visible);
  if (!items.length) return;
  const cur = document.activeElement;
  if (!items.includes(cur)) { (root.id === 'home' ? tiles()[lastTile] : items[0])?.focus(); return; }
  if (root.id === 'setup' && Setup.move(dir, cur)) return;
  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of items) {
    if (el === cur) continue;
    const q = el.getBoundingClientRect();
    const x = q.left + q.width / 2, y = q.top + q.height / 2;
    const dx = x - cx, dy = y - cy;
    let main, cross;
    if (dir === 'left' || dir === 'right') {
      if (dir === 'right' ? dx <= 4 : dx >= -4) continue;
      main = Math.abs(dx);
      cross = q.bottom > r.top && q.top < r.bottom ? 0 : Math.abs(dy);
      if (cross > 0) main += 1000; // strongly prefer staying on the same row
    } else {
      if (dir === 'down' ? dy <= 4 : dy >= -4) continue;
      main = Math.abs(dy);
      cross = q.right > r.left && q.left < r.right ? 0 : Math.abs(dx);
    }
    const score = main + cross * 2;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (!best) return;
  // Coming down from the top buttons: go back to the last tile you were on.
  if (root.id === 'home' && best.classList.contains('tile') && !cur.classList.contains('tile')) best = tiles()[lastTile] || best;
  best.focus({ preventScroll: true });
  if (root.id !== 'home') best.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
}

/* ---------------- Actions ---------------- */
function activate() {
  const el = document.activeElement;
  if (!el || el === document.body) { nav('right'); return; }
  if (el.tagName === 'INPUT') { openOSK(el); return; }
  el.click();
}
function back() {
  if (overlayStack.length) closeTop();
  else focusTile(lastTile);
}
function toggleSettings() {
  if (profileLock) return;
  if (overlayStack.some((o) => o.el.id === 'settings')) closeAll();
  else { closeAll(); openSettings(); }
}

/* ---------------- Settings ---------------- */
function renderAppList() {
  const list = $('#appList'); list.innerHTML = '';
  cfg.apps.forEach((a, i) => {
    const row = document.createElement('div');
    row.className = 'app-row';
    row.innerHTML = `<span class="dot"></span><span class="nm"></span>
      <button data-nav data-act="up" title="Move left">◀</button>
      <button data-nav data-act="down" title="Move right">▶</button>
      <button data-nav data-act="edit" title="Edit">✎</button>
      <button data-nav data-act="del" title="Remove" class="danger">✕</button>`;
    $('.dot', row).style.background = a.image ? `center / cover no-repeat url("${a.image}"), ${a.color}` : a.color;
    $('.nm', row).textContent = a.name;
    row.addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act; if (!act) return;
      if (act === 'edit') return openEditor(i);
      if (act === 'del') { cfg.apps.splice(i, 1); toast(`Removed ${a.name}`); }
      if (act === 'up' && i > 0) [cfg.apps[i - 1], cfg.apps[i]] = [cfg.apps[i], cfg.apps[i - 1]];
      if (act === 'down' && i < cfg.apps.length - 1) [cfg.apps[i + 1], cfg.apps[i]] = [cfg.apps[i], cfg.apps[i + 1]];
      save(); view = 'apps'; syncViewPills(); renderTiles(); renderAppList();
      const target = act === 'up' ? i - 1 : act === 'down' ? i + 1 : Math.min(i, cfg.apps.length - 1);
      const rows = $$('.app-row', list);
      const keep = rows[Math.max(0, target)];
      (keep ? $(`[data-act="${act === 'del' ? 'del' : act}"]`, keep) : $('#btnAddApp')).focus();
    });
    list.append(row);
  });
}
async function openSettings() {
  settingsLeavePage(true);
  $$('#segClock button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.v === '24') === cfg.clock24)));
  showBrowser();
  applyTheme(); renderAppList();
  const st = $('#btnStartup'), ts = $('#btnTrayStartup');
  if (host) { st.hidden = ts.hidden = false; showStartup(await host.getStartup()); }
  else st.hidden = ts.hidden = true;
  loadAudio();
  $('#btnFull').hidden = !host; $('#btnQuit').hidden = !host; $('#btnTray').hidden = !host;
  openOverlay($('#settings'), $('#segTheme button[aria-pressed="true"]'));
}
// The language list slides down from its button and closes with the same button, B or Esc.
const langHead = $('#langHead'), langDrop = $('#langDrop');
const langOpen = () => langDrop.classList.contains('open');
function setLangOpen(open) {
  langDrop.classList.toggle('open', open);
  langDrop.inert = !open;
  langHead.setAttribute('aria-expanded', String(open));
}
langHead.addEventListener('click', () => {
  setLangOpen(!langOpen());
  if (!langOpen()) return;
  const on = $('#segLang [aria-pressed="true"]') || $('#segLang button');
  setTimeout(() => { // once the list has slid open
    if (!langOpen()) return;
    on.focus({ preventScroll: true });
    on.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, 320);
});
// Language: saved with the user's settings, then TV Home reloads so every screen is redrawn in it.
$$('#segLang button').forEach((b) => {
  b.setAttribute('aria-pressed', String(b.dataset.v === (cfg.lang || 'en')));
  if (b.dataset.v === (cfg.lang || 'en')) $('#langName').textContent = b.textContent;
  b.addEventListener('click', () => {
    if (b.dataset.v === (cfg.lang || 'en')) { setLangOpen(false); langHead.focus({ preventScroll: true }); return; }
    cfg.lang = b.dataset.v; save();
    try { sessionStorage.setItem('tvhome.switched', '1'); } catch {}
    if (host && host.reloadHome) host.reloadHome(); else location.reload();
  });
});
$$('#segTheme button').forEach((b) => b.addEventListener('click', () => { cfg.theme = b.dataset.v; save(); applyTheme(); }));
/* Default browser picker */
const BROWSER_NAMES = { default: 'System default', chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', brave: 'Brave', custom: 'Other' };
function showBrowser() {
  const id = (cfg.browser && cfg.browser.id) || 'default';
  $$('#segBrowser button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === id)));
  const file = id === 'custom' && cfg.browser.path ? cfg.browser.path.split(/[\\/]/).pop() : '';
  $('#btnBrowserOther').textContent = file ? `Other: ${file}` : 'Other…';
  $('#browserNote').textContent = id === 'default'
    ? 'Web apps open in the browser that is set as the default in Windows.'
    : `Web apps open in ${id === 'custom' ? (file || 'your chosen browser') : BROWSER_NAMES[id]}. If it isn't installed, the Windows default browser is used instead.`;
}
$$('#segBrowser button').forEach((b) => b.addEventListener('click', async () => {
  if (b.dataset.v === 'custom') {
    if (!host) { toast('Choosing a browser program works in the Windows app'); return; }
    const p = await host.pickFile();
    if (!p) return;
    cfg.browser = { id: 'custom', path: p };
  } else cfg.browser = { id: b.dataset.v };
  save(); showBrowser();
}));
$$('#segClock button').forEach((b) => b.addEventListener('click', () => {
  cfg.clock24 = b.dataset.v === '24'; save(); tick();
  $$('#segClock button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
}));
$('#btnAddApp').addEventListener('click', () => openEditor(null));
$('#btnReset').addEventListener('click', () => { cfg.apps = clone(DEFAULT_APPS); save(); view = 'apps'; syncViewPills(); renderTiles(); renderAppList(); toast('Default apps restored'); });
// The two startup switches are one choice: off, open full screen, or start hidden in the tray.
function showStartup(mode) {
  if (mode === true) mode = 'open'; else if (mode === false) mode = 'off';
  $('#btnStartup').setAttribute('aria-pressed', String(mode === 'open'));
  $('#btnTrayStartup').setAttribute('aria-pressed', String(mode === 'tray'));
}
async function pickStartup(mode, btn) {
  const on = btn.getAttribute('aria-pressed') !== 'true';
  const now = await host.setStartup(on ? mode : 'off');
  showStartup(now);
  if (on && now === 'tray') toast('TV Home will start in the tray. Press the Xbox button to open it');
}
$('#btnStartup').addEventListener('click', (e) => pickStartup('open', e.currentTarget));
$('#btnTrayStartup').addEventListener('click', (e) => pickStartup('tray', e.currentTarget));
$('#btnTray').addEventListener('click', () => { if (!host) return; closeAll(); host.hideToTray(); });
$('#btnFull').addEventListener('click', () => host && host.toggleFullscreen());
$('#btnQuit').addEventListener('click', () => host && host.quit());

/* ---------------- App editor ---------------- */
let editIndex = null, edType = 'browser', edColor = SWATCHES[9];
function setType(t) {
  edType = t;
  $$('#segType button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === t)));
  $('#typeNote').textContent = TYPE_NOTES[t];
  $('#edBrowse').hidden = !(t === 'exe' && host);
  $('#edTargetLabel').textContent = t === 'exe' ? 'Program path' : t === 'uri' ? 'App link' : 'Web address';
  $('#edTarget').placeholder = t === 'exe' ? 'C:\\Program Files\\…\\app.exe' : t === 'uri' ? 'steam://open/bigpicture' : 'https://';
}
function setColor(c) {
  edColor = c;
  $$('#swatches button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c === c)));
  updatePreview();
}

/* ---- Custom tile pictures ---- */
let edImage = null, edImageMode = 'fill';
function applyTilePicture(tile, a) {
  const fill = !!(a.image && a.imageMode !== 'icon');
  tile.classList.toggle('fill', fill);
  tile.style.backgroundImage = fill ? `url("${a.image}")` : '';
}
function updatePreview() {
  const box = $('#edPreview'); if (!box) return;
  const a = { name: $('#edName').value.trim() || 'App name', type: edType, target: $('#edTarget').value.trim(), color: edColor, image: edImage, imageMode: edImageMode };
  box.innerHTML = '<div class="tile"><span class="badge"></span><span class="tname"></span></div>';
  const t = $('.tile', box);
  t.style.setProperty('--c', a.color);
  $('.tname', t).textContent = a.name;
  fillBadge($('.badge', t), a);
  applyTilePicture(t, a);
  $('#edClearImg').hidden = !edImage;
  $('#segImgMode').hidden = !edImage;
  $$('#segImgMode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === edImageMode)));
}
// Shrink the picture so many custom tiles still fit in the app's storage.
function shrinkImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 720;
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
      // keep transparency (PNG) if the picture has any, otherwise use a smaller JPEG
      let transparent = false;
      try {
        const px = g.getImageData(0, 0, w, h).data;
        for (let i = 3; i < px.length; i += 16) if (px[i] < 250) { transparent = true; break; }
      } catch {}
      resolve(transparent ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => reject(new Error('bad image'));
    img.src = dataUrl;
  });
}
function readLocalImage() {
  if (host && host.pickImage) return host.pickImage();
  return new Promise((resolve) => {
    const input = $('#imgFile');
    input.value = '';
    input.onchange = () => {
      const f = input.files && input.files[0]; if (!f) return resolve(null);
      const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => resolve(null); r.readAsDataURL(f);
    };
    input.click();
  });
}
$('#edPickImg').addEventListener('click', async () => {
  const res = await readLocalImage();
  if (!res) return;
  if (typeof res === 'object' && res.error) { toast(res.error); return; }
  try {
    edImage = await shrinkImage(res);
    // wide pictures fill the tile; small square ones (logos) work better as the icon
    const probe = new Image(); probe.src = edImage; await probe.decode().catch(() => {});
    edImageMode = probe.naturalWidth && probe.naturalWidth / probe.naturalHeight < 1.2 ? 'icon' : 'fill';
    updatePreview();
    $('#segImgMode button[aria-pressed="true"]')?.focus();
  } catch { toast("That file isn't a picture TV Home can read"); }
});
$('#edClearImg').addEventListener('click', () => { edImage = null; updatePreview(); $('#edPickImg').focus(); });
$$('#segImgMode button').forEach((b) => b.addEventListener('click', () => { edImageMode = b.dataset.v; updatePreview(); }));
$('#edName').addEventListener('input', updatePreview);
SWATCHES.forEach((c) => {
  const b = document.createElement('button');
  b.dataset.nav = ''; b.dataset.c = c; b.style.background = c; b.title = c;
  b.addEventListener('click', () => setColor(c));
  $('#swatches').append(b);
});
$$('#segType button').forEach((b) => b.addEventListener('click', () => setType(b.dataset.v)));
function openEditor(i) {
  editIndex = i;
  const a = i == null ? { name: '', type: 'browser', target: '', color: SWATCHES[(cfg.apps.length * 5) % SWATCHES.length] } : cfg.apps[i];
  $('#edTitle').textContent = i == null ? 'Add an app' : `Edit ${a.name}`;
  $('#edName').value = a.name; $('#edTarget').value = a.target;
  $('#edDelete').hidden = i == null;
  edImage = a.image || null; edImageMode = a.imageMode || 'fill';
  setType(a.type); setColor(SWATCHES.includes(a.color) ? a.color : a.color || SWATCHES[0]);
  if (!SWATCHES.includes(a.color)) edColor = a.color;
  updatePreview();
  openOverlay($('#editor'), $('#edName'));
}
$('#edBrowse').addEventListener('click', async () => {
  const p = await host.pickFile();
  if (p) await useShortcut(p);
});
$('#edSave').addEventListener('click', () => {
  const name = $('#edName').value.trim();
  let target = $('#edTarget').value.trim();
  if (!name) { toast('Give the app a name'); $('#edName').focus(); return; }
  if (!target) { toast(edType === 'exe' ? 'Choose a program' : 'Enter a web address'); $('#edTarget').focus(); return; }
  if (edType === 'browser' && !/^https?:\/\//i.test(target)) target = 'https://' + target;
  const prev = editIndex != null ? cfg.apps[editIndex] : {};
  const a = { name, type: edType, target, color: edColor };
  if (edImage) { a.image = edImage; a.imageMode = edImageMode; }
  if (prev.autoIcon && prev.autoIconFor === target) { a.autoIcon = prev.autoIcon; a.autoIconFor = target; }
  if (editIndex == null) cfg.apps.push(a); else cfg.apps[editIndex] = a;
  if (!save()) {
    // storage full: undo and explain
    if (editIndex == null) cfg.apps.pop(); else cfg.apps[editIndex] = prev;
    toast('Not enough space for this picture. Try a smaller one, or remove pictures from other apps');
    return;
  }
  view = 'apps'; syncViewPills(); renderTiles();
  const idx = editIndex == null ? cfg.apps.length - 1 : editIndex;
  closeTop();
  if (overlayStack.some((o) => o.el.id === 'settings')) renderAppList();
  else focusTile(idx);
  toast(`${name} saved`);
});
$('#edDelete').addEventListener('click', () => {
  if (editIndex == null) return;
  const n = cfg.apps[editIndex].name;
  cfg.apps.splice(editIndex, 1); save(); view = 'apps'; syncViewPills(); renderTiles();
  closeTop();
  if (overlayStack.some((o) => o.el.id === 'settings')) { renderAppList(); $('#btnAddApp').focus(); }
  toast(`Removed ${n}`);
});
$('#edCancel').addEventListener('click', closeTop);

/* ---------------- Apps / Games pages ---------------- */
// The Games page shows each installed Steam game as its own tile in the row.
let games = null; // null until the first scan
let gamesLoading = false;
function syncViewPills() {
  $('#btnApps').setAttribute('aria-pressed', String(view === 'apps'));
  $('#btnGames').setAttribute('aria-pressed', String(view === 'games'));
}
function showView(v) {
  const changed = view !== v;
  const hadFocus = $('#row').contains(document.activeElement) || document.activeElement === document.body;
  if (changed) { view = v; lastTile = 0; SFX.tab(); }
  syncViewPills();
  renderTiles();
  const row = $('#row'); row.scrollLeft = 0; rowTarget = null;
  if (!reduceMotion) $$('.tile', row).forEach((t, i) => { t.style.animationDelay = `${i * 0.04}s`; t.classList.add('enter'); t.addEventListener('animationend', () => { t.classList.remove('enter'); t.style.animationDelay = ''; }, { once: true }); });
  if (changed && hadFocus) focusTile(0); // LB / RB keep you in the row
  setTitle(view === 'games' ? 'Games' : 'Apps');
  if (view === 'games' && games === null) loadGames();
}
const coverUrls = (id) => [
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg`,
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/capsule_616x353.jpg`,
];
// tries the addresses one after another and hands over the first picture that loads
function tryPictures(urls, done) {
  const img = new Image(); img.alt = '';
  let n = 0;
  img.onload = () => done(urls[n], img);
  img.onerror = () => { if (++n < urls.length) img.src = urls[n]; };
  img.src = urls[0];
}
const askArt = async (id, shape) => {
  try { return host && host.steamArt ? await host.steamArt(id, shape) : null; } catch { return null; }
};
function gameTile(g, i) {
  const a = { name: g.name, type: 'uri', target: `steam://rungameid/${g.id}`, color: '#1b2838', image: null };
  const b = document.createElement('button');
  b.className = 'tile'; b.dataset.nav = ''; b.dataset.idx = i;
  b.style.setProperty('--c', a.color);
  b.innerHTML = '<span class="badge"></span><span class="tname"></span>';
  $('.tname', b).textContent = g.name;
  fillBadge($('.badge', b), a);
  // the game's Steam art fills the tile once it loads
  askArt(g.id, 'wide').then((art) => tryPictures([art, ...coverUrls(g.id)].filter(Boolean), (src) => {
    b.classList.add('fill'); b.style.backgroundImage = `url("${src}")`;
  }));
  b.addEventListener('click', () => launch(a));
  return b;
}
function renderGameTiles() {
  const row = $('#row'); row.innerHTML = '';
  const list = games || [];
  list.forEach((g, i) => row.append(gameTile(g, i)));
  const inst = document.createElement('button');
  inst.className = 'tile add'; inst.dataset.nav = ''; inst.dataset.idx = list.length;
  inst.innerHTML = '<span class="plus">⤓</span><span class="tname">Install games</span>';
  inst.addEventListener('click', openInstall);
  row.append(inst);
  const ref = document.createElement('button');
  ref.className = 'tile add'; ref.dataset.nav = ''; ref.dataset.idx = list.length + 1;
  ref.innerHTML = `<span class="plus">↻</span><span class="tname">${gamesLoading ? 'Looking for games…' : 'Refresh games'}</span>`;
  ref.addEventListener('click', () => loadGames(true));
  row.append(ref);
  wireTiles((i) => (list[i] ? list[i].name : i === list.length ? 'Install games' : 'Refresh games'));
}
async function loadGames(announce, quiet) {
  if (gamesLoading) return;
  if (!host || !host.steamGames) { if (quiet) return; games = []; renderGameTiles(); toast('Your Steam games are found from the Windows app.'); return; }
  gamesLoading = true; if (view === 'games' && !quiet) renderGameTiles();
  let r;
  try { r = await host.steamGames(); } catch { r = { found: false, games: [] }; }
  gamesLoading = false;
  const before = games ? games.map((g) => g.id) : null;
  games = r.games || [];
  if (quiet) {
    // background check while a game installs: only touch the screen when something new finished installing
    const fresh = before ? games.filter((g) => !before.includes(g.id)) : [];
    if (!fresh.length) return;
    fresh.forEach((g) => toast(`${g.name} is installed`));
    if (owned) { owned = owned.filter((o) => !fresh.some((g) => g.id === o.id)); renderOwned(); }
  }
  if (view !== 'games') return;
  const hadFocus = $('#row').contains(document.activeElement);
  renderGameTiles();
  if (hadFocus) focusTile(Math.min(lastTile, tiles().length - 1));
  if (quiet) return;
  if (!r.found) toast("Steam wasn't found on this PC. Install Steam and sign in, then refresh.");
  else if (!games.length) toast('No installed Steam games yet. Use Install games, or install one in Steam, then refresh.');
  else if (announce) toast(`${games.length} installed game${games.length === 1 ? '' : 's'} found`);
}

/* ---------------- Install Steam games ---------------- */
let owned = null, ownedLoading = false;
function appIdFrom(s) {
  s = String(s || '').trim();
  const m = /^(\d{1,10})$/.exec(s) || /store\.steampowered\.com\/app\/(\d+)/i.exec(s) || /steam:\/\/(?:install|store|nav\/games\/details|rungameid)\/(\d+)/i.exec(s);
  return m ? m[1] : null;
}
async function requestInstall(id, name) {
  if (!host || !host.steamInstall) { toast('Installing games works from the Windows app.'); return; }
  const err = await host.steamInstall(String(id), name);
  if (err) { toast(err); return; }
  $('#install .panel').scrollTop = 0;
}
function renderOwned() {
  const grid = $('#installGrid'); grid.innerHTML = '';
  (owned || []).forEach((g) => {
    const b = document.createElement('button');
    b.className = 'game has-art'; b.dataset.nav = ''; b.dataset.name = g.name.toLowerCase();
    b.innerHTML = '<span class="gmono"></span><span class="gname"></span>';
    $('.gmono', b).textContent = g.name.trim().charAt(0).toUpperCase();
    $('.gname', b).textContent = g.name;
    const img = new Image(); img.alt = '';
    const hosts = ['cdn.cloudflare.steamstatic.com', 'shared.fastly.steamstatic.com', 'cdn.akamai.steamstatic.com'];
    let hi = 0;
    img.onload = () => { b.prepend(img); b.classList.add('portrait'); };
    img.onerror = () => {
      if (++hi < hosts.length) { img.src = `https://${hosts[hi]}/steam/apps/${g.id}/library_600x900.jpg`; return; }
      // none of the usual addresses: the copy saved by Steam, or the Store
      img.onerror = null;
      askArt(g.id, 'tall').then((art) => { if (art) img.src = art; });
    };
    img.src = `https://${hosts[0]}/steam/apps/${g.id}/library_600x900.jpg`;
    b.addEventListener('click', () => requestInstall(g.id, g.name));
    grid.append(b);
  });
  filterOwned();
}
function filterOwned() {
  const q = ($('#installId').value || '').trim().toLowerCase();
  $$('#installGrid .game').forEach((b) => { b.hidden = !!(q && !b.dataset.name.includes(q)); });
}
$('#installId').addEventListener('input', filterOwned);
function installFromInput() {
  filterOwned();
  const hits = $$('#installGrid .game').filter((b) => !b.hidden);
  if (hits.length) { hits[0].scrollIntoView({ block: 'nearest' }); hits[0].focus({ preventScroll: true }); }
  else toast('No game in your library matches that');
}
$('#installGo').addEventListener('click', installFromInput);
async function openInstall() {
  closeAll();
  $('#installId').value = '';
  openOverlay($('#install'), $('#installId'));
  if (ownedLoading) return;
  if (!host || !host.steamOwned) { $('#installNote').textContent = 'Installing games works from the Windows app.'; return; }
  ownedLoading = true; $('#installNote').textContent = 'Looking up the games you own…';
  let r; try { r = await host.steamOwned(); } catch { r = { ok: false, reason: 'offline', games: [] }; }
  ownedLoading = false;
  owned = r.games || []; renderOwned();
  $('#installKeyRow').hidden = !(r.canUseKey && !r.ok);
  $('#installNote').textContent = r.ok
    ? (owned.length ? `${owned.length} game${owned.length === 1 ? '' : 's'} you own aren't installed. Pick one to install it.` : 'Everything you own is already installed.')
    : r.reason === 'badkey' ? 'Steam rejected your Web API key. Check it, or create a new one at steamcommunity.com/dev/apikey, then save it below.'
    : r.reason === 'nokey' ? 'Enter your free Steam Web API key below (steamcommunity.com/dev/apikey, from this same Steam account) to load your game library.'
    : r.reason === 'private' ? "Steam returned no games for this key. Use a key from the same Steam account that owns the library." + (r.detail ? ' [' + r.detail + ']' : '')
    : r.reason === 'nosteam' ? "Steam wasn't found on this PC."
    : r.reason === 'nouser' ? 'Sign in to Steam once, then try again. '
    : "Couldn't reach Steam to get your games. Check your internet connection and try again.";
}
$('#installKeySave').addEventListener('click', async () => {
  if (!host || !host.setSteamApiKey) return;
  const res = await host.setSteamApiKey($('#installKey').value);
  if (!res.ok) { toast(res.error); return; }
  $('#installKey').value = ''; toast(res.hasKey ? 'Steam key saved. Reloading your games…' : 'Steam key removed');
  openInstall();
});
$('#btnApps').addEventListener('click', () => showView('apps'));
$('#btnGames').addEventListener('click', () => showView('games'));

/* ---------------- Search ---------------- */
function openSearch() { if (profileLock) return; closeAll(); $('#searchInput').value = ''; openOverlay($('#search'), $('#searchInput')); }
function doSearch(engine) {
  const q = $('#searchInput').value.trim();
  if (!q) { toast('Type something to search for'); return; }
  closeAll();
  if (engine === 'youtube') launch({ name: 'YouTube', type: 'browser', color: '#e62117', target: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` });
  else launch({ name: 'Search', type: 'browser', color: '#2f6fed', target: `https://www.google.com/search?q=${encodeURIComponent(q)}` });
}
$$('#search [data-engine]').forEach((b) => b.addEventListener('click', () => doSearch(b.dataset.engine)));
$('#btnSettings').addEventListener('click', openSettings);

/* ---------------- On-screen keyboard (for controllers) ---------------- */
let oskTarget = null, oskShift = false, oskAlt = false, oskPos = 0, oskSym = false, oskDead = null;
const OSK_NUM = [...'1234567890'];
const OSK_SYM = [[...'!@#$%^&*()'], [...'-_=+:;"\'/\\'], [...'.,[]{}<>?', '،', '؟']];
// Used until Windows' own layouts have been read, or if they can't be. A key is [plain, Shift, AltGr, Shift+AltGr, dead-key bits].
const oskKey = (c, s) => [c, s || c, '', '', 0];
const OSK_BUILTIN = [
  { id: 'en', name: 'English', layout: '', accents: {}, rows: [OSK_NUM.map((c) => oskKey(c)),
    ...['qwertyuiop', "asdfghjkl'", 'zxcvbnm,.-'].map((r) => [...r].map((c) => oskKey(c, c.toUpperCase())))] },
];
let oskLayouts = OSK_BUILTIN, oskLang = '';
try { oskLang = localStorage.getItem('oskLang') || ''; } catch {}
const oskLayout = () => oskLayouts.find((l) => l.id === oskLang) || oskLayouts[0];
function oskLangLabel(l) { // two layouts of one language (US and Dvorak) need the layout's own name
  return oskLayouts.some((o) => o !== l && o.name === l.name) && l.layout ? l.layout : l.name || l.layout;
}
// Asked again every time the keyboard opens, so layouts added in Windows show up without a restart.
async function oskLoadLayouts() {
  if (!host || !host.keyboardLayouts) return;
  const found = await host.keyboardLayouts().catch(() => []);
  if (!found.length || JSON.stringify(found) === JSON.stringify(oskLayouts)) return;
  oskLayouts = found; oskDead = null;
  if (!$('#osk').hidden && oskTarget) oskRedraw();
}
function renderOSK() {
  const box = $('#oskKeys'); box.innerHTML = '';
  const lay = oskLayout(), level = (oskShift ? 1 : 0) + (oskAlt ? 2 : 0);
  const key = (label, k, grow, cls) => {
    const b = document.createElement('button');
    b.dataset.nav = ''; b.dataset.k = k; b.style.flex = grow || 1; b.textContent = label;
    if (cls) b.className = cls;
    return b;
  };
  const chars = (arr) => arr.map((c) => key(c, 'char'));
  const typed = (arr) => arr.map((c) => {
    const v = c[level], dead = !!(c[4] & (1 << level));
    const b = key(/^\p{M}/u.test(v) ? '◌' + v : v, 'char', 1, dead ? 'dead' : '');
    b.dataset.c = v; if (dead) b.dataset.dead = '1';
    return b;
  });
  const rows = oskSym ? [chars(OSK_NUM), ...OSK_SYM.map(chars)] : lay.rows.map(typed);
  if (oskSym) rows.flat().forEach((b) => { b.dataset.c = b.textContent; });
  rows[0].push(key('⌫', 'bksp', 1.7));
  if (!oskSym) {
    rows[3].unshift(key('⇧', 'shift', 1.6, oskShift ? 'primary' : ''));
    if (lay.rows.some((r) => r.some((c) => c[2] || c[3]))) rows[3].push(key('AltGr', 'alt', 1.6, oskAlt ? 'primary' : ''));
  }
  const next = oskLayouts[(oskLayouts.indexOf(lay) + 1) % oskLayouts.length];
  rows.push([key(oskSym ? 'abc' : '?123', 'sym', 1.6), ...(oskLayouts.length > 1 ? [key(oskLangLabel(next), 'lang', 1.6)] : []),
    key('␣', 'space', 4.3), key('←', 'left', 1), key('→', 'right', 1), key('↵', 'enter', 1.3, 'primary'), key('✕', 'close', 1.2)]);
  rows.forEach((keys) => { const r = document.createElement('div'); r.className = 'osk-row'; r.append(...keys); box.append(r); });
}
// redraw and leave the controller's focus on the same spot
function oskRedraw() {
  const spot = () => $$('#oskKeys .osk-row').map((r) => [...r.children]);
  const f = document.activeElement, k = f && f.dataset.k;
  const y = spot().findIndex((r) => r.includes(f)), x = y < 0 ? 0 : spot()[y].indexOf(f);
  renderOSK();
  if (y < 0) return;
  const rows = spot();
  const n = (k !== 'char' && $(`#oskKeys [data-k="${k}"]`)) || rows[y][Math.min(x, rows[y].length - 1)] || rows[0][0];
  n.focus({ preventScroll: true });
}
function oskPreview() {
  const p = $('#oskPreview'); p.textContent = '';
  if (!oskTarget) return;
  const raw = oskTarget.value, v = oskTarget.type === 'password' ? '•'.repeat(raw.length) : raw;
  const mk = (cls, t) => { const e = document.createElement('span'); e.className = cls; e.textContent = t; return e; };
  const caret = mk('osk-caret', '');
  p.append(mk('osk-txt', v.slice(0, oskPos)), ...(oskDead !== null ? [mk('osk-dead', oskDead)] : []), caret, mk('osk-txt', v.slice(oskPos)));
  if (!raw) p.append(mk('osk-ph', oskTarget.placeholder || ''));
  if (oskTarget.id === 'installId') filterOwned();
  oskTarget.dispatchEvent(new Event('input', { bubbles: true }));
}
function oskInsert(t) { const v = oskTarget.value; oskTarget.value = v.slice(0, oskPos) + t + v.slice(oskPos); oskPos += t.length; }
// An accent key waits for the next letter, as it does on a real keyboard.
function oskType(t, dead) {
  if (oskDead !== null) {
    const accent = oskDead; oskDead = null;
    const joined = (oskLayout().accents[accent] || {})[t];
    if (t === ' ') oskInsert(accent);
    else oskInsert(joined || accent + t);
  } else if (dead) oskDead = t;
  else oskInsert(t);
}
function oskBackspace() {
  if (oskTarget && oskDead !== null) { oskDead = null; return oskPreview(); }
  if (!oskTarget || oskPos <= 0) return;
  const v = oskTarget.value; oskTarget.value = v.slice(0, oskPos - 1) + v.slice(oskPos); oskPos--; oskPreview();
}
$('#oskKeys').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || !oskTarget) return;
  const k = b.dataset.k;
  if (k === 'shift') { oskShift = !oskShift; return oskRedraw(); }
  if (k === 'alt') { oskAlt = !oskAlt; return oskRedraw(); }
  if (k === 'sym') { oskSym = !oskSym; oskShift = oskAlt = false; return oskRedraw(); }
  if (k === 'lang') {
    oskLang = oskLayouts[(oskLayouts.indexOf(oskLayout()) + 1) % oskLayouts.length].id;
    try { localStorage.setItem('oskLang', oskLang); } catch {}
    oskSym = oskShift = oskAlt = false; oskDead = null; oskRedraw(); return oskPreview();
  }
  if (k === 'close') { closeTop(); return; }
  if (k === 'enter') { const t = oskTarget; closeTop(); if (t.id === 'searchInput') doSearch('youtube'); else if (t.id === 'installId') installFromInput(); return; }
  if (k === 'left') { oskDead = null; oskPos = Math.max(0, oskPos - 1); }
  else if (k === 'right') { oskDead = null; oskPos = Math.min(oskTarget.value.length, oskPos + 1); }
  else if (k === 'bksp') return oskBackspace();
  else {
    if (k === 'space') oskType(' ');
    else if (b.dataset.c) oskType(b.dataset.c, b.dataset.dead === '1');
    if (oskShift || oskAlt) { oskShift = oskAlt = false; oskRedraw(); } // Shift and AltGr last for one key
  }
  oskPreview();
});
function openOSK(input) {
  oskTarget = input; oskShift = oskAlt = oskSym = false; oskDead = null; oskPos = input.value.length; renderOSK(); oskPreview();
  openOverlay($('#osk'), $('#oskKeys button'));
  oskLoadLayouts();
}
oskLoadLayouts();

/* ---------------- Keyboard ---------------- */
const KEYDIR = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
document.addEventListener('keydown', (e) => {
  const typing = e.target.tagName === 'INPUT';
  if (KEYDIR[e.key]) {
    if (typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
    e.preventDefault(); nav(KEYDIR[e.key]); return;
  }
  if (e.key === 'Escape' || (e.key === 'Backspace' && !typing)) { e.preventDefault(); back(); return; }
  if (e.key === 'Enter' && typing) {
    e.preventDefault();
    if (e.target.id === 'searchInput') doSearch('youtube');
    else if (e.target.id === 'installId') installFromInput();
    else if (e.target.closest('#editor')) $('#edSave').click();
    return;
  }
  if (!typing && !overlayStack.length) {
    if (e.key === '/' ) { e.preventDefault(); openSearch(); }
  }
});

/* ---------------- Controller (Gamepad API) ---------------- */
// [delay before repeating, time between repeats] in ms, and how far the stick must be pushed
const PAD_SPEEDS = { slow: [520, 180], normal: [380, 110], fast: [260, 70] };
const PAD_STICK = { low: 0.8, normal: 0.55, high: 0.35 };
function applyPad() {
  const speed = PAD_SPEEDS[cfg.padSpeed] ? cfg.padSpeed : 'normal', stick = PAD_STICK[cfg.padStick] ? cfg.padStick : 'normal';
  $$('#segPadSpeed button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === speed)));
  $$('#segPadStick button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === stick)));
}
$$('#segPadSpeed button').forEach((b) => b.addEventListener('click', () => { cfg.padSpeed = b.dataset.v; save(); applyPad(); }));
$$('#segPadStick button').forEach((b) => b.addEventListener('click', () => { cfg.padStick = b.dataset.v; save(); applyPad(); }));
applyPad();
const padState = {};
const PAD_ACTIONS = {
  up: () => nav('up'), down: () => nav('down'), left: () => nav('left'), right: () => nav('right'),
  a: activate, b: back, x: () => { if (overlayStack.length && oskTarget) oskBackspace(); else openSearch(); },
  menu: toggleSettings,
  lb: () => { if (!overlayStack.length) showView('apps'); }, rb: () => { if (!overlayStack.length) showView('games'); },
  // LT jumps to the first tile of the row, RT to the last one
  lt: () => { if (!overlayStack.length) focusTile(0); }, rt: () => { if (!overlayStack.length) focusTile(tiles().length - 1); },
};
// let an open overlay (the screen editor) take over LB / RB / X / Y
for (const k of ['lb', 'rb', 'x', 'y']) { const orig = PAD_ACTIONS[k]; PAD_ACTIONS[k] = () => { if (window.padHook && window.padHook(k)) return; if (orig) orig(); }; }
const REPEAT = new Set(['up', 'down', 'left', 'right']);
function readPads() {
  const out = new Set();
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
  const dz = PAD_STICK[cfg.padStick] || PAD_STICK.normal;
  for (const gp of pads) {
    const b = (i) => gp.buttons[i] && gp.buttons[i].pressed;
    const ax = gp.axes || [];
    // Many DirectInput pads report the D-pad as a "hat" on axis 9.
    let hat = null;
    if (gp.mapping !== 'standard' && ax.length > 9 && ax[9] >= -1.05 && ax[9] <= 1.05) hat = ax[9];
    if (b(12) || ax[1] < -dz || (hat !== null && (hat < -0.9 || hat > 0.9))) out.add('up');
    if (b(13) || ax[1] > dz || (hat !== null && hat > 0 && hat < 0.3)) out.add('down');
    if (b(14) || ax[0] < -dz || (hat !== null && hat > 0.55 && hat < 0.9)) out.add('left');
    if (b(15) || ax[0] > dz || (hat !== null && hat > -0.6 && hat < -0.2)) out.add('right');
    if (b(0)) out.add('a'); if (b(1)) out.add('b'); if (b(2)) out.add('x');
    if (b(3)) out.add('y'); if (b(9)) out.add('menu'); if (b(4)) out.add('lb'); if (b(5)) out.add('rb');
    // triggers are analog on most pads: count a half pull as a press
    const trig = (i) => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
    if (trig(6)) out.add('lt'); if (trig(7)) out.add('rt');
  }
  return out;
}
// After switching user TV Home reloads while A is often still held: that press must not open anything.
let padQuietUntil = 0;
try { if (sessionStorage.getItem('tvhome.switched')) { sessionStorage.removeItem('tvhome.switched'); padQuietUntil = performance.now() + 1500; } } catch {}
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.repeat || performance.now() < padQuietUntil)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
function padLoop(t) {
  if (document.hasFocus()) {
    const p = readPads();
    if (p.size) hideMouse();
    for (const k of Object.keys(PAD_ACTIONS)) {
      const s = padState[k] || (padState[k] = { down: false, next: 0 });
      if (p.has(k)) {
        if (t < padQuietUntil) { s.down = true; s.next = Infinity; }
        else if (!s.down) { s.down = true; s.next = t + (PAD_SPEEDS[cfg.padSpeed] || PAD_SPEEDS.normal)[0]; PAD_ACTIONS[k](); }
        else if (REPEAT.has(k) && t >= s.next) { s.next = t + (PAD_SPEEDS[cfg.padSpeed] || PAD_SPEEDS.normal)[1]; PAD_ACTIONS[k](); }
      } else s.down = false;
    }
  }
  requestAnimationFrame(padLoop);
}
requestAnimationFrame(padLoop);
function prettyPad(id) {
  const s = id.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim();
  return /xinput|xbox/i.test(id) ? 'Controller' : (s || 'Controller');
}
// the list in Settings > Controller settings
function renderPads() {
  const pads = [...((navigator.getGamepads && navigator.getGamepads()) || [])].filter(Boolean);
  const rows = pads.map((gp) => {
    const name = gp.id.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim() || 'Controller';
    const pressed = gp.buttons.some((b) => b.pressed);
    return { name: `🎮 ${name}`, state: pressed ? 'Button pressed' : 'Connected', pressed };
  });
  const box = $('#padList'), key = JSON.stringify(rows);
  if (box.dataset.key === key) return;
  box.dataset.key = key; box.textContent = '';
  if (!rows.length) { box.innerHTML = '<div class="note">No controller detected.</div>'; return; }
  rows.forEach((r) => {
    const row = document.createElement('div'); row.className = 'wide'; row.style.cssText = 'gap:12px;border-radius:12px';
    const n = document.createElement('span'), s = document.createElement('small');
    n.textContent = r.name; s.textContent = r.state; s.style.cssText = 'flex:none;opacity:' + (r.pressed ? 1 : 0.6);
    row.append(n, s); box.append(row);
  });
}
renderPads();
setInterval(() => { if (settingsPage && settingsPage.id === 'xboxGroup') renderPads(); }, 150);
window.addEventListener('gamepadconnected', renderPads);
window.addEventListener('gamepaddisconnected', renderPads);
window.addEventListener('gamepadconnected', (e) => {
  $('#padName').textContent = `🎮 ${prettyPad(e.gamepad.id)} connected`;
  toast('🎮 Controller connected');
  if (!overlayStack.length && !document.activeElement.matches('[data-nav]')) focusTile(lastTile);
});
window.addEventListener('gamepaddisconnected', () => {
  const left = [...(navigator.getGamepads() || [])].filter(Boolean);
  if (!left.length) { $('#padName').textContent = ''; toast('Controller disconnected'); }
});

/* ---------------- Mouse: hide cursor when idle ---------------- */
// It also disappears at once when the keyboard or a controller is used, until the mouse is moved again.
let idleTimer, lastMouse = '';
function hideMouse() { clearTimeout(idleTimer); document.body.classList.add('idle'); }
// scrolling and animations can send mouse events while the mouse lies still: those don't count
function mouseMoved(e) { return `${e.screenX},${e.screenY}` !== lastMouse; }
document.addEventListener('keydown', hideMouse, true);
document.addEventListener('mousemove', (e) => {
  if (!mouseMoved(e)) return;
  lastMouse = `${e.screenX},${e.screenY}`;
  document.body.classList.remove('idle');
  clearTimeout(idleTimer); idleTimer = setTimeout(() => document.body.classList.add('idle'), 3000);
});
$$('.overlay').forEach((o) => o.addEventListener('click', (e) => { if (e.target === o && o.id !== 'setup') closeTop(); }));
// Keep focus inside the screen when clicking empty space.
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('[data-nav], input, .panel')) e.preventDefault();
});

/* ---------------- Wallpaper ---------------- */
$('#unsplashKey').value = cfg.unsplashKey || '';
$('#unsplashKey').addEventListener('change', () => { cfg.unsplashKey = $('#unsplashKey').value.trim(); save(); });
$('#btnShuffle').addEventListener('click', async () => {
  cfg.unsplashKey = $('#unsplashKey').value.trim(); save();
  const ok = await Wallpaper.load(cfg.unsplashKey);
  if (!ok) toast("Couldn't load a wallpaper. Check your internet connection");
});

/* ---------------- App running in the background (sent Home from the in-game menu) ---------------- */
let exitBgTimer = 0;
function showBackground(d) {
  const b = $('#btnResume'), x = $('#btnExitBg');
  clearTimeout(exitBgTimer); delete $('#exitBgLabel').dataset.armed; $('#exitBgLabel').textContent = 'Exit';
  if (d && d.name) { $('#resumeName').textContent = 'Resume ' + d.name; b.hidden = false; x.hidden = false; $('#hintResume').hidden = false; }
  else { const had = document.activeElement === b || document.activeElement === x; b.hidden = true; x.hidden = true; $('#hintResume').hidden = true; if (had) focusTile(lastTile); }
}
// first press asks "Sure?", a second press within 3 seconds closes the app
$('#btnExitBg').addEventListener('click', () => {
  const l = $('#exitBgLabel');
  if (!l.dataset.armed) { l.dataset.armed = '1'; l.textContent = 'Sure? Exit'; clearTimeout(exitBgTimer); exitBgTimer = setTimeout(() => { delete l.dataset.armed; l.textContent = 'Exit'; }, 3000); return; }
  delete l.dataset.armed;
  clearTimeout(exitBgTimer); l.textContent = 'Exit'; host && host.exitBackground();
});
$('#btnResume').addEventListener('click', () => host && host.resumeBackground());
if (host) { host.onToast(toast); host.onBackground(showBackground); host.getBackground().then(showBackground).catch(() => {}); }

/* ---------------- Start ---------------- */
applyMotion();
applyTheme();
tick();
setInterval(tick, 1000);
renderTiles();
// entrance: header, then tiles one after another
$('.top').classList.add('enter'); $('.hints').classList.add('enter');
tiles().forEach((t, i) => { t.classList.add('enter'); t.style.animationDelay = `${0.15 + i * 0.05}s`; t.addEventListener('animationend', () => { t.classList.remove('enter'); t.style.animationDelay = ''; }, { once: true }); });
focusTile(0);
Wallpaper.load(cfg.unsplashKey);
