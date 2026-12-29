/* Sound effects, made with the browser's audio engine (no sound files). Shared by CouchView and the in-game menu. */
window.SFX = (() => {
  let ctx = null, out = null, noiseBuf = null;
  let on = true, quietUntil = 0;
  let pop = null; // the button "pop" that is about to play
  const lastAt = {};
  function ac() {
    if (!ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ctx = new C();
      out = ctx.createGain(); out.gain.value = 0.7;
      const comp = ctx.createDynamicsCompressor();
      out.connect(comp); comp.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  function tone({ f, to, dur = 0.1, type = 'sine', vol = 0.12, at = 0 }) {
    const c = ac(); if (!c) return;
    const t = c.currentTime + at;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.03);
  }
  function whoosh({ from, to, dur = 0.35, vol = 0.18, at = 0 }) {
    const c = ac(); if (!c) return;
    if (!noiseBuf) {
      noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = c.currentTime + at;
    const s = c.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.4;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(out); s.start(t); s.stop(t + dur + 0.05);
  }
  // A soft, rounded "bloop": a plain sine with a quick pitch bend. No clicks, no sharp overtones.
  function bloop({ f, to, dur = 0.09, vol = 0.1, at = 0 }) { tone({ f, to, dur, vol, at }); }
  // plays `fn` unless sound is off or the same sound just played
  function play(name, gap, fn, quiet) {
    if (!on) return;
    const now = performance.now();
    if (lastAt[name] && now - lastAt[name] < gap) return;
    lastAt[name] = now;
    if (quiet) quietUntil = now + quiet; // keep the small tick out of the way of bigger sounds
    // one press, one sound: a menu, tab or launch sound replaces the button pop
    if (name !== 'select') clearTimeout(pop);
    fn();
  }
  return {
    setEnabled(v) { on = !!v; },
    // moving focus: a quiet, low, rounded tap
    move()  { if (performance.now() < quietUntil) return; play('move', 35, () => bloop({ f: 700, to: 540, dur: 0.06, vol: 0.075 })); },
    // pressing a button: a soft upward "pop"
    select() { play('select', 80, () => {
      clearTimeout(pop);
      pop = setTimeout(() => { bloop({ f: 480, to: 820, dur: 0.09, vol: 0.11 }); bloop({ f: 720, to: 1100, dur: 0.1, vol: 0.07, at: 0.05 }); }, 60);
    }, 160); },
    // going back: the same pop, downward
    back()  { play('back', 80, () => bloop({ f: 820, to: 430, dur: 0.12, vol: 0.1 }), 160); },
    // Apps <-> Games: two soft rising bloops
    tab()   { play('tab', 100, () => { bloop({ f: 560, to: 760, dur: 0.08, vol: 0.09 }); bloop({ f: 760, to: 1040, dur: 0.1, vol: 0.09, at: 0.06 }); }, 250); },
    menuOpen()  { play('menuOpen', 150, () => { bloop({ f: 440, to: 660, dur: 0.12, vol: 0.09 }); bloop({ f: 660, to: 990, dur: 0.16, vol: 0.09, at: 0.07 }); }, 300); },
    menuClose() { play('menuClose', 150, () => { bloop({ f: 990, to: 660, dur: 0.1, vol: 0.08 }); bloop({ f: 660, to: 440, dur: 0.14, vol: 0.08, at: 0.06 }); }, 300); },
    launch()    { play('launch', 300, () => [523, 659, 784].forEach((f, i) => bloop({ f, dur: 0.26, vol: 0.09, at: i * 0.08 })), 400); },
    // in-game menu: a soft swoosh with a low rise / fall
    overlayOpen()  { play('ovOpen', 300, () => { whoosh({ from: 300, to: 1800, dur: 0.4, vol: 0.09 }); bloop({ f: 220, to: 440, dur: 0.35, vol: 0.1 }); bloop({ f: 660, dur: 0.25, vol: 0.05, at: 0.28 }); }, 600); },
    overlayClose() { play('ovClose', 300, () => { whoosh({ from: 1800, to: 300, dur: 0.32, vol: 0.08 }); bloop({ f: 440, to: 220, dur: 0.3, vol: 0.1 }); }, 500); },
    exit()  { play('exit', 300, () => { bloop({ f: 330, to: 140, dur: 0.28, vol: 0.14 }); whoosh({ from: 1400, to: 250, dur: 0.28, vol: 0.07 }); }, 500); },
  };
})();
