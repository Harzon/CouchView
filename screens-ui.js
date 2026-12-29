// Screen profiles UI (Settings > Screen profiles, plus the Xbox button choice)
(() => {
  const h = window.tvhost; if (!h || !h.screensList) return;
  const q = (s) => document.querySelector(s), list = q('#scrList'), xb = q('#xboxProfile');
  q('#scrGroup').hidden = false; xb.hidden = false;
  const pm = q('#btnPadMenu'); pm.hidden = false; q('#padMenuNote').hidden = false;
  h.padGetMenu().then((on) => pm.setAttribute('aria-pressed', String(on)));
  pm.onclick = async () => pm.setAttribute('aria-pressed', String(await h.padSetMenu(pm.getAttribute('aria-pressed') !== 'true')));
  let profiles = [], xbox = null;
  const xlabel = () => { const p = profiles.find((x) => x.id === xbox); xb.textContent = xbox === '__cycle' ? 'Xbox double-press: switch between all profiles' : p ? 'Xbox double-press: switch to ' + p.name : 'Xbox double-press: only open CouchView'; };
  function draw() {
    list.textContent = '';
    profiles.forEach((p) => {
      const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;align-items:stretch;margin-top:8px';
      const go = document.createElement('button'); go.className = 'wide' + (p.active ? ' primary' : ''); go.dataset.nav = '';
      go.style.cssText = 'flex:1;flex-direction:column;align-items:flex-start;gap:2px;margin:0'; go.innerHTML = '<span></span><small style="opacity:.7"></small>';
      go.children[0].textContent = p.name; go.children[1].textContent = p.summary;
      go.onclick = async () => { go.disabled = true; const e = await h.screensApply(p.id); go.disabled = false; toast(e || p.name + ' applied'); await refresh(); };
      const del = document.createElement('button'); del.className = 'wide'; del.dataset.nav = ''; del.style.cssText = 'width:auto;flex:none;margin:0';
      del.textContent = 'Edit'; del.setAttribute('aria-label', 'Edit ' + p.name);
      del.onclick = () => openScreenEditor(p.id);
      row.append(go, del); list.append(row);
    });
    if (!profiles.length) list.innerHTML = '<div class="note">No profiles yet.</div>';
  }
  async function refresh() { profiles = await h.screensList(); xbox = await h.screensGetXbox(); draw(); xlabel(); }
  q('#scrEdit').onclick = () => openScreenEditor();
  window.refreshScreenProfiles = refresh;
  xb.onclick = async () => { const ids = ['__cycle', ...profiles.map((p) => p.id), null], i = ids.indexOf(xbox);
    xbox = await h.screensSetXbox(ids[(i + 1) % ids.length]); xlabel(); };
  refresh();
})();
