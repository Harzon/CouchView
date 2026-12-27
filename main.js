// TV Home — main process
const { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, nativeImage, screen, desktopCapturer, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');

let home = null;
let tray = null;
let quitting = false;
// Started by Windows with "Start with Windows in the tray": stay hidden until called.
const START_HIDDEN = process.argv.includes('--hidden');
const TRAY_ARGS = ['--hidden'];

// Only one TV Home at a time — but if a NEWER version is opened, the old one steps aside.
const VERSION = app.getVersion();
function isNewer(a, b) {
  const pa = String(a || '0').split('.').map(Number), pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}
app.on('second-instance', (_e, _argv, _cwd, data) => {
  if (data && isNewer(data.version, VERSION)) { app.releaseSingleInstanceLock(); app.quit(); return; }
  showHome();
});
const lockReady = new Promise((resolve) => {
  if (app.requestSingleInstanceLock({ version: VERSION })) return resolve(true);
  // Another copy is running. Wait briefly in case it's an older version that is closing for us.
  let tries = 0;
  const t = setInterval(() => {
    if (app.requestSingleInstanceLock({ version: VERSION })) { clearInterval(t); resolve(true); }
    else if (++tries > 12) { clearInterval(t); resolve(false); }
  }, 300);
});

function createHome() {
  home = new BrowserWindow({
    width: 1600,
    height: 900,
    fullscreen: true,
    autoHideMenuBar: true,
    backgroundColor: '#0b1020',
    title: 'TV Home',
    show: !START_HIDDEN,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', // sound effects play without a click
    },
  });
  home.setMenu(null);
  home.loadFile('index.html');
  // dropping a file on the window must never navigate away from the home screen
  home.webContents.on('will-navigate', (e) => e.preventDefault());
  home.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      home.setFullScreen(!home.isFullScreen());
      e.preventDefault();
    }
  });
  home.on('closed', () => { home = null; });
}

// ---------- Tray ----------
function logLine(s) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'tvhome-debug.log'), new Date().toISOString() + ' ' + s + '\n'); } catch {}
}
function hwndOf(win) {
  const b = win.getNativeWindowHandle();
  return b.length >= 8 ? b.readBigUInt64LE(0).toString() : String(b.readUInt32LE(0));
}
function showHome() {
  logLine('showHome');
  if (!home) createHome();
  if (home.isMinimized()) home.restore();
  try { refitHome(); } catch {}
  home.show();
  // Windows won't always let a background app take focus, so the helper forces TV Home to the front
  home.setAlwaysOnTop(true);
  home.moveTop();
  home.focus();
  try { const id = hwndOf(home); helperSend('RAISE ' + id); setTimeout(() => helperSend('RAISE ' + id), 300); } catch {}
  setTimeout(() => { if (home) home.setAlwaysOnTop(false); }, 700);
}
function hideToTray() { clearTimeout(goneTimer); goneTimer = null; if (home) home.hide(); }
function createTray() {
  let img = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
  if (!img.isEmpty()) img = img.resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('TV Home');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open TV Home', click: showHome },
    { type: 'separator' },
    { label: 'Exit TV Home', click: () => app.quit() },
  ]));
  tray.on('click', showHome);
  tray.on('double-click', showHome);
}

