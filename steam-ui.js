// Install status, sign-in and Play button, all inside TV Home.
(() => {
  const h = window.tvhost; if (!h || !h.onSteamState) return;
  const q = (s) => document.querySelector(s);
  let st = { phase: 'idle' }, hideTimer = null;
  function render(s) {
    const was = st.phase; st = s;
    const idle = s.phase === 'idle', busy = s.phase === 'working', pct = typeof s.pct === 'number';
    q('#dl').hidden = idle; q('#dlPill').hidden = idle;
    clearTimeout(hideTimer);
    if (idle) return;
    if (s.phase === 'done') hideTimer = setTimeout(() => { q('#dlPill').hidden = true; }, 5000);
    const line = `${s.name}: ${s.text}${busy && pct ? ' ' + s.pct.toFixed(1) + '%' : ''}`;
    q('#dlText').textContent = line; q('#dlPill').textContent = s.phase === 'done' ? `${s.name} is ready to play` : line;
    q('#dlBar').hidden = !busy; if (pct) q('#dlBar').value = s.pct; else q('#dlBar').removeAttribute('value');
    q('#dlAuth').hidden = s.phase !== 'auth';
    q('#dlCancel').hidden = !busy; q('#dlRetry').hidden = s.phase !== 'error'; q('#dlPlay').hidden = s.phase !== 'done';
    if (was !== s.phase && s.phase === 'done') { toast(`${s.name} installed`); loadGames(false, true); }
    if (was !== s.phase && s.phase === 'error') toast(line);
  }
  const start = async (cred) => { const e = await h.steamInstall(st.id, st.name, cred); if (e) toast(e); };
  q('#dlSign').onclick = () => {
    start({ user: q('#dlUser').value, pass: q('#dlPass').value, code: q('#dlCode').value });
    q('#dlPass').value = q('#dlCode').value = '';
  };
  q('#dlRetry').onclick = () => start();
  q('#dlCancel').onclick = () => h.steamCancel();
  q('#dlPlay').onclick = () => launch({ name: st.name, type: 'uri', target: `steam://rungameid/${st.id}`, color: '#1b2838', image: null });
  q('#dlPill').onclick = () => openInstall();
  h.onSteamState(render); h.steamState().then(render);

  const list = q('#unList'), toggle = q('#unToggle'), search = q('#installId');
  const trash = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';
  let installNote = '';
  const filter = () => {
    const t = search.value.trim().toLowerCase();
    [...list.children].forEach((b) => { if (b.dataset.name) b.hidden = !b.dataset.name.includes(t); });
  };
  search.addEventListener('input', filter);
  function mode(on) {
    if (on === !list.hidden) return;
    const note = q('#installNote');
    if (on) { installNote = note.textContent; note.textContent = 'Pick a game to uninstall it.'; }
    else note.textContent = installNote;
    list.hidden = !on; q('#installGrid').hidden = on; q('#installGo').hidden = on;
    toggle.textContent = on ? 'Back to install' : 'Uninstall games';
    toggle.classList.toggle('danger', !on);
  }
  async function fill() {
    const games = (await h.steamGames()).games;
    list.textContent = games.length ? '' : 'No installed Steam games.';
    games.forEach((g) => {
      const b = document.createElement('button');
      b.className = 'game has-art un'; b.dataset.nav = ''; b.dataset.name = g.name.toLowerCase();
      b.setAttribute('aria-label', 'Uninstall ' + g.name);
      b.innerHTML = '<span class="gname"></span><span class="trash">' + trash + '<span></span></span>';
      const name = b.querySelector('.gname'), hint = b.querySelector('.trash span');
      name.textContent = g.name;
      const art = (f) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.id}/${f}.jpg`;
      askArt(g.id, 'tall').then((own) => tryPictures([own, art('library_600x900'), art('header')].filter(Boolean),
        (_src, img) => { b.prepend(img); b.classList.add('portrait'); }));
      let armed = false, busy = false;
      const disarm = () => { if (!busy) { armed = false; hint.textContent = ''; b.classList.remove('armed'); } };
      b.onblur = b.onmouseleave = disarm;
      b.onclick = async () => {
        if (busy) return;
        if (!armed) { armed = true; b.classList.add('armed'); hint.textContent = 'Press again to confirm'; b.focus(); return; }
        busy = true; hint.textContent = 'Uninstalling…';
        const err = await h.steamUninstall(g.id);
        toast(err || `${g.name} uninstalled`);
        await fill(); toggle.focus(); loadGames(false, true);
      };
      list.append(b);
    });
    filter();
  }
  toggle.onclick = () => { const on = list.hidden; mode(on); if (on) fill(); };
  // the panel always opens on the install list
  new MutationObserver(() => { if (q('#install').hidden) mode(false); }).observe(q('#install'), { attributes: true, attributeFilter: ['hidden'] });
})();

// Shut down the PC: the first press arms the button, the second one confirms.
(() => {
  const b = document.querySelector('#btnShutdown'), label = b.textContent;
  let armed = false;
  const disarm = () => { armed = false; b.textContent = label; };
  b.onblur = disarm;
  b.onclick = async () => {
    if (!armed) { armed = true; b.textContent = 'Press again to shut down'; b.focus(); return; }
    disarm();
    const err = window.tvhost ? await window.tvhost.shutdownPc() : 'Shutting down only works in the app.';
    if (err) toast(err);
  };
})();
