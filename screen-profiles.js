// Screen profiles: save and restore resolution, refresh rate, position, orientation and the main screen.
// Uses Windows' own display API (ChangeDisplaySettingsEx) through a hidden PowerShell call. No other tool needed.
const { execFile } = require('child_process');
const fs = require('fs'), path = require('path');

const CS = String.raw`
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Scr {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)] public struct DM {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmDeviceName;
    public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra; public int dmFields;
    public int px, py, dmDisplayOrientation, dmDisplayFixedOutput;
    public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
    public int dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)] public struct DD { public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceString; public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceKey; }
  [DllImport("user32.dll", CharSet=CharSet.Ansi)] static extern bool EnumDisplayDevices(string dev, uint i, ref DD d, uint f);
  [DllImport("user32.dll", CharSet=CharSet.Ansi)] static extern bool EnumDisplaySettings(string dev, int mode, ref DM m);
  [DllImport("user32.dll", CharSet=CharSet.Ansi)] static extern int ChangeDisplaySettingsEx(string dev, ref DM m, IntPtr h, int f, IntPtr p);
  [DllImport("user32.dll", CharSet=CharSet.Ansi)] static extern int ChangeDisplaySettingsEx(string dev, IntPtr m, IntPtr h, int f, IntPtr p);
  static DM New() { var m = new DM(); m.dmSize = (short)Marshal.SizeOf(typeof(DM)); return m; }
  // one line per attached screen: device|x|y|width|height|hz|orientation|bits|primary|name
  public static string Get() {
    var sb = new StringBuilder();
    for (uint i = 0; ; i++) {
      var d = new DD(); d.cb = Marshal.SizeOf(typeof(DD));
      if (!EnumDisplayDevices(null, i, ref d, 0)) break;
      if ((d.StateFlags & 1) == 0) continue;
      var m = New(); if (!EnumDisplaySettings(d.DeviceName, -1, ref m)) continue;
      var n = new DD(); n.cb = Marshal.SizeOf(typeof(DD)); string name = EnumDisplayDevices(d.DeviceName, 0, ref n, 0) ? n.DeviceString : d.DeviceString;
      sb.AppendLine(string.Join("|", d.DeviceName, m.px, m.py, m.dmPelsWidth, m.dmPelsHeight, m.dmDisplayFrequency, m.dmDisplayOrientation, m.dmBitsPerPel, (d.StateFlags & 4) != 0 ? 1 : 0, name.Replace("|", " ")));
    }
    return sb.ToString();
  }
  static int Set(string dev, int x, int y, int w, int h, int hz, int o, int bpp, int flags) {
    var m = New(); m.dmFields = 0x20 | 0x80 | 0x80000 | 0x100000 | 0x400000 | 0x40000;
    m.px = x; m.py = y; m.dmPelsWidth = w; m.dmPelsHeight = h; m.dmDisplayFrequency = hz; m.dmDisplayOrientation = o; m.dmBitsPerPel = bpp;
    return ChangeDisplaySettingsEx(dev, ref m, IntPtr.Zero, flags, IntPtr.Zero);
  }
  public static string Apply(string data) {
    var want = new List<string[]>();
    foreach (var l in data.Split(new[] {'\n'}, StringSplitOptions.RemoveEmptyEntries)) { var p = l.Trim().Split('|'); if (p.Length >= 9) want.Add(p); }
    if (want.Count == 0) return "The profile has no screens.";
    var have = new Dictionary<string, bool>();
    foreach (var l in Get().Split(new[] {'\n'}, StringSplitOptions.RemoveEmptyEntries)) have[l.Split('|')[0]] = true;
    var use = new List<string[]>(); string skipped = "";
    foreach (var p in want) { if (EnumOk(p[0])) use.Add(p); else skipped += p[0] + " "; }
    if (use.Count == 0) return "None of this profile's screens are connected.";
    // 1. check every mode first so a bad profile can't blank a screen
    foreach (var p in use) {
      bool attached = have.ContainsKey(p[0]); int r = attached ? Set(p[0], I(p[1]), I(p[2]), I(p[3]), I(p[4]), I(p[5]), I(p[6]), I(p[7]), 2) : 0;
      if (r != 0 || !attached) {
        int nh = Near(p[0], I(p[3]), I(p[4]), I(p[5]));   // TVs often list 59 or 60 Hz where a profile says 60
        if (nh > 0) { p[5] = nh.ToString(); r = attached ? Set(p[0], I(p[1]), I(p[2]), I(p[3]), I(p[4]), nh, I(p[6]), I(p[7]), 2) : 0; }
        else if (!attached) r = 0;   // a screen that is switched off can't be tested, so try it for real below
      }
      if (r != 0) return p[0].Replace("\\\\.\\", "") + " doesn't support " + p[3] + "x" + p[4] + " at " + p[5] + " Hz.";
    }
    // 2. stage: the main screen first, then the others, then switch off screens the profile doesn't use
    use.Sort((a, b) => b[8].CompareTo(a[8]));
    foreach (var p in use) { int f = 1 | 0x10000000 | (p[8] == "1" ? 0x10 : 0); int r = Set(p[0], I(p[1]), I(p[2]), I(p[3]), I(p[4]), I(p[5]), I(p[6]), I(p[7]), f); if (r < 0) return "Windows refused the layout (" + r + ")."; }
    foreach (var k in have.Keys) { bool keep = false; foreach (var p in use) if (p[0] == k) keep = true; if (keep) continue;
      var m = New(); m.dmFields = 0x20 | 0x80000 | 0x100000; ChangeDisplaySettingsEx(k, ref m, IntPtr.Zero, 1 | 0x10000000, IntPtr.Zero); }
    // 3. apply everything at once
    int c = ChangeDisplaySettingsEx(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
    if (c == 1) return "Restart Windows to finish applying this profile.";
    if (c != 0) return "Windows couldn't apply the profile (" + c + ").";
    return skipped.Length > 0 ? "OK Skipped (not connected): " + skipped.Trim() : "OK";
  }
  public static string AllModes() {
    var sb = new StringBuilder();
    foreach (var l in Get().Split(new[] {'\n'}, StringSplitOptions.RemoveEmptyEntries)) {
      string dev = l.Split('|')[0]; var seen = new HashSet<string>();
      for (int i = 0; ; i++) { var m = New(); if (!EnumDisplaySettings(dev, i, ref m)) break;
        if (m.dmBitsPerPel < 32 || m.dmDisplayFrequency < 24) continue;
        string k = m.dmPelsWidth + "|" + m.dmPelsHeight + "|" + m.dmDisplayFrequency; if (seen.Add(k)) sb.AppendLine(dev + "|" + k); } }
    return sb.ToString();
  }
  static int Near(string dev, int w, int h, int hz) {
    int best = 0, bd = 9999;
    for (int i = 0; ; i++) { var m = New(); if (!EnumDisplaySettings(dev, i, ref m)) break;
      if (m.dmPelsWidth != w || m.dmPelsHeight != h || m.dmBitsPerPel < 32) continue;
      int d = Math.Abs(m.dmDisplayFrequency - hz); if (d < bd) { bd = d; best = m.dmDisplayFrequency; } }
    return best;
  }
  static bool EnumOk(string dev) { var d = new DD(); d.cb = Marshal.SizeOf(typeof(DD)); for (uint i = 0; EnumDisplayDevices(null, i, ref d, 0); i++) if (d.DeviceName == dev) return true; return false; }
  static int I(string s) { return int.Parse(s); }
}`;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = ({ app, ipcMain, log, readSettings, writeSettings, refit, toast }) => {
  const { globalShortcut } = require('electron');
  const dir = app.getPath('userData'), file = path.join(dir, 'screen-profiles.json');
  const ps1 = path.join(dir, 'screens.ps1');
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
  const save = (l) => fs.writeFileSync(file, JSON.stringify(l, null, 1));
  const ps = (cmd, data) => new Promise((res) => {
    if (process.platform !== 'win32') return res({ err: 'Screen profiles need Windows.' });
    fs.writeFileSync(ps1, `Add-Type -TypeDefinition @'\n${CS}\n'@\n$d = [Console]::In.ReadToEnd()\n[Console]::Out.Write([Scr]::${cmd})`);
    const p = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1],
      { windowsHide: true, timeout: 30000 }, (e, o) => res(e ? { err: "Couldn't talk to Windows' display settings." } : { out: String(o) }));
    p.stdin.end(data || '');
  });
  const parse = (t) => t.split(/\r?\n/).filter(Boolean).map((l) => { const [dev, x, y, w, h, hz, o, bpp, pr, ...n] = l.split('|');
    return { dev, x: +x, y: +y, w: +w, h: +h, hz: +hz, o: +o, bpp: +bpp, primary: pr === '1', name: n.join('|') }; });
  const text = (ds) => ds.map((d) => [d.dev, d.x, d.y, d.w, d.h, d.hz, d.o, d.bpp, d.primary ? 1 : 0, d.name].join('|')).join('\n');
  const current = async () => { const r = await ps('Get()'); return r.err ? r : { displays: parse(r.out) }; };

  // If a screen in the layout is switched off in Windows (a TV, say), turn every screen back on first
  const wake = async (displays) => {
    const c = await current(); if (!c.displays) return;
    if (displays.some((d) => !c.displays.some((x) => x.dev === d.dev))) {
      await new Promise((res) => execFile('DisplaySwitch.exe', ['/extend'], { windowsHide: true }, () => res()));
      await wait(4000);
    }
  };
  async function apply(id) {
    const pr = id === '__previous' ? readSettings().prevScreen : load().find((x) => x.id === id);
    if (!pr) return 'That profile no longer exists.';
    await wake(pr.displays);
    const before = await current();
    const r = await ps('Apply($d)', text(pr.displays));
    if (r.err) return r.err;
    if (!/^OK/.test(r.out)) { log('screen profile: ' + r.out); return r.out; }
    if (before.displays) { const o = readSettings(); o.prevScreen = { displays: before.displays }; o.activeScreen = id; writeSettings(o); }
    setTimeout(refit, 2500);
    return null;
  }
  const summary = (ds) => ds.map((d) => `${d.w}×${d.h} @${d.hz}Hz`).join(' + ');
  const list = () => load().map((p) => ({ id: p.id, name: p.name, summary: summary(p.displays), active: readSettings().activeScreen === p.id, hotkey: p.hotkey || null }));

  ipcMain.handle('screens-list', list);
  ipcMain.handle('screens-save', async (_e, name) => {
    const c = await current(); if (c.err) return { error: c.err };
    const l = load(), n = String(name || '').trim().slice(0, 40) || 'Profile ' + (l.length + 1);
    const ex = l.find((p) => p.name.toLowerCase() === n.toLowerCase());
    if (ex) ex.displays = c.displays; else l.push({ id: 'p' + Date.now(), name: n, displays: c.displays });
    save(l); return { list: list() };
  });
  ipcMain.handle('screens-apply', (_e, id) => apply(String(id)));
  ipcMain.handle('screens-editor-state', async () => { const r = await ps('Get() + "#" + [Scr]::AllModes()'); if (r.err) return { error: r.err };
    const [a, b] = r.out.split('#'); const modes = {};
    (b || '').split(/\r?\n/).filter(Boolean).forEach((l) => { const [d, w, h, hz] = l.split('|'); (modes[d] = modes[d] || []).push({ w: +w, h: +h, hz: +hz }); });
    return { displays: parse(a), modes }; });
  const clean = (ds) => ds.map((d) => ({ dev: String(d.dev), x: d.x | 0, y: d.y | 0, w: d.w | 0, h: d.h | 0, hz: d.hz | 0, o: d.o | 0, bpp: d.bpp | 0, primary: !!d.primary, name: String(d.name || '').replace(/\|/g, ' ').slice(0, 80) }));
  const valid = (ds) => Array.isArray(ds) && ds.length > 0 && ds.length < 16 && ds.every((d) => /^[\\.\w]+$/.test(String(d.dev)));
  ipcMain.handle('screens-apply-layout', async (_e, ds) => { if (!valid(ds)) return 'Invalid layout.';
    await wake(ds);
    const r = await ps('Apply($d)', text(clean(ds)));
    if (r.err) return r.err; if (!/^OK/.test(r.out)) { log('screen layout: ' + r.out); return r.out; }
    const o = readSettings(); delete o.activeScreen; writeSettings(o); setTimeout(refit, 2500); return null; });
  ipcMain.handle('screens-detect', () => new Promise((res) => execFile('DisplaySwitch.exe', ['/extend'], { windowsHide: true }, () => res(null))));
  ipcMain.handle('screens-save-layout', (_e, name, ds, id, hotkey) => { if (!valid(ds)) return { error: 'Invalid layout.' };
    const l = load(), n = String(name || '').trim().slice(0, 40) || 'Profile ' + (l.length + 1), displays = clean(ds);
    let p = id && l.find((x) => x.id === id);
    if (!p) p = l.find((x) => x.name.toLowerCase() === n.toLowerCase());
    if (!p) { p = { id: 'p' + Date.now(), name: n, displays }; l.push(p); } else { p.name = n; p.displays = displays; }
    save(l);
    const r = hotkey === undefined ? {} : setHot(p.id, hotkey);
    return { list: list(), id: p.id, error: r.error || null }; });

  // Global keyboard shortcuts: one per profile, they work even when CouchView is in the background
  const ACCEL = /^((Ctrl|Alt|Shift|Super)\+)*(Ctrl\+|Alt\+|Shift\+|Super\+)?([A-Z0-9]|F([1-9]|1\d|2[0-4])|Up|Down|Left|Right|Space)$/;
  const okAccel = (a) => typeof a === 'string' && ACCEL.test(a) && (/^(.*\+)?F\d+$/.test(a) || /(Ctrl|Alt|Super)\+/.test(a));
  const runProfile = async (p) => { const e = await apply(p.id); toast(e || 'Screen profile: ' + p.name); };
  function registerHotkeys() {
    globalShortcut.unregisterAll(); const failed = [];
    for (const p of load()) if (p.hotkey) { let ok = false; try { ok = globalShortcut.register(p.hotkey, () => runProfile(p)); } catch {} if (!ok) failed.push(p.hotkey); }
    return failed;
  }
  app.whenReady().then(registerHotkeys); app.on('will-quit', () => globalShortcut.unregisterAll());
  const setHot = (id, accel) => {
    const l = load(), p = l.find((x) => x.id === id); if (!p) return { error: 'That profile no longer exists.' };
    if (accel) {
      if (!okAccel(accel)) return { error: 'Use Ctrl, Alt or Super with a key, or a function key (F1 to F24).' };
      const other = l.find((x) => x.id !== id && x.hotkey === accel); if (other) return { error: `${accel} is already used by ${other.name}.` };
    }
    const old = p.hotkey; if (accel) p.hotkey = accel; else delete p.hotkey; save(l);
    if (accel && registerHotkeys().includes(accel)) { if (old) p.hotkey = old; else delete p.hotkey; save(l); registerHotkeys(); return { error: `${accel} is already used by another program.` }; }
    if (!accel) registerHotkeys();
    return { list: list() };
  };
  ipcMain.handle('screens-set-hotkey', (_e, id, accel) => setHot(id, accel));
  ipcMain.handle('screens-get', (_e, id) => load().find((p) => p.id === id) || null);

  ipcMain.handle('screens-delete', (_e, id) => { save(load().filter((p) => p.id !== id)); registerHotkeys(); const o = readSettings(); if (o.xboxProfile === id) { delete o.xboxProfile; writeSettings(o); } return list(); });
  ipcMain.handle('screens-set-xbox', (_e, id) => { const o = readSettings(); if (id) o.xboxProfile = String(id); else delete o.xboxProfile; writeSettings(o); return o.xboxProfile || null; });
  ipcMain.handle('screens-get-xbox', () => readSettings().xboxProfile || null);
  // Xbox double press: switch to the chosen profile, press again to go back to the layout from before
  const one = async (id) => { const o = readSettings();
    const e = await apply(o.activeScreen === id && o.prevScreen ? '__previous' : id); return e || true; };
  return { toggle: async () => { const o = readSettings(); if (!o.xboxProfile) return false;
    if (o.xboxProfile !== '__cycle') return one(o.xboxProfile);
    // every double press moves on to the next profile in the list
    const l = load(); if (!l.length) return 'Save a screen profile first.'; if (l.length === 1) return one(l[0].id);
    const next = l[(l.findIndex((p) => p.id === o.activeScreen) + 1) % l.length];
    const e = await apply(next.id); if (!e) toast('Screen profile: ' + next.name); return e || true; },
    apply };
};