// ---------- Controller helper: the Xbox button ----------
// Windows stops a hidden window from reading the controller, so a small PowerShell helper reads it through
// XInput (the Xbox / Guide button is only reported by XInputGetStateEx, ordinal 100). The same helper
// pauses / resumes / closes the program that's in front when the in-game menu is used.
const PS_PAD = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Threading; using System.Diagnostics; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class TvHomePad {
  [StructLayout(LayoutKind.Sequential)] public struct STATE { public uint packet; public ushort buttons; public byte lt; public byte rt; public short lx; public short ly; public short rx; public short ry; }
  [DllImport("xinput1_4.dll", EntryPoint = "#100")] static extern int New(int i, out STATE s);
  [DllImport("xinput1_3.dll", EntryPoint = "#100")] static extern int Old(int i, out STATE s);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] public struct MONINFO { public int size; public RECT mon; public RECT work; public uint flags; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONINFO i);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("ntdll.dll")] static extern int NtSuspendProcess(IntPtr h);
  [DllImport("ntdll.dll")] static extern int NtResumeProcess(IntPtr h);

  static bool useOld = false;
  static bool[] on = new bool[4];
  static long[] retry = new long[4];
  static readonly object gate = new object();
  static readonly HashSet<int> paused = new HashSet<int>();

  static void Say(string s) { lock (gate) { Console.Out.WriteLine(s); Console.Out.Flush(); } }
  static int Get(int i, out STATE s) {
    if (!useOld) { try { return New(i, out s); } catch (DllNotFoundException) { useOld = true; } catch (EntryPointNotFoundException) { useOld = true; } }
    return Old(i, out s);
  }
  // every button held on any controller (empty slots are only re-checked every 2 s: checking them is slow)
  static int Poll() {
    long now = Environment.TickCount; int mask = 0;
    for (int i = 0; i < 4; i++) {
      if (!on[i] && now < retry[i]) continue;
      STATE s;
      on[i] = Get(i, out s) == 0;
      if (!on[i]) { retry[i] = now + 2000; continue; }
      mask |= s.buttons;
      // left stick acts like the D-pad in the menu: 0x10000 left, 0x20000 right, 0x40000 up, 0x80000 down
      if (s.lx < -16000) mask |= 0x10000; else if (s.lx > 16000) mask |= 0x20000;
      if (s.ly > 16000) mask |= 0x40000; else if (s.ly < -16000) mask |= 0x80000;
    }
    return mask;
  }
  static string Clean(string s) { return (s ?? "").Replace("|", " ").Replace("\\r", " ").Replace("\\n", " "); }
  static long watch = 0;
  static int watchPid = 0;
  // Brings a window to the very front. Windows only lets the program in front do that, so a tap on Alt first
  // makes this program count as "in front", then the window is set on top and given focus.
  static void Raise(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0043);
    SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0043);
    BringWindowToTop(h); SetForegroundWindow(h);
  }
  // Gentle version for new windows (games): no always-on-top toggling, and nothing at all if it is already in front.
  static void Front(IntPtr h) {
    if (!IsWindow(h)) return;
    if (GetForegroundWindow() == h) return;
    if (IsIconic(h)) ShowWindow(h, 9);
    SetForegroundWindow(h);
    Thread.Sleep(150);
    if (GetForegroundWindow() == h) return;
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
  }
  // true when the window covers its whole monitor (a fullscreen game)
  static bool IsFull(IntPtr h) {
    try {
      RECT r; if (!GetWindowRect(h, out r)) return false;
      MONINFO mi = new MONINFO(); mi.size = Marshal.SizeOf(typeof(MONINFO));
      IntPtr m = MonitorFromWindow(h, 2); if (m == IntPtr.Zero || !GetMonitorInfo(m, ref mi)) return false;
      return r.l <= mi.mon.l && r.t <= mi.mon.t && r.r >= mi.mon.r && r.b >= mi.mon.b;
    } catch { return false; }
  }
  static string Info(string tag, IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    StringBuilder c = new StringBuilder(256), t = new StringBuilder(512);
    GetClassName(h, c, 256); GetWindowText(h, t, 512);
    string proc = ""; try { proc = Process.GetProcessById((int)pid).ProcessName; } catch { }
    return tag + "|" + h.ToInt64() + "|" + pid + "|" + Clean(c.ToString()) + "|" + Clean(proc) + "|" + Clean(t.ToString());
  }
  // Every few hundred ms the list of top-level windows is checked; a visible, normal window that was not there
  // before is reported as NEW so TV Home can bring it to the front (Windows often leaves new windows behind).
  static readonly HashSet<long> known = new HashSet<long>();
  static bool baseline = false;
  static void ScanWindows() {
    List<IntPtr> found = new List<IntPtr>();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      try {
        if (!IsWindowVisible(h)) return true;
        if (GetWindow(h, 4) != IntPtr.Zero) return true;            // owned window (dialog, popup)
        if ((GetWindowLong(h, -20) & 0x80) != 0) return true;       // tool window
        int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4);
        if (cloaked != 0) return true;                              // hidden UWP / other-desktop window
        StringBuilder t = new StringBuilder(8); if (GetWindowText(h, t, 8) == 0) return true;
        found.Add(h);
      } catch { }
      return true;
    }, IntPtr.Zero);
    HashSet<long> now = new HashSet<long>();
    foreach (IntPtr h in found) {
      long k = h.ToInt64(); now.Add(k);
      if (known.Add(k) && baseline) Say(Info("NEW", h));
    }
    known.IntersectWith(now);
    baseline = true;
  }
  static void Suspend(int pid, bool pause) {
    IntPtr p = OpenProcess(0x0800, false, pid);
    if (p == IntPtr.Zero) return;
    if (pause) { if (paused.Add(pid)) NtSuspendProcess(p); }
    else if (paused.Remove(pid)) NtResumeProcess(p);
    CloseHandle(p);
  }
  static void ResumeAll() { foreach (int pid in new List<int>(paused)) Suspend(pid, false); }
  static void Reader() {
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      string[] p = line.Trim().Split(' '); if (p.Length < 2) continue;
      long n; if (!long.TryParse(p[1], out n)) continue;
      try {
        if (p[0] == "SUSPEND") lock (paused) Suspend((int)n, true);
        else if (p[0] == "RESUME") lock (paused) Suspend((int)n, false);
        else if (p[0] == "CLOSE") PostMessage(new IntPtr(n), 0x0010, IntPtr.Zero, IntPtr.Zero);
        else if (p[0] == "WATCH") { int wp = 0; if (p.Length > 2) int.TryParse(p[2], out wp); watchPid = wp; Interlocked.Exchange(ref watch, n); }
        else if (p[0] == "RAISE") Raise(new IntPtr(n));
        else if (p[0] == "FRONT") Front(new IntPtr(n));
        else if (p[0] == "MIN") ShowWindow(new IntPtr(n), 6);
        else if (p[0] == "FOCUS") { IntPtr h = new IntPtr(n); if (IsIconic(h)) ShowWindow(h, 9); SetForegroundWindow(h); }
      } catch { }
    }
    // TV Home closed or crashed: never leave a paused program frozen
    lock (paused) ResumeAll();
    Environment.Exit(0);
  }
  public static void Run() {
    Thread t = new Thread(Reader); t.IsBackground = true; t.Start();
    bool guide = false; int last = -1; IntPtr fg = IntPtr.Zero; long lastProc = 0; long lastScan = 0;
    while (true) {
      int m = Poll(); bool g = (m & 0x0400) != 0; int plain = m & ~0x0400;
      if (g && !guide) { IntPtr gw = GetForegroundWindow(); Say("FS|" + gw.ToInt64() + "|" + (IsFull(gw) ? "1" : "0")); Say(Info("GUIDE", gw)); }
      if (Environment.TickCount - lastScan > 250) { lastScan = Environment.TickCount; try { ScanWindows(); } catch { } }
      IntPtr nf = GetForegroundWindow();
      if (nf != fg) { fg = nf; if (nf != IntPtr.Zero) Say(Info("FG", nf)); }
      long w = Interlocked.Read(ref watch);
      if (w != 0) {
        bool gone = !IsWindow(new IntPtr(w));
        // some games keep a hidden window after they quit, so the program itself is checked too
        if (!gone && watchPid > 0 && Environment.TickCount - lastProc > 500) {
          lastProc = Environment.TickCount;
          try { gone = Process.GetProcessById(watchPid).HasExited; } catch (ArgumentException) { gone = true; } catch { }
        }
        if (gone) { Interlocked.Exchange(ref watch, 0); Say("GONE|" + w); }
      }
      guide = g;
      if (plain != last) { last = plain; Say("BTN|" + plain); }
      Thread.Sleep(30);
    }
  }
}
'@
[TvHomePad]::Run()
`;
const PS_PAD_ENC = Buffer.from(PS_PAD, 'utf16le').toString('base64');
let padHelper = null;
let fullscreenAtGuide = null; // { hwnd, full } — was the program in front fullscreen when the Xbox button was pressed
let padMask = 0; // buttons held right now (without the Xbox button)
function helperSend(cmd) { try { if (padHelper) padHelper.stdin.write(cmd + '\n'); } catch {} }
function startPadHelper() {
  if (process.platform !== 'win32' || quitting) return;
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', PS_PAD_ENC],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  padHelper = p;
  p.stdin.on('error', () => {});
  p.stdout.setEncoding('utf8');
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    const lines = buf.split(/\r?\n/); buf = lines.pop();
    for (const l of lines) onHelperLine(l.trim());
  });
  p.on('error', () => {});
  p.on('exit', () => { if (padHelper === p) padHelper = null; if (!quitting) setTimeout(startPadHelper, 5000); });
}
function onHelperLine(l) {
  if (!l.startsWith('BTN|')) logLine(l);
  if (l.startsWith('FS|')) {
    const q = l.split('|'); fullscreenAtGuide = { hwnd: q[1], full: q[2] === '1' };
  } else if (l.startsWith('BTN|')) {
    padMask = parseInt(l.slice(4), 10) || 0;
    if (overlay) overlay.webContents.send('overlay-pad', padMask);
  } else if (l.startsWith('GUIDE|') || l.startsWith('FG|') || l.startsWith('GONE|') || l.startsWith('NEW|')) {
    const p = l.split('|');
    if (p[0] === 'GONE') { onWatchedGone(p[1]); return; }
    const t = { hwnd: p[1], pid: parseInt(p[2], 10) || 0, cls: p[3] || '', proc: p[4] || '', title: p.slice(5).join('|').trim() };
    if (p[0] === 'GUIDE') onGuide(t); else if (p[0] === 'NEW') onNewWindow(t); else onForeground(t);
  }
}

// ---------- Back to TV Home when the app / game you started closes ----------
// After something is started from TV Home, the first program that comes to the front is watched. When its
// window goes away (you quit it, it crashed, or you used Exit in the menu) TV Home comes back by itself.
const IGNORE_FG = /^(explorer|searchhost|searchapp|startmenuexperiencehost|shellexperiencehost|textinputhost|lockapp|dwm|ctfmon)$/i;
let armedUntil = 0;      // programs that appear before this time count as "started from TV Home"
let launchedAt = 0;
let watched = null;      // { hwnd, pid, proc }
let goneTimer = null;
const tvStarted = new Set(); // pids of programs that were started from TV Home (only these get the in-game menu)
const seen = new Set();  // windows that have been in front before
function armWatch() { launchedAt = Date.now(); armedUntil = launchedAt + 3 * 60 * 1000; }
function isRealProgram(t) {
  return t.hwnd && t.hwnd !== '0' && t.pid && t.pid !== process.pid && !SHELL_CLASSES.includes(t.cls) && !IGNORE_FG.test(t.proc);
}
function watchWindow(t) {
  if (goneTimer) { clearTimeout(goneTimer); goneTimer = null; }
  watched = { hwnd: t.hwnd, pid: t.pid, proc: t.proc };
  tvStarted.add(t.pid);
  helperSend('WATCH ' + t.hwnd + ' ' + t.pid);
  logLine('watching ' + t.proc + ' "' + t.title + '"');
}
function onForeground(t) {
  const isNew = !seen.has(t.hwnd);
  seen.add(t.hwnd); if (seen.size > 800) seen.clear();
  if (t.pid === process.pid) { if (goneTimer) { clearTimeout(goneTimer); goneTimer = null; watched = null; } return; } // already back home
  if (!isRealProgram(t) || overlay) return;
  // the first program after a launch is watched; a brand-new window (a launcher opening the game) takes over
  if (Date.now() < armedUntil && (!watched || isNew) && !(watched && watched.hwnd === t.hwnd)) watchWindow(t);
}
// A new window that opens after something was started from TV Home (the app, its launcher, a game's own window)
// is brought to the front and given focus, so it doesn't open behind TV Home.
const FOCUS_DELAY_MS = 7000; // wait this long (5-10 s) before a new window is brought to the front
function onNewWindow(t) {
  if (Date.now() >= armedUntil || overlay || !isRealProgram(t)) return;
  logLine('focus new window ' + t.proc + ' "' + t.title + '"');
  // one gentle attempt only: repeated or forceful raising makes fullscreen games drop their picture (black screen)
  setTimeout(() => { if (!overlay) helperSend('FRONT ' + t.hwnd); }, FOCUS_DELAY_MS);
  if (!watched || watched.hwnd !== t.hwnd) watchWindow(t);
}
function onWatchedGone(hwnd) {
  if (!watched || watched.hwnd !== hwnd) return;
  logLine('gone ' + watched.proc);
  tvStarted.delete(watched.pid);
  if (goneTimer) clearTimeout(goneTimer);
  // a short wait: if a new window of the same launcher / game comes up, stay there
  const wait = Date.now() - launchedAt < 60000 ? 4000 : 1200;
  // come back only if TV Home is still open: once you close it, hide it or minimize it, it stays that way
  goneTimer = setTimeout(() => { goneTimer = null; watched = null; if (!overlay && home && home.isVisible() && !home.isMinimized()) showHome(); }, wait);
}

// ---------- In-game menu (Xbox button while another app or game is in front) ----------
let overlay = null;
let overlayTarget = null; // the program that's paused behind the menu
let overlayBusy = false;
const NO_PAUSE = /^(explorer|applicationframehost|textinputhost|searchhost|startmenuexperiencehost)$/i;
const NO_KILL = /^(explorer|applicationframehost|chrome|msedge|firefox|brave|opera|vivaldi|iexplore|steamwebhelper)$/i;
const SHELL_CLASSES = ['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd'];

// ---------- Send an app Home without closing it, and go back to it ----------
let bgApp = null; // { hwnd, pid, proc, name } — the program that was sent Home and is still running
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function tellHomeAboutBg() { try { if (home) home.webContents.send('bg-app', bgApp ? { name: bgApp.name } : null); } catch {} }
function setBg(v) { bgApp = v; tellHomeAboutBg(); }
function goHomeKeepApp() {
  const t = overlayTarget;
  if (!t) { closeOverlay(false); showHome(); return; }
  const info = { hwnd: t.hwnd, pid: t.pid, proc: t.proc, name: pickTitle(t), cls: t.cls, shot: t.shot || null,
    full: !!(fullscreenAtGuide && fullscreenAtGuide.hwnd === t.hwnd && fullscreenAtGuide.full) };
  // an older program that was waiting is un-paused first, so nothing stays frozen with no way back
  if (bgApp && bgApp.pid !== t.pid && bgApp.paused) helperSend('RESUME ' + bgApp.pid);
  if (t.suspended) { info.paused = true; t.suspended = false; } // stays paused (frozen) until you go back to it
  closeOverlay(false);
  if (!NO_PAUSE.test(t.proc)) setBg(info);
  showHome();
}
function resumeBg() {
  if (!bgApp) return false;
  if (!pidAlive(bgApp.pid)) { setBg(null); return false; }
  const b = bgApp;
  watchWindow({ hwnd: b.hwnd, pid: b.pid, proc: b.proc, title: b.name });
  setBg(null);
  // The program stays frozen and is not brought forward (a frozen window can't redraw, which showed TV Home).
  // Its menu opens over the picture taken before, and Resume there un-freezes it and brings it back.
  if (!overlay && !overlayBusy) openOverlay({ hwnd: b.hwnd, pid: b.pid, cls: b.cls || '', proc: b.proc, title: b.name, preShot: b.shot || null });
  return true;
}
setInterval(() => { if (bgApp && !pidAlive(bgApp.pid)) setBg(null); }, 3000);
ipcMain.on('overlay-home', goHomeKeepApp);
ipcMain.on('resume-bg', resumeBg);
// closes the program that was sent Home (it is un-frozen first so it can close properly)
ipcMain.on('exit-bg', () => {
  const b = bgApp; if (!b) return;
  setBg(null);
  tvStarted.delete(b.pid);
  if (watched && watched.pid === b.pid) { watched = null; if (goneTimer) { clearTimeout(goneTimer); goneTimer = null; } }
  if (b.paused) helperSend('RESUME ' + b.pid);
  helperSend('CLOSE ' + b.hwnd);
  if (!NO_KILL.test(b.proc)) {
    setTimeout(() => { if (pidAlive(b.pid)) execFile('taskkill', ['/PID', String(b.pid), '/T', '/F'], () => {}); }, 6000);
  }
});
ipcMain.handle('get-bg', () => (bgApp ? { name: bgApp.name } : null));

// ---------- Double-press of the Xbox button: switch screen profile + TV Home ----------
// Two presses within 0.6 s switch to the chosen screen profile (press twice again to go back) and open TV Home
// and bring TV Home to the front. Whatever the first press opened (the in-game menu) is put away first; the
// program behind it stays frozen and can be resumed from TV Home.
let lastGuideAt = 0;
let suppressOverlayUntil = 0;
function settingsFile() { return path.join(app.getPath('userData'), 'tvhome-main.json'); }
function readMainSettings() { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch { return {}; } }
function writeMainSettings(o) { try { fs.writeFileSync(settingsFile(), JSON.stringify(o)); } catch {} }
const screens = require('./screen-profiles')({ app, ipcMain, log: logLine, readSettings: readMainSettings, writeSettings: writeMainSettings,
  refit: () => { try { refitHome(); showHome(); } catch {} }, toast: (m) => homeToast(m) });
ipcMain.handle('pad-get-menu', () => readMainSettings().inGameMenu !== false);
ipcMain.handle('pad-set-menu', (_e, on) => { const o = readMainSettings(); o.inGameMenu = !!on; writeMainSettings(o); return o.inGameMenu; });
function homeToast(msg) { try { if (home) home.webContents.send('toast', msg); } catch {} }
// the screen layout changes while the profile loads, so TV Home is moved onto the (new) main screen afterwards
let refitBusy = false;
let fittedTo = ''; // the screen layout TV Home was last placed for
function layoutNow() { const d = screen.getPrimaryDisplay(); return JSON.stringify([d.id, d.bounds, d.scaleFactor]); }
function refitHome() {
  if (!home || refitBusy) return;
  const d = screen.getPrimaryDisplay(), b = d.bounds, full = home.isFullScreen();
  // Nothing changed and TV Home is still on the main screen: leave it alone. (The window's size can differ from the
  // screen's by a pixel with Windows scaling; comparing them made it drop out of fullscreen on every return.)
  const cur = home.getBounds(), layout = layoutNow();
  if (layout === fittedTo && screen.getDisplayMatching(cur).id === d.id) return;
  fittedTo = layout;
  refitBusy = true;
  logLine('refit TV Home to main display ' + d.id + ' ' + JSON.stringify(b));
  try {
    if (full) home.setFullScreen(false);
    // leaving fullscreen is asynchronous on Windows: give it a moment before moving the window
    setTimeout(() => {
      try {
        if (home) {
          home.setBounds(b);
          if (full) setTimeout(() => { try { if (home) home.setFullScreen(true); } catch {} refitBusy = false; }, 150);
          else refitBusy = false;
        } else refitBusy = false;
      } catch { refitBusy = false; }
    }, full ? 250 : 0);
  } catch { refitBusy = false; }
}
// Whenever the screen layout changes (a screen profile is applied from anywhere: the Xbox double press,
// the screen editor, Windows settings...) TV Home follows to the new main display once the layout has settled.
let refitTimer = null;
function scheduleRefit() {
  clearTimeout(refitTimer);
  refitTimer = setTimeout(() => { refitHome(); }, 1500);
}
function watchDisplays() {
  fittedTo = layoutNow();
  screen.on('display-added', scheduleRefit);
  screen.on('display-removed', scheduleRefit);
  screen.on('display-metrics-changed', scheduleRefit);
  // safety net: a profile that only swaps which screen is the main one may not raise an event
  let last = JSON.stringify([screen.getPrimaryDisplay().id, screen.getPrimaryDisplay().bounds]);
  setInterval(() => {
    const now = JSON.stringify([screen.getPrimaryDisplay().id, screen.getPrimaryDisplay().bounds]);
    if (now !== last) { last = now; scheduleRefit(); }
  }, 2000);
}
function doublePress() {
  logLine('xbox double press');
  suppressOverlayUntil = Date.now() + 1500;
  if (overlay) goHomeKeepApp(); else showHome();
  screens.toggle().then((r) => { if (typeof r === 'string') homeToast(r); });
  setTimeout(() => { refitHome(); showHome(); }, 5000);
}

function onGuide(t) {
  const now = Date.now(), dbl = now - lastGuideAt < 600;
  lastGuideAt = dbl ? 0 : now;
  if (dbl) { doublePress(); return; }
  if (overlay) { requestCloseOverlay(); return; }
  // Xbox button while TV Home is in front and an app was sent Home: go back to that app
  if (t.pid === process.pid && bgApp && resumeBg()) return;
  if (!t.hwnd || t.hwnd === '0' || !t.pid || t.pid === process.pid || SHELL_CLASSES.includes(t.cls)) { showHome(); return; }
  // programs that were not started from TV Home get no in-game menu: the Xbox button opens TV Home instead
  if (!tvStarted.has(t.pid)) { logLine('xbox button on ' + t.proc + ' (not started from TV Home): opening TV Home'); showHome(); return; }
  if (readMainSettings().inGameMenu === false) { showHome(); return; }
  openOverlay(t);
}
function pickTitle(t) {
  const win = t.title.trim(), ln = lastLaunched && lastLaunched.name;
  if (ln) {
    const a = ln.toLowerCase(), w = win.toLowerCase(), pr = t.proc.toLowerCase();
    if (!w || w.includes(a) || a.includes(w) || pr.includes(a.replace(/\s+/g, ''))) return ln;
  }
  return win || t.proc || 'App';
}
// a screen picture that is (nearly) all black means the game is drawing straight to the screen
function isMostlyBlack(img) {
  try {
    const b = img.toBitmap(), n = b.length / 4, step = Math.max(1, Math.floor(n / 4000));
    let sum = 0, c = 0;
    for (let i = 0; i < n; i += step) { sum += Math.max(b[i * 4], b[i * 4 + 1], b[i * 4 + 2]); c++; }
    return c > 0 && sum / c < 8;
  } catch { return false; }
}
async function openOverlay(t) {
  if (overlayBusy) return;
  overlayBusy = true;
  try {
    const display = screen.getPrimaryDisplay();
    // a picture of the screen, blurred behind the menu
    let shot = null, shotIsDark = false;
    const stored = t.preShot !== undefined; // coming back from Home: the picture taken before is used
    if (stored) shot = t.preShot;
    else try {
      const sf = display.scaleFactor || 1;
      const srcs = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: Math.round((display.size.width * sf) / 2), height: Math.round((display.size.height * sf) / 2) },
      });
      const s = srcs.find((x) => String(x.display_id) === String(display.id)) || srcs[0];
      if (s && !s.thumbnail.isEmpty()) shotIsDark = isMostlyBlack(s.thumbnail);
      if (s && !s.thumbnail.isEmpty() && !shotIsDark) shot = 'data:image/jpeg;base64,' + s.thumbnail.toJPEG(70).toString('base64');
    } catch {}
    if (Date.now() < suppressOverlayUntil) return; // a double press happened while the menu was opening
    // An exclusive-fullscreen game owns the whole screen, so nothing can be drawn over it (and the screen picture
    // comes out black). It is minimised first, which makes it give the screen back, and the menu is shown on the
    // desktop. It is brought back when the menu closes.
    const fs = fullscreenAtGuide && fullscreenAtGuide.hwnd === t.hwnd && fullscreenAtGuide.full;
    if (!stored && fs && !NO_PAUSE.test(t.proc) && (!shot || shotIsDark)) {
      shot = null;
      t.minimized = true;
      helperSend('MIN ' + t.hwnd);
      await new Promise((r) => setTimeout(r, 700));
    }
    t.shot = shot;
    t.suspended = !NO_PAUSE.test(t.proc);
    if (t.suspended) helperSend('SUSPEND ' + t.pid);
    overlayTarget = t;
    const b = display.bounds;
    overlay = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height,
      frame: false, thickFrame: false, hasShadow: false, roundedCorners: false,
      fullscreen: true, show: false, backgroundColor: '#000', alwaysOnTop: true, skipTaskbar: true,
      resizable: false, movable: false, title: 'TV Home menu',
      webPreferences: { preload: path.join(__dirname, 'overlay-preload.js'), contextIsolation: true, sandbox: true, autoplayPolicy: 'no-user-gesture-required' },
    });
    overlay.setMenu(null);
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.on('closed', () => { overlay = null; });
    overlay.webContents.on('will-navigate', (e) => e.preventDefault());
    await overlay.loadFile('overlay.html');
    overlay.webContents.send('overlay-data', { title: pickTitle(t), shot, mask: padMask });
    // the window is shown once the picture is ready (see 'overlay-ready'); this is only a safety net
    const o = overlay;
    setTimeout(() => { if (overlay === o && !o.isVisible()) showOverlay(); }, 1200);
  } catch {
    closeOverlay(true);
  } finally {
    overlayBusy = false;
  }
}
function closeOverlay(refocus) {
  closeAsked = false;
  const t = overlayTarget; overlayTarget = null;
  if (overlay) { const o = overlay; overlay = null; try { o.destroy(); } catch {} }
  if (t) {
    if (t.suspended) helperSend('RESUME ' + t.pid);
    if (refocus) helperSend('FOCUS ' + t.hwnd);
  }
}
function exitTarget() {
  const t = overlayTarget;
  watched = null;
  closeOverlay(false);
  showHome();
  if (!t) return;
  helperSend('CLOSE ' + t.hwnd); // asks the window to close, like clicking its X
  if (!NO_KILL.test(t.proc)) {
    // a game that ignores that (or is stuck on a "save?" box) is stopped after a few seconds
    setTimeout(() => {
      let alive = true;
      try { process.kill(t.pid, 0); } catch { alive = false; }
      if (alive) execFile('taskkill', ['/PID', String(t.pid), '/T', '/F'], () => {});
    }, 6000);
  }
}
function showOverlay() {
  if (!overlay) return;
  const o = overlay;
  try { o.setBounds(screen.getPrimaryDisplay().bounds); } catch {}
  o.show();
  o.setAlwaysOnTop(true, 'screen-saver');
  o.focus();
  try { helperSend('RAISE ' + hwndOf(o)); } catch {}
  setTimeout(() => { if (overlay === o) o.webContents.send('overlay-start'); }, 30);
}
let closeAsked = false;
function requestCloseOverlay() {
  if (!overlay || closeAsked) return;
  closeAsked = true;
  const o = overlay;
  o.webContents.send('overlay-close'); // the menu animates out, then asks to be closed
  setTimeout(() => { closeAsked = false; if (overlay === o) closeOverlay(true); }, 800);
}
ipcMain.on('overlay-ready', showOverlay);
ipcMain.on('overlay-resume', () => closeOverlay(true));
ipcMain.on('overlay-exit', exitTarget);
app.on('before-quit', () => {
  quitting = true;
  closeOverlay(false);
  // closing the pipe lets the helper un-pause anything it paused and exit
  if (padHelper) { try { padHelper.stdin.end(); } catch {} }
});


// ---------- Sound output (changes the Windows default playback device) ----------
const PS_AUDIO = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class TvAudio {
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection c);
    [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d);
  }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out int n);
    [PreserveSig] int Item(int i, out IMMDevice d);
  }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore s);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    [PreserveSig] int GetCount(out int n);
    [PreserveSig] int GetAt(int i, out PKEY k);
    [PreserveSig] int GetValue(ref PKEY k, out PV v);
  }
  [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPolicyConfig {
    [PreserveSig] int M1(); [PreserveSig] int M2(); [PreserveSig] int M3(); [PreserveSig] int M4(); [PreserveSig] int M5();
    [PreserveSig] int M6(); [PreserveSig] int M7(); [PreserveSig] int M8(); [PreserveSig] int M9(); [PreserveSig] int M10();
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
  }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorClass { }
  [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class PolicyConfigClient { }
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct PKEY { public Guid fmtid; public int pid; }
  [StructLayout(LayoutKind.Sequential)] struct PV { public ushort vt; public ushort r1; public ushort r2; public ushort r3; public IntPtr p; public IntPtr p2; }
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PV v);

  static string Name(IMMDevice d) {
    IPropertyStore ps; if (d.OpenPropertyStore(0, out ps) != 0) return "";
    PKEY k = new PKEY(); k.fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"); k.pid = 14;
    PV v; if (ps.GetValue(ref k, out v) != 0) return "";
    string s = ""; if (v.vt == 31) s = Marshal.PtrToStringUni(v.p);
    PropVariantClear(ref v);
    return (s ?? "").Replace("|", " ");
  }
  public static void List() {
    IMMDeviceEnumerator e = (IMMDeviceEnumerator)new MMDeviceEnumeratorClass();
    IMMDevice def; string defId = ""; if (e.GetDefaultAudioEndpoint(0, 1, out def) == 0) def.GetId(out defId);
    IMMDeviceCollection c; e.EnumAudioEndpoints(0, 1, out c);
    int n; c.GetCount(out n);
    for (int i = 0; i < n; i++) {
      IMMDevice d; if (c.Item(i, out d) != 0) continue;
      string id; if (d.GetId(out id) != 0) continue;
      Console.WriteLine((id == defId ? "1" : "0") + "|" + id + "|" + Name(d));
    }
  }
  public static void Set(string id) {
    IPolicyConfig p = (IPolicyConfig)new PolicyConfigClient();
    p.SetDefaultEndpoint(id, 0); p.SetDefaultEndpoint(id, 1); p.SetDefaultEndpoint(id, 2);
  }
}
'@
if ($env:TV_AUDIO_SET) { [TvAudio]::Set($env:TV_AUDIO_SET) }
[TvAudio]::List()
`;
const PS_AUDIO_ENC = Buffer.from(PS_AUDIO, 'utf16le').toString('base64');
function audioRun(setId) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve({ error: 'Sound output can only be changed in Windows.' });
    const env = Object.assign({}, process.env, { TV_AUDIO_SET: setId || '' });
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', PS_AUDIO_ENC],
      { windowsHide: true, timeout: 20000, env, encoding: 'utf8' }, (err, out) => {
        if (err) { logLine('audio error: ' + (err.message || err)); return resolve({ error: "Couldn't read or change the sound output." }); }
        const devices = String(out || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[01]\|/.test(l)).map((l) => {
          const p = l.split('|'); return { def: p[0] === '1', id: p[1], name: p.slice(2).join('|') || 'Audio device' };
        });
        resolve({ devices });
      });
  });
}
ipcMain.handle('audio-devices', () => audioRun(''));
ipcMain.handle('audio-set', (_e, id) => audioRun(String(id || '')));

