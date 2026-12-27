(() => {
  const $ = (s) => document.querySelector(s);
  let mode = 'main'; // 'main' (Resume / Exit) or 'confirm' (Go back / Exit)
  let sel = 0;       // main: 0 Resume, 1 Home, 2 Exit (red) — confirm: 0 Go back, 1 Exit
  let prev = 0;
  let closing = false;
  let clock24 = false;
  try { const c = JSON.parse(localStorage.getItem('tvhome.v1') || '{}'); clock24 = !!c.clock24; } catch {}

  function tick() {
    const d = new Date(), h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
    $('#greet').textContent = h < 5 ? 'GOOD NIGHT' : h < 12 ? 'GOOD MORNING' : h < 17 ? 'GOOD AFTERNOON' : h < 22 ? 'GOOD EVENING' : 'GOOD NIGHT';
    if (clock24) $('#clock').textContent = `${String(h).padStart(2, '0')}:${m}`;
    else $('#clock').innerHTML = `${h % 12 || 12}:${m}<small>${h < 12 ? 'AM' : 'PM'}</small>`;
    $('#date').textContent = d.toLocaleDateString(({ ar: 'ar-u-nu-latn', fr: 'fr', es: 'es', de: 'de', tr: 'tr', ru: 'ru' })[window.UI_LANG], { weekday: 'long', month: 'long', day: 'numeric' });
  }
  tick(); setInterval(tick, 10000);
  try { SFX.setEnabled(JSON.parse(localStorage.getItem('tvhome.v1') || '{}').sound !== false); } catch {}

  function paint() {
    const pair = mode === 'main' ? ['#bResume', '#bHome', '#bExit'] : ['#bBack', '#bConfirm'];
    ['#bResume', '#bHome', '#bExit', '#bBack', '#bConfirm'].forEach((s) => $(s).classList.remove('sel'));
    $(pair[sel]).classList.add('sel');
    $('#panel').classList.toggle('away', mode === 'confirm');
    $('#dialog').hidden = mode !== 'confirm';
  }
  // plays the opening animation backwards (panel slides down, blur fades out), then runs `then`
  function animateOut(then, exiting) {
    if (closing) return; closing = true;
    document.body.classList.add('closing');
    if (exiting) SFX.exit(); else SFX.overlayClose();
    document.body.classList.remove('in');
    $('#panel').classList.add('away');
    setTimeout(then, 320);
  }
  function goHome() { animateOut(() => window.tvoverlay.home()); }
  function resume() { animateOut(() => window.tvoverlay.resume()); }
  function activate() {
    if (closing) return;
    if (mode === 'main') {
      if (sel === 0) resume();
      else if (sel === 1) goHome();
      else { SFX.select(); mode = 'confirm'; sel = 0; paint(); }
    }
    else if (sel === 0) { SFX.back(); mode = 'main'; sel = 2; paint(); }
    else animateOut(() => window.tvoverlay.exit(), true);
  }
  function back() { if (closing) return; if (mode === 'confirm') { SFX.back(); mode = 'main'; sel = 2; paint(); } else resume(); }
  const move = (d) => { if (closing) return; const n = Math.max(0, Math.min(mode === 'main' ? 2 : 1, sel + d)); if (n !== sel) { sel = n; SFX.move(); } paint(); };

  window.tvoverlay.onData((d) => {
    $('#title').textContent = d.title || '';
    if (d.shot) $('#bg').style.backgroundImage = `url("${d.shot}")`;
    prev = d.mask || 0;
    paint();
    // show the window only once the picture has loaded, so it never flashes black
    const go = () => window.tvoverlay.ready();
    if (d.shot) { const im = new Image(); im.onload = im.onerror = go; im.src = d.shot; } else go();
  });
  window.tvoverlay.onStart(() => { SFX.overlayOpen(); requestAnimationFrame(() => document.body.classList.add('in')); });
  window.tvoverlay.onClose(() => resume());
  // controller buttons arrive from the helper (XInput): left 4, right 8, A 0x1000, B 0x2000, left stick 0x10000 / 0x20000
  window.tvoverlay.onPad((mask) => {
    const down = (b) => (mask & b) && !(prev & b);
    if (down(0x0004) || down(0x10000)) move(-1);   // D-pad or left stick
    if (down(0x0008) || down(0x20000)) move(1);
    if (down(0x1000)) activate();
    if (down(0x2000)) back();
    prev = mask;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') move(-1);
    else if (e.key === 'ArrowRight') move(1);
    else if (e.key === 'Enter' || e.key === ' ') activate();
    else if (e.key === 'Escape') back();
    else return;
    e.preventDefault();
  });
  $('#bResume').onclick = resume;
  $('#bHome').onclick = goHome;
  $('#bExit').onclick = () => { if (closing) return; SFX.select(); mode = 'confirm'; sel = 0; paint(); };
  $('#bBack').onclick = () => { SFX.back(); mode = 'main'; sel = 2; paint(); };
  $('#bConfirm').onclick = () => animateOut(() => window.tvoverlay.exit(), true);
  paint();
})();
