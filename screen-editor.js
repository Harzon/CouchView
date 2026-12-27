// Screen editor: arrange screens, change resolution / refresh rate / orientation, set the main screen, save as a profile.
(() => {
  const h = window.tvhost; if (!h || !h.screensEditorState) return;
  const q = (s) => document.querySelector(s), stage = q('#seStage');
  const ORI = ['Landscape', 'Portrait', 'Landscape (flipped)', 'Portrait (flipped)'];
  let draft = [], modes = {}, sel = 0, raw = [], pending = null, busy = false;
  const eff = (d) => (d.o % 2 ? { w: d.nh, h: d.nw } : { w: d.nw, h: d.nh });
  const on = () => draft.filter((d) => !d.off);
  const note = (t) => { q('#seNote').textContent = t; };

  async function load() {
    const r = await h.screensEditorState();
    if (r.error) { note(r.error); return false; }
    raw = r.displays;
    draft = r.displays.map((d) => ({ ...d, nw: d.o % 2 ? d.h : d.w, nh: d.o % 2 ? d.w : d.h, off: false }));
    modes = {};
    for (const d of draft) modes[d.dev] = (r.modes[d.dev] || []).map((m) => (d.o % 2 ? { w: m.h, h: m.w, hz: m.hz } : m));
    sel = Math.max(0, draft.findIndex((d) => d.primary)); draw(); return true;
  }
  const resList = (d) => [...new Map((modes[d.dev] || []).map((m) => [m.w + 'x' + m.h, m])).values()].sort((a, b) => a.w * a.h - b.w * b.h || a.w - b.w);
  const hzList = (d) => (modes[d.dev] || []).filter((m) => m.w === d.nw && m.h === d.nh).map((m) => m.hz).sort((a, b) => a - b);

  function draw() {
    stage.textContent = '';
    const W = stage.clientWidth || 900, H = stage.clientHeight || 300;
    const bx = draft.map((d) => ({ d, ...eff(d) }));
    const x0 = Math.min(...bx.map((b) => b.d.x)), y0 = Math.min(...bx.map((b) => b.d.y));
    const x1 = Math.max(...bx.map((b) => b.d.x + b.w)), y1 = Math.max(...bx.map((b) => b.d.y + b.h));
    const sc = Math.min((W - 60) / Math.max(1, x1 - x0), (H - 40) / Math.max(1, y1 - y0)) * 0.9;
    const ox = (W - (x1 - x0) * sc) / 2 - x0 * sc, oy = (H - (y1 - y0) * sc) / 2 - y0 * sc;
    stage._k = { sc, ox, oy };
    bx.forEach(({ d, w, hh = d.nh }, i) => {
      const s = eff(d), el = document.createElement('div');
      el.style.cssText = `position:absolute;left:${d.x * sc + ox}px;top:${d.y * sc + oy}px;width:${s.w * sc}px;height:${s.h * sc}px;box-sizing:border-box;` +
        `border-radius:8px;background:${d.off ? 'rgba(120,120,130,.25)' : 'rgba(255,255,255,.88)'};color:#111;display:flex;flex-direction:column;align-items:center;justify-content:center;` +
        `cursor:grab;overflow:hidden;text-align:center;line-height:1.2;outline:${i === sel ? '4px solid #1db954' : '1px solid rgba(0,0,0,.4)'};outline-offset:-2px;opacity:${d.off ? .6 : 1}`;
      el.innerHTML = `<b style="font-size:${Math.max(18, Math.min(56, s.h * sc * .4))}px"></b><small></small>`;
      el.firstChild.textContent = (/(\d+)$/.exec(d.dev) || [0, i + 1])[1];
      el.lastChild.textContent = `${d.name || d.dev} ${d.off ? '(disabled)' : d.primary ? '· Primary' : ''}`;
      el.onpointerdown = (e) => { sel = i; drag(e, d, el, sc); sync(); };
      stage.append(el);
    });
    sync();
  }
  function sync() {
    const d = draft[sel]; if (!d) return;
    q('#seRes').textContent = `${d.nw}×${d.nh}`; q('#seHz').textContent = `${d.hz} Hz`;
    q('#seOri').textContent = ORI[d.o] || 'Landscape'; q('#seOff').textContent = d.off ? 'Enable' : 'Disable';
    const dim = (el, v) => { el.setAttribute('aria-disabled', String(v)); el.style.opacity = v ? '.45' : ''; };
    dim(q('#sePrimary'), d.primary || d.off); dim(q('#seOff'), d.primary);
    [...stage.children].forEach((el, i) => { el.style.outline = i === sel ? '4px solid #1db954' : '1px solid rgba(0,0,0,.4)'; });
    note(`Screen ${(/(\d+)$/.exec(d.dev) || [0, sel + 1])[1]} selected. Drag to arrange · LB / RB switch screen · Y main screen · X enable / disable · B close`);
  }
  function drag(e, d, el, sc) {
    const sx = e.clientX, sy = e.clientY, ox = d.x, oy = d.y, me = eff(d);
    const others = draft.filter((o) => o !== d && !o.off).map((o) => ({ ...o, ...eff(o) }));
    el.setPointerCapture(e.pointerId); el.style.cursor = 'grabbing';
    const snap = (v, c) => { const t = 28 / sc; let best = v, bd = t; for (const x of c) if (Math.abs(x - v) < bd) { bd = Math.abs(x - v); best = x; } return best; };
    el.onpointermove = (m) => {
      let x = ox + (m.clientX - sx) / sc, y = oy + (m.clientY - sy) / sc;
      x = snap(x, others.flatMap((o) => [o.x - me.w, o.x + o.w, o.x, o.x + o.w - me.w]));
      y = snap(y, others.flatMap((o) => [o.y - me.h, o.y + o.h, o.y, o.y + o.h - me.h]));
      d.x = Math.round(x); d.y = Math.round(y);
      el.style.left = d.x * sc + stage._k.ox + 'px'; el.style.top = d.y * sc + stage._k.oy + 'px';
    };
    el.onpointerup = () => { el.onpointermove = el.onpointerup = null; draw(); };
  }
  const step = (list, cur, dir) => list[Math.min(list.length - 1, Math.max(0, list.indexOf(cur) + dir))];
  function setRes(dir) {
    const d = draft[sel], list = resList(d); if (!list.length) return;
    const i = list.findIndex((m) => m.w === d.nw && m.h === d.nh), m = list[Math.min(list.length - 1, Math.max(0, (i < 0 ? 0 : i) + dir))];
    d.nw = m.w; d.nh = m.h;
    const hz = hzList(d); d.hz = hz.includes(d.hz) ? d.hz : hz[hz.length - 1]; draw();
  }
  const setHz = (dir) => { const d = draft[sel], l = hzList(d); if (l.length) { d.hz = step(l, d.hz, dir); sync(); } };
  q('#seResP').onclick = () => setRes(-1); q('#seResN').onclick = () => setRes(1);
  q('#seRes').onclick = () => setRes(1);
  q('#seHzP').onclick = () => setHz(-1); q('#seHzN').onclick = () => setHz(1); q('#seHz').onclick = () => { const d = draft[sel], l = hzList(d); d.hz = l[(l.indexOf(d.hz) + 1) % l.length]; sync(); };
  q('#seOri').onclick = () => { const d = draft[sel]; d.o = (d.o + 1) % 4; draw(); };
  q('#sePrimary').onclick = () => { const d = draft[sel]; if (d.primary) return note('This is already the main screen.'); if (d.off) return note('Enable this screen first.'); const dx = d.x, dy = d.y; draft.forEach((o) => { o.primary = o === d; o.x -= dx; o.y -= dy; }); draw(); };
  q('#seOff').onclick = () => { const d = draft[sel]; if (d.primary) return note("The main screen can't be disabled. Set another screen as primary first."); d.off = !d.off; draw(); };

  const layout = () => { // sendable layout with the main screen at 0,0
    const p = on().find((d) => d.primary); if (!p) return null;
    return on().map((d) => { const s = eff(d); return { dev: d.dev, x: d.x - p.x, y: d.y - p.y, w: s.w, h: s.h, hz: d.hz, o: d.o, bpp: d.bpp, primary: d.primary, name: d.name }; });
  };
  async function apply() {
    if (busy) return; const l = layout(); if (!l) return note('Keep one screen enabled as the main screen.');
    busy = true; q('#seApply').disabled = true; note('Applying…');
    const before = raw, err = await h.screensApplyLayout(l);
    busy = false; q('#seApply').disabled = false;
    if (err) { note(err); toast(err); await load(); return; }
    await new Promise((r) => setTimeout(r, 1200)); await load();
    let left = 15; q('#seKeep').hidden = false;
    const tick = () => { q('#seKeepText').textContent = `Keep these screen settings? Reverting in ${left}s…`; };
    tick(); pending = { before, timer: setInterval(() => { left--; if (left <= 0) revert(); else tick(); }, 1000) };
    q('#seKeepYes').focus();
  }
  function done() { if (pending) { clearInterval(pending.timer); pending = null; } q('#seKeep').hidden = true; }
  async function revert() {
    const p = pending; if (!p) return; done(); note('Reverting…');
    const err = await h.screensApplyLayout(p.before); await new Promise((r) => setTimeout(r, 1200)); await load(); toast(err || 'Screen settings reverted');
  }
  q('#seApply').onclick = apply; q('#seKeepYes').onclick = () => { done(); toast('Screen settings kept'); q('#seApply').focus(); }; q('#seKeepNo').onclick = revert;
  q('#seReset').onclick = load;
  q('#seDetect').onclick = async () => { note('Looking for screens…'); await h.screensDetect(); await new Promise((r) => setTimeout(r, 3000)); await load(); };
  new MutationObserver(() => { if (q('#screenEditor').hidden && pending) revert(); }).observe(q('#screenEditor'), { attributes: true, attributeFilter: ['hidden'] });
  // Controller: LB / RB switch screen, Y = set as primary, X = disable / enable (only while the editor is open)
  window.padHook = (k) => {
    if (q('#screenEditor').hidden || !draft.length) return false;
    if (typeof oskTarget !== 'undefined' && oskTarget) return false; // typing on the on-screen keyboard
    if (k === 'lb' || k === 'rb') { sel = (sel + (k === 'rb' ? 1 : draft.length - 1)) % draft.length; draw(); return true; }
    if (capturing) return true;
    if (k === 'y') { q('#sePrimary').click(); return true; }
    if (k === 'x') { q('#seOff').click(); return true; }
    return false;
  };
  // The profile being edited (id is null for a new one) and its keyboard shortcut
  let cur = { id: null, hotkey: null }, capturing = false, delArmed = false;
  function curUI() {
    q('#shKey').textContent = capturing ? 'Press keys… (Esc cancel, Backspace remove)' : 'Shortcut: ' + (cur.hotkey || 'none');
    q('#seDelete').hidden = !cur.id; q('#seSave').textContent = cur.id ? 'Save changes' : 'Save as profile';
    delArmed = false; q('#seDelete').textContent = 'Delete';
  }
  q('#shKey').onclick = () => { capturing = true; curUI(); };
  const KEYS = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Space: 'Space' };
  async function setKey(accel) {
    if (cur.id) {
      const r = await h.screensSetHotkey(cur.id, accel);
      if (r.error) { note(r.error); toast(r.error); return curUI(); }
      if (window.refreshScreenProfiles) window.refreshScreenProfiles();
    }
    cur.hotkey = accel; curUI();
    toast(accel ? (cur.id ? `${accel} switches to this profile` : `${accel} will be used once you save`) : 'Shortcut removed');
  }
  window.addEventListener('keydown', (e) => {
    if (!capturing) return; e.preventDefault(); e.stopPropagation();
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
    capturing = false;
    if (e.key === 'Escape') return curUI();
    if (e.key === 'Backspace' || e.key === 'Delete') return setKey(null);
    const c = e.code, key = /^Key[A-Z]$/.test(c) ? c[3] : /^Digit\d$/.test(c) ? c[5] : /^F\d+$/.test(c) ? c : KEYS[c];
    if (!key) { note('That key can’t be used. Try a letter, number, arrow or function key.'); return curUI(); }
    setKey([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super', key].filter(Boolean).join('+'));
  }, true);
  q('#seSave').onclick = async () => {
    const l = layout(); if (!l) return note('Keep one screen enabled as the main screen.');
    const r = await h.screensSaveLayout(q('#seName').value, l, cur.id, cur.hotkey);
    if (r.error && !r.id) return note(r.error);
    if (r.id) cur.id = r.id; if (r.error) { cur.hotkey = (r.list.find((p) => p.id === r.id) || {}).hotkey || null; note(r.error); toast(r.error); }
    else toast(cur.id ? 'Profile saved' : 'Profile saved');
    curUI(); if (window.refreshScreenProfiles) window.refreshScreenProfiles();
  };
  q('#seDelete').onclick = async () => {
    if (!delArmed) { delArmed = true; q('#seDelete').textContent = 'Press again to delete'; return; }
    await h.screensDelete(cur.id); toast('Profile deleted'); if (window.refreshScreenProfiles) window.refreshScreenProfiles(); closeTop();
  };
  q('#seDelete').onblur = () => { delArmed = false; q('#seDelete').textContent = 'Delete'; };
  // Put a saved profile's layout on top of the current screens
  function overlay(p) {
    const byDev = new Map(p.displays.map((d) => [d.dev, d]));
    draft.forEach((d) => { const s = byDev.get(d.dev); if (!s) { d.off = true; d.primary = false; return; }
      Object.assign(d, { o: s.o, nw: s.o % 2 ? s.h : s.w, nh: s.o % 2 ? s.w : s.h, hz: s.hz, x: s.x, y: s.y, primary: s.primary, off: false }); });
    for (const s of p.displays) if (!draft.some((d) => d.dev === s.dev)) { // a screen that is switched off right now
      const nw = s.o % 2 ? s.h : s.w, nh = s.o % 2 ? s.w : s.h; draft.push({ ...s, nw, nh, off: false }); modes[s.dev] = [{ w: nw, h: nh, hz: s.hz }]; }
    if (!draft.some((d) => !d.off && d.primary)) { const f = draft.find((d) => !d.off); if (f) f.primary = true; }
    sel = Math.max(0, draft.findIndex((d) => d.primary && !d.off));
  }
  window.openScreenEditor = async (id) => {
    cur = { id: null, hotkey: null }; capturing = false; q('#seName').value = ''; curUI();
    closeAll(); openOverlay(q('#screenEditor'), q('#seApply'));
    if (!(await load())) return;
    if (typeof id === 'string') { const p = await h.screensGet(id);
      if (p) { overlay(p); draw(); cur = { id: p.id, hotkey: p.hotkey || null }; q('#seName').value = p.name; curUI(); } }
    q('#seApply').focus();
  };
})();