// ---------- Launching apps ----------
// Where each supported browser normally lives on Windows.
function findBrowser(id) {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const rel = {
    chrome: 'Google\\Chrome\\Application\\chrome.exe',
    edge: 'Microsoft\\Edge\\Application\\msedge.exe',
    firefox: 'Mozilla Firefox\\firefox.exe',
    brave: 'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  }[id];
  if (!rel) return null;
  return [pf, pf86, local].filter(Boolean).map((d) => path.join(d, rel)).find((p) => fs.existsSync(p)) || null;
}

// Opens a web address in the browser the user chose. Falls back to the Windows default browser.
async function openInBrowser(url, choice) {
  const id = (choice && choice.id) || 'default';
  let exe = null;
  if (id === 'custom') exe = choice.path && fs.existsSync(choice.path) ? choice.path : null;
  else if (id !== 'default' && process.platform === 'win32') exe = findBrowser(id);
  if (!exe) {
    await shell.openExternal(url);
    return id === 'default' ? null : "Your chosen browser wasn't found, so it opened in your default browser.";
  }
  return await new Promise((resolve) => {
    const p = spawn(exe, [url], { detached: true, stdio: 'ignore' });
    p.on('error', () => shell.openExternal(url).then(() => resolve("Couldn't start your chosen browser, so it opened in your default browser.")));
    p.on('spawn', () => { p.unref(); resolve(null); });
  });
}

let lastLaunched = null; // { name } — the app / game started from TV Home most recently
ipcMain.handle('launch', async (_e, a) => {
  try {
    if (a && a.name) lastLaunched = { name: String(a.name) };
    armWatch();
    const target = String((a && a.target) || '').trim();
    const type = a && a.type;
    const sg = /^steam:\/\/rungameid\/(\d+)$/.exec(target);
    if (sg && process.platform === 'win32') { const r = await steam.play(sg[1]); if (r !== undefined) return r; }
    if (!target) return 'This app has no address or program set.';

    // 'tv' / 'edge' are legacy types from older versions: they open in the default browser now
    if (type === 'browser' || type === 'uri' || type === 'tv' || type === 'edge') {
      if (type === 'uri') { await shell.openExternal(target); return null; }
      if (!/^https?:\/\//i.test(target)) return 'Browser apps need a web address (https://…).';
      return await openInBrowser(target, a.browser);
    }
    if (type === 'exe') {
      if (fs.existsSync(target)) {
        const err = await shell.openPath(target); // handles .exe, .lnk, folders, files
        return err || null;
      }
      return await new Promise((resolve) => {
        const p = spawn(target, [], { detached: true, stdio: 'ignore' });
        p.on('error', (err) => resolve(`Couldn't start "${target}": ${err.code || err.message}`));
        p.on('spawn', () => { p.unref(); resolve(null); });
      });
    }
    return 'Unknown app type.';
  } catch (err) {
    return String(err && err.message ? err.message : err);
  }
});

// ---------- Shortcut / program icons ----------
// Windows' own shell gives the big (up to 256 px) icon of a .lnk, .url, .exe or .ico — the same picture
// you see on the desktop with "Large icons". Electron's built-in getFileIcon only gives 32 px, so it's the fallback.
const PS_ICON = `
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Drawing; using System.Drawing.Imaging;
public static class TvHomeShellImg {
  [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx; public int cy; }
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr hObject);
  public static string Get(string path, int size) {
    IShellItemImageFactory f;
    SHCreateItemFromParsingName(path, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
    SIZE s; s.cx = size; s.cy = size;
    IntPtr hbm;
    if (f.GetImage(s, 0x5, out hbm) != 0) return "";  // ICONONLY | BIGGERSIZEOK
    try {
      using (Bitmap src = Image.FromHbitmap(hbm))
      using (MemoryStream ms = new MemoryStream()) {
        if (src.PixelFormat != PixelFormat.Format32bppRgb && src.PixelFormat != PixelFormat.Format32bppArgb) {
          src.Save(ms, ImageFormat.Png); return Convert.ToBase64String(ms.ToArray());
        }
        Rectangle r = new Rectangle(0, 0, src.Width, src.Height);
        BitmapData d = src.LockBits(r, ImageLockMode.ReadOnly, src.PixelFormat);
        try {
          byte[] px = new byte[Math.Abs(d.Stride) * d.Height];
          Marshal.Copy(d.Scan0, px, 0, px.Length);
          bool hasAlpha = false;
          for (int i = 3; i < px.Length; i += 4) { if (px[i] != 0) { hasAlpha = true; break; } }
          if (!hasAlpha) { src.Save(ms, ImageFormat.Png); return Convert.ToBase64String(ms.ToArray()); }
          using (Bitmap argb = new Bitmap(d.Width, d.Height, d.Stride, PixelFormat.Format32bppArgb, d.Scan0)) {
            argb.Save(ms, ImageFormat.Png);
          }
          return Convert.ToBase64String(ms.ToArray());
        } finally { src.UnlockBits(d); }
      }
    } finally { DeleteObject(hbm); }
  }
}
'@
[Console]::Out.Write([TvHomeShellImg]::Get($env:TVH_ICON_PATH, 256))
`;
const PS_ICON_ENC = Buffer.from(PS_ICON, 'utf16le').toString('base64');
const iconCache = new Map();
let iconQueue = Promise.resolve();

function hiResIcon(p) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', PS_ICON_ENC],
      { env: { ...process.env, TVH_ICON_PATH: p }, timeout: 20000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (err, out) => {
        const s = String(out || '').trim();
        resolve(!err && /^[A-Za-z0-9+/=]{200,}$/.test(s) ? `data:image/png;base64,${s}` : null);
      });
  });
}
function resolveProgram(t) {
  if (!t) return null;
  if (fs.existsSync(t)) return t;
  const root = process.env.SystemRoot || 'C:\\Windows';
  for (const dir of [root, path.join(root, 'System32')]) {
    const c = path.join(dir, t);
    if (fs.existsSync(c)) return c;
  }
  return null;
}
function bestIcon(target) {
  const p = resolveProgram(target);
  if (!p) return Promise.resolve(null);
  if (iconCache.has(p)) return Promise.resolve(iconCache.get(p));
  // one PowerShell at a time so many tiles don't start many processes at once
  const job = iconQueue.then(async () => {
    if (iconCache.has(p)) return iconCache.get(p);
    let icon = await hiResIcon(p);
    if (!icon) {
      try { const img = await app.getFileIcon(p, { size: 'large' }); if (!img.isEmpty()) icon = img.toDataURL(); } catch {}
    }
    if (icon) iconCache.set(p, icon);
    return icon;
  });
  iconQueue = job.catch(() => null);
  return job;
}

