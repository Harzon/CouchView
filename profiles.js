// User profiles. The profile in use keeps its settings in the usual place (tvhome.v1); the others wait in
// tvhome.v1.<id>. Switching swaps them and reloads CouchView.
let profileLock = false; // true while the "Who's watching?" screen at start must be answered
(() => {
  const q = (s) => document.querySelector(s), KEY = 'tvhome.profiles';
  const COLORS = ['#5b8cff', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#e93d82', '#12a594', '#f76b15'];
  const MAX = 8;
  let data = null;
  try { data = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!data || !Array.isArray(data.list)) data = { list: [], active: null, def: null };
  // drop the ready-made "User 1" of older versions; its settings go to the first profile created
  if (data.list.length === 1 && data.list[0].id === 'u1' && data.list[0].name === 'User 1') data = { list: [], active: null, def: null };
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {} };
  store();
  const byId = (id) => data.list.find((u) => u.id === id);
  const current = () => byId(data.active) || data.list[0] || { id: '', name: '' };
  const chosen = () => { try { return !!sessionStorage.getItem('tvhome.chosen'); } catch { return true; } };
  const setChosen = () => { try { sessionStorage.setItem('tvhome.chosen', '1'); } catch {} };

  let switching = false;
  async function switchTo(id) {
    if (switching || !byId(id)) return;
    switching = true; setChosen();
    try {
      // the two controller choices kept by Windows side of CouchView travel with the profile too
      if (host && host.padGetMenu) cfg.inGameMenu = await host.padGetMenu();
      if (host && host.screensGetXbox) cfg.xboxProfile = await host.screensGetXbox();
      const old = data.active, raw = localStorage.getItem(STORE + '.' + id);
      const next = raw ? JSON.parse(raw) : { theme: 'dark', clock24: cfg.clock24, lang: cfg.lang, browser: cfg.browser, apps: clone(DEFAULT_APPS) };
      next.unsplashKey = cfg.unsplashKey; // one key for everybody
      if (byId(old)) localStorage.setItem(STORE + '.' + old, JSON.stringify(cfg));
      localStorage.setItem(STORE, JSON.stringify(next));
      localStorage.removeItem(STORE + '.' + id);
      cfg = next; data.active = id; store();
      if (host && host.padSetMenu) await host.padSetMenu(next.inGameMenu !== false);
      if (host && host.screensSetXbox) {
        const x = next.xboxProfile, known = x === '__cycle' || (x && (await host.screensList()).some((p) => p.id === x));
        await host.screensSetXbox(known ? x : null);
      }
      try { sessionStorage.setItem('tvhome.switched', '1'); } catch {}
      if (host && host.reloadHome) host.reloadHome(); else location.reload();
    } catch { switching = false; toast("Couldn't switch the user"); }
  }

  const face = (u) => { const s = document.createElement('span'); s.className = 'face'; s.style.background = u.color; s.textContent = u.name.trim().charAt(0).toUpperCase(); return s; };
  function draw() {
    const row = q('#userRow'); row.textContent = '';
    const card = (node, name, onClick) => {
      const b = document.createElement('button'); b.className = 'user'; b.dataset.nav = '';
      const n = document.createElement('span'); n.textContent = name;
      b.append(node, n); b.onclick = onClick; row.append(b); return b;
    };
    data.list.forEach((u) => {
      const b = card(face(u), u.name, () => {
        if (u.id !== data.active) return switchTo(u.id);
        setChosen(); profileLock = false; closeTop();
      });
      b.dataset.id = u.id;
    });
    if (data.list.length < MAX) card(face({ name: '+', color: '#8a8f9c' }), 'Create a new profile', () => edit(null));
    q('#users h2').textContent = data.list.length ? "Who's watching?" : 'Create your profile';
    const d = byId(data.def);
    q('#userDef2').textContent = 'Default profile: ' + (d ? d.name : 'ask every time');
    q('#userName').textContent = current().name;
    q('#userDel').hidden = data.list.length < 2;
  }
  // the button steps through: ask every time, then each user
  function cycleDefault() {
    const ids = [null, ...data.list.map((u) => u.id)];
    data.def = ids[(ids.indexOf(data.def) + 1) % ids.length]; store(); draw();
  }

  function open() {
    draw();
    openOverlay(q('#users'), q(`#userRow [data-id="${current().id}"]`));
  }

  let editing = null;
  function edit(u) {
    editing = u;
    q('#userEditTitle').textContent = u ? 'Rename user' : 'Create a new profile';
    q('#userInput').value = u ? u.name : '';
    q('#userIsDef').setAttribute('aria-pressed', String(!!u && data.def === u.id));
    openOverlay(q('#userEdit'), q('#userInput'));
  }
  q('#userSave').onclick = () => {
    const name = q('#userInput').value.trim().slice(0, 20);
    if (!name) { toast('Type a name first'); return; }
    const isDef = q('#userIsDef').getAttribute('aria-pressed') === 'true';
    const setDef = (id) => { if (isDef) data.def = id; else if (data.def === id) data.def = null; };
    if (editing) { editing.name = name; setDef(editing.id); store(); draw(); closeTop(); return; }
    const color = COLORS.find((c) => !data.list.some((u) => u.color === c)) || COLORS[0];
    const u = { id: 'u' + Date.now().toString(36), name, color };
    const first = !data.list.length;
    data.list.push(u); setDef(u.id); if (first) data.active = u.id; store(); draw(); closeTop();
    if (first) { setChosen(); profileLock = false; closeTop(); return; }
    q(`#userRow [data-id="${u.id}"]`)?.focus();
  };
  q('#userInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); q('#userSave').click(); } });
  q('#userIsDef').onclick = (e) => { const b = e.currentTarget; b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); };
  q('#userCancel').onclick = () => closeTop();

  q('#userDef2').onclick = cycleDefault;
  q('#btnUser').onclick = open;
  q('#userSwitch').onclick = () => { closeAll(); open(); };
  q('#userRename').onclick = () => edit(current());
  const del = q('#userDel');
  del.onblur = () => { delete del.dataset.armed; del.textContent = 'Delete this user'; };
  del.onclick = async () => {
    if (data.list.length < 2) return;
    if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = 'Press again to delete'; return; }
    const gone = current();
    data.list = data.list.filter((u) => u !== gone);
    if (data.def === gone.id) data.def = null;
    store();
    await switchTo(data.list[0].id);
  };
  draw();
  window.Profiles = { name: () => current().name, rename: (n) => { current().name = n; store(); draw(); } };

  // at every start: open the default profile, or ask
  if (!data.list.length) {
    // new user: the setup comes first, then this screen
    const wait = setInterval(() => {
      let done = false;
      try { done = !!localStorage.getItem('tvhome.setupDone'); } catch { done = true; }
      if (!done || profileLock || overlayStack.length) return;
      clearInterval(wait); open(); profileLock = true;
    }, 250);
  } else if (!chosen()) {
    if (byId(data.def)) { if (data.def !== data.active) switchTo(data.def); else setChosen(); }
    else { open(); profileLock = true; }
  }
})();
