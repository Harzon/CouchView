// First-run setup: a few short steps shown once, and again from Settings > System.
(() => {
  const q = (s) => document.querySelector(s);
  const DONE = 'tvhome.setupDone', STEP = 'tvhome.setupStep';
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} };
  const box = q('#setup'), pages = [...box.querySelectorAll('.setup-page')], msgs = [...box.querySelectorAll('.setup-msg')], last = pages.length - 1;
  const press = (b, on) => b.setAttribute('aria-pressed', String(on));
  let step = 0, menuOn = true;
  async function paint() {
    box.querySelectorAll('[data-lang]').forEach((b) => press(b, b.dataset.lang === (cfg.lang || 'en')));
    box.querySelectorAll('[data-theme-v]').forEach((b) => press(b, b.dataset.themeV === cfg.theme));
    box.querySelectorAll('[data-clock]').forEach((b) => press(b, (b.dataset.clock === '24') === cfg.clock24));
    box.querySelectorAll('[data-pad]').forEach((b) => press(b, q(`#${b.dataset.pad} [data-v="${b.dataset.v}"]`).getAttribute('aria-pressed') === 'true'));
    await paintScreens();
    press(q('#suSound'), cfg.sound !== false);
    q('#suStartup').hidden = !host;
    menuOn = host && host.padGetMenu ? await host.padGetMenu() : cfg.inGameMenu !== false;
    press(q('#suMenu'), menuOn);
    if (host) {
      const mode = await host.getStartup();
      press(q('#suOpen'), mode === 'open' || mode === true); press(q('#suTray'), mode === 'tray');
    }
  }
  function show(n, onContinue) {
    step = Math.max(0, Math.min(last, n));
    write(STEP, step);
    pages.forEach((p, i) => { p.hidden = i !== step; });
    msgs.forEach((m, i) => { m.hidden = i !== step; });
    q('#suBack').hidden = step === 0;
    q('#suSkip').hidden = step === last;
    q('#suNext').hidden = step === last;
    q('#suFinish').hidden = step !== last;
    q('#suTitle').textContent = pages[step].dataset.title;
    const go = q(step === last ? '#suFinish' : '#suNext');
    const first = onContinue ? go : chosenIn(pages[step]) || go;
    first.focus({ preventScroll: true });
    first.scrollIntoView({ block: 'nearest' });
  }
  // the choice already made on a page, otherwise its first control
  const chosenIn = (page) => page.querySelector('[aria-pressed="true"]:not(.toggle)') || page.querySelector('input, [data-nav]');
  // right goes from the choices to Continue, left comes back
  function move(dir, cur) {
    const go = q(step === last ? '#suFinish' : '#suNext'), page = pages[step];
    const pair = cur.closest('.pair');
    if (dir === 'right' && page.contains(cur) && !(pair && cur.nextElementSibling)) { go.focus(); return true; }
    if (dir === 'left' && cur === go) {
      const to = chosenIn(page);
      if (to) { to.focus(); to.scrollIntoView({ block: 'nearest' }); return true; }
    }
    return false;
  }
  async function paintScreens() {
    const list = q('#suScreens'), can = !!(host && host.screensList);
    q('#suNewScreen').hidden = !can;
    if (!can) { list.textContent = 'Screen profiles work in the Windows app.'; return; }
    const profiles = await host.screensList();
    list.replaceChildren(...profiles.map((p) => {
      const b = document.createElement('button'); b.className = 'row'; b.dataset.nav = ''; b.textContent = p.name;
      b.onclick = () => window.openScreenEditor && window.openScreenEditor(p.id); // select one to edit it
      return b;
    }));
    if (!profiles.length) list.textContent = 'No profiles yet.';
  }
  q('#suNewScreen').onclick = () => window.openScreenEditor && window.openScreenEditor();
  // a profile saved in the editor shows up in the setup list too
  let watching = false;
  function watchScreens() {
    const prev = window.refreshScreenProfiles;
    if (watching || !prev) return;
    watching = true;
    let count = null;
    window.refreshScreenProfiles = async () => {
      await prev();
      const n = host && host.screensList ? (await host.screensList()).length : 0;
      if (!box.hidden && n !== count) await paintScreens();
      count = n;
    };
  }
  async function open(at) {
    profileLock = true; // nothing else opens or closes it until it is finished or skipped
    watchScreens();
    await paint();
    openOverlay(box);
    let picked = false;
    try { picked = !!sessionStorage.getItem('tvhome.setupPicked'); sessionStorage.removeItem('tvhome.setupPicked'); } catch {}
    show(at || 0, picked);
  }
  function finish() {
    write(DONE, '1'); write(STEP, null);
    profileLock = false; closeTop();
  }
  window.Setup = { open: () => open(0), move, back: () => { if (step > 0) show(step - 1); } };

  q('#suNext').onclick = () => { show(step + 1); };
  q('#suBack').onclick = () => show(step - 1);
  q('#suSkip').onclick = finish;
  q('#suFinish').onclick = finish;
  box.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.lang === (cfg.lang || 'en')) return q('#suNext').focus();
    cfg.lang = b.dataset.lang; save(); write(STEP, 0); // say hello again in the new language
    try { sessionStorage.setItem('tvhome.switched', '1'); sessionStorage.setItem('tvhome.setupPicked', '1'); } catch {}
    if (host && host.reloadHome) host.reloadHome(); else location.reload();
  }));
  box.querySelectorAll('[data-theme-v]').forEach((b) => b.addEventListener('click', () => { cfg.theme = b.dataset.themeV; save(); applyTheme(); paint(); }));
  box.querySelectorAll('[data-clock]').forEach((b) => b.addEventListener('click', () => { cfg.clock24 = b.dataset.clock === '24'; save(); tick(); paint(); }));
  // the same two choices as in Settings, so let the Settings buttons do the work
  box.querySelectorAll('[data-pad]').forEach((b) => b.addEventListener('click', () => { q(`#${b.dataset.pad} [data-v="${b.dataset.v}"]`).click(); paint(); }));
  q('#suMenu').onclick = async () => {
    const on = !menuOn;
    menuOn = cfg.inGameMenu = host && host.padSetMenu ? await host.padSetMenu(on) : on;
    save(); press(q('#suMenu'), menuOn); q('#btnPadMenu').setAttribute('aria-pressed', String(menuOn));
  };
  q('#suSound').onclick = () => { cfg.sound = cfg.sound === false; save(); applySound(); paint(); };
  [['#suOpen', 'open'], ['#suTray', 'tray']].forEach(([id, mode]) => {
    q(id).onclick = async () => { await host.setStartup(q(id).getAttribute('aria-pressed') === 'true' ? 'off' : mode); paint(); };
  });
  q('#btnSetup').addEventListener('click', () => { profileLock = false; closeAll(); open(0); });

  // first start: wait until "Who's watching?" has been answered
  // a language change reloads the page: carry on in the setup, also when it was run again from Settings
  let resume = false;
  try { resume = !!sessionStorage.getItem('tvhome.setupPicked'); } catch {}
  if (!read(DONE) || resume) {
    const t = setInterval(() => {
      if (profileLock || overlayStack.length) return;
      clearInterval(t); open(Number(read(STEP)) || 0);
    }, 250);
  }
})();