ipcMain.handle('file-icon', (_e, p) => bestIcon(p).catch(() => null));

ipcMain.handle('shortcut-info', async (_e, p) => {
  try {
    const real = resolveProgram(p);
    if (!real) return null;
    const ext = path.extname(real).toLowerCase();
    let name = path.basename(real, ext);
    if (ext === '.lnk') {
      try { const l = shell.readShortcutLink(real); if (l.description && l.description.length < 40) name = name || l.description; } catch {}
    }
    return { path: real, name, icon: await bestIcon(real) };
  } catch { return null; }
});

ipcMain.handle('pick-file', async () => {
  const r = await dialog.showOpenDialog(home, {
    title: 'Choose a program',
    properties: ['openFile'],
    filters: [
      { name: 'Programs & shortcuts', extensions: ['exe', 'lnk', 'url', 'bat', 'cmd'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('pick-image', async () => {
  const r = await dialog.showOpenDialog(home, {
    title: 'Choose a picture for this app',
    properties: ['openFile'],
    filters: [
      { name: 'Pictures, shortcuts & programs', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'ico', 'lnk', 'url', 'exe'] },
      { name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'ico'] },
      { name: 'Shortcuts & programs (use their icon)', extensions: ['lnk', 'url', 'exe'] },
    ],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  if (/\.(lnk|url|exe)$/i.test(p)) {
    const icon = await bestIcon(p);
    return icon || { error: "Couldn't get a picture from that shortcut" };
  }
  try {
    const { size } = fs.statSync(p);
    if (size > 30 * 1024 * 1024) return { error: 'That picture is too big (over 30 MB)' };
    const ext = path.extname(p).slice(1).toLowerCase();
    const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon' }[ext] || 'application/octet-stream';
    return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
  } catch (err) {
    return { error: `Couldn't open that picture: ${err.code || err.message}` };
  }
});

// ---------- Steam library ----------
// Finds installed Steam games by reading Steam's own files: libraryfolders.vdf lists every library
// folder (any drive), and each installed game has an appmanifest_<id>.acf file in one of them.
function vdfValue(text, key) {
  const m = new RegExp('"' + key + '"\\s+"((?:[^"\\\\]|\\\\.)*)"', 'i').exec(text);
  return m ? m[1].replace(/\\(.)/g, '$1') : '';
}
function steamRoot() {
  return new Promise((resolve) => {
    const fallbacks = [
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Steam'),
    ];
    const done = (p) => resolve([p, ...fallbacks].find((d) => d && fs.existsSync(path.join(d, 'steamapps'))) || null);
    if (process.platform !== 'win32') return done(path.join(require('os').homedir(), '.steam', 'steam'));
    execFile('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { timeout: 5000, windowsHide: true },
      (err, out) => {
        const m = /SteamPath\s+REG_SZ\s+(.+)/i.exec(String(out || ''));
        done(!err && m ? path.normalize(m[1].trim()) : null);
      });
  });
}
const NOT_GAMES = /^(steamworks common redistributables|steam linux runtime|proton\b|steam controller configs)/i;
async function findSteamGames() {
  const root = await steamRoot();
  if (!root) return { found: false, games: [] };
  const libs = new Set([path.join(root, 'steamapps')]);
  try {
    const vdf = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const m of vdf.matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/gi)) libs.add(path.join(m[1].replace(/\\(.)/g, '$1'), 'steamapps'));
  } catch {}
  const games = new Map();
  for (const dir of libs) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^appmanifest_\d+\.acf$/i.test(f)); } catch { continue; }
    for (const f of files) {
      try {
        const t = fs.readFileSync(path.join(dir, f), 'utf8');
        const id = vdfValue(t, 'appid') || f.replace(/\D/g, ''), name = vdfValue(t, 'name');
        const installed = (Number(vdfValue(t, 'StateFlags')) & 4) === 4; // 4 = fully installed
        if (!/^\d+$/.test(id) || !name || !installed || id === '228980' || NOT_GAMES.test(name)) continue;
        games.set(id, { id, name, lastPlayed: Number(vdfValue(t, 'LastPlayed')) || 0 });
      } catch {}
    }
  }
  // recently played first, then A to Z
  const list = [...games.values()].sort((a, b) => (b.lastPlayed - a.lastPlayed) || a.name.localeCompare(b.name));
  return { found: true, games: list };
}
ipcMain.handle('steam-games', () => findSteamGames().catch(() => ({ found: false, games: [] })));

// Games the account owns but that are not installed yet. Steam keeps no offline list of owned games, so the list
// comes from the account's public Steam Community profile (needs "Game details" set to Public).
async function findOwnedSteamGames() {
  const root = await steamRoot();
  if (!root) return { found: false, ok: false, reason: 'nosteam', games: [] };
  let sid = null;
  try {
    const t = fs.readFileSync(path.join(root, 'config', 'loginusers.vdf'), 'utf8');
    for (const m of t.matchAll(/"(\d{17})"\s*\{([^}]*)\}/g)) {
      const recent = /"MostRecent"\s+"1"/i.test(m[2]);
      if (!sid || recent) sid = m[1];
      if (recent) break;
    }
  } catch {}
  if (!sid) return { found: true, ok: false, reason: 'nouser', games: [] };
  const get = async (url) => {
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 20000);
    try { const res = await net.fetch(url, { signal: ctl.signal, headers: { 'Accept-Language': 'en-US,en;q=0.9' } }); return { status: res.status, text: await res.text() }; }
    finally { clearTimeout(to); }
  };
  const dec = (x) => String(x).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
  const installed = new Set(((await findSteamGames().catch(() => null)) || { games: [] }).games.map((g) => g.id));
  // Steam's official Web API (IPlayerService/GetOwnedGames). With a Web API key from the same account
  // this works even when the profile / "Game details" is private.
  let all = null, note = '', reachedSteam = false, apiReason = null;
  {
    const key = String(readMainSettings().steamApiKey || '').trim();
    if (!key) apiReason = 'nokey';
    else {
      try {
        const u = 'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=' + encodeURIComponent(key) +
          '&steamid=' + sid + '&include_appinfo=1&include_played_free_games=1&format=json';
        const r = await get(u);
        reachedSteam = true; note += '; api ' + r.status;
        if (r.status === 401 || r.status === 403) apiReason = 'badkey';
        else if (r.status !== 200) apiReason = 'offline';
        else {
          const j = JSON.parse(r.text);
          const list = j && j.response && j.response.games;
          if (Array.isArray(list) && list.length) all = list.filter((g) => g.name).map((g) => ({ id: String(g.appid), name: g.name }));
          else { apiReason = 'private'; note += ' (api: no games; key must belong to this Steam account)'; }
        }
      } catch (e) { apiReason = 'offline'; note += '; api failed: ' + (e.message || e); }
    }
  }
  logLine('steam owned: id ' + sid + ', ' + note + ', games ' + (all ? all.length : 0));
  if (!all) return { found: true, ok: false, reason: apiReason === 'nokey' ? 'nokey' : apiReason === 'badkey' ? 'badkey' : (reachedSteam ? 'private' : 'offline'), canUseKey: true, hasKey: apiReason !== 'nokey', detail: note, games: [] };
  const out = [];
  for (const g of all) {
    if (!g.id || !g.name || installed.has(g.id) || g.id === '228980' || NOT_GAMES.test(g.name)) continue;
    out.push({ id: g.id, name: String(g.name).trim() });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { found: true, ok: true, games: out };
}
ipcMain.handle('get-steam-api-key', () => !!String(readMainSettings().steamApiKey || '').trim());
ipcMain.handle('set-steam-api-key', (_e, v) => {
  const k = String(v || '').trim();
  if (k && !/^[A-Za-z0-9]{32}$/.test(k)) return { ok: false, error: 'A Steam Web API key is 32 letters and numbers.' };
  const o = readMainSettings(); if (k) o.steamApiKey = k; else delete o.steamApiKey; writeMainSettings(o);
  return { ok: true, hasKey: !!k };
});
ipcMain.handle('steam-owned', () => findOwnedSteamGames().catch(() => ({ found: true, ok: false, reason: 'offline', games: [] })));
// asks Steam to install a game. Steam always shows its own install window for steam://install, so on Windows
// a small helper finds that window and presses its Install button (default library drive), then Steam
// The keyboard layouts installed in Windows, for the on-screen keyboard.
require('./keyboard-layouts')({ ipcMain, log: logLine });

// Game pictures (see steam-art.js).
require('./steam-art')({ ipcMain, net, steamRoot, log: logLine });

// Background installs through SteamCMD (see steam-backend.js).
const steam = require('./steam-backend')({ app, ipcMain, net, steamRoot, log: logLine,
  send: (s) => { if (home && !home.isDestroyed()) home.webContents.send('steam-state', s); } });

ipcMain.handle('pc-shutdown', () => new Promise((done) => {
  if (process.platform !== 'win32') return done('Shutting down needs Windows.');
  require('child_process').execFile('shutdown.exe', ['/s', '/t', '0'], { windowsHide: true },
    (e) => done(e ? "Windows couldn't shut down." : null));
}));

// Start with Windows: 'off', 'open' (opens full screen) or 'tray' (starts hidden in the tray).
function getStartup() {
  if (app.getLoginItemSettings({ args: TRAY_ARGS }).openAtLogin) return 'tray';
  if (app.getLoginItemSettings().openAtLogin) return 'open';
  return 'off';
}
ipcMain.handle('get-startup', () => getStartup());
ipcMain.handle('set-startup', (_e, mode) => {
  if (mode === true) mode = 'open'; else if (mode === false) mode = 'off';
  app.setLoginItemSettings({ openAtLogin: false });
  app.setLoginItemSettings({ openAtLogin: false, args: TRAY_ARGS });
  if (mode === 'open') app.setLoginItemSettings({ openAtLogin: true });
  if (mode === 'tray') app.setLoginItemSettings({ openAtLogin: true, args: TRAY_ARGS });
  return getStartup();
});
ipcMain.on('hide-to-tray', hideToTray);
ipcMain.on('reload-home', () => { if (home) home.webContents.reload(); });
ipcMain.on('toggle-fullscreen', () => { if (home) home.setFullScreen(!home.isFullScreen()); });
ipcMain.on('quit', () => app.quit());

app.whenReady().then(async () => {
  if (await lockReady) { createTray(); createHome(); startPadHelper(); watchDisplays(); } else app.quit();
});
app.on('window-all-closed', () => app.quit());
