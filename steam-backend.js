// Installs Steam games with SteamCMD (Valve's headless client). No Steam window is ever involved.
const { spawn, execFile } = require('child_process');
const fs = require('fs'), path = require('path');
const exec = (f, a) => new Promise((r) => execFile(f, a, { windowsHide: true, timeout: 120000 }, (e, o) => r({ e, o: String(o || '') })));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const val = (t, k) => (new RegExp('"' + k + '"\\s+"([^"]*)"', 'i').exec(t) || [])[1] || '';

module.exports = ({ app, ipcMain, net, steamRoot, log, send }) => {
  let job = null, state = { phase: 'idle' };
  const store = () => path.join(app.getPath('userData'), 'steam-backend.json');
  const load = () => { try { return JSON.parse(read(store())); } catch { return {}; } };
  const save = (o) => fs.writeFileSync(store(), JSON.stringify({ ...load(), ...o }));
  const set = (s) => { state = { ...state, ...s }; send(state); };

  async function cmdDir() {
    const root = await steamRoot();
    // same drive as the Steam library, so moving a finished game is instant
    for (const d of [root && path.join(path.parse(root).root, 'TVHome-SteamCMD'), path.join(app.getPath('userData'), 'steamcmd')]) {
      if (!d) continue;
      try { fs.mkdirSync(d, { recursive: true }); return d; } catch {}
    }
    throw new Error("Couldn't create the download folder.");
  }
  async function ensureCmd(dir) {
    const exe = path.join(dir, 'steamcmd.exe');
    if (fs.existsSync(exe)) return exe;
    set({ text: 'Setting up the download engine (first time only)…' });
    const r = await net.fetch('https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip');
    if (!r.ok) throw new Error("Couldn't download SteamCMD from Valve.");
    fs.writeFileSync(path.join(dir, 'steamcmd.zip'), Buffer.from(await r.arrayBuffer()));
    const q = (s) => "'" + s.replace(/'/g, "''") + "'";
    await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -Force -LiteralPath ${q(path.join(dir, 'steamcmd.zip'))} -DestinationPath ${q(dir)}`]);
    if (!fs.existsSync(exe)) throw new Error("Couldn't unpack SteamCMD.");
    return exe;
  }

  const FAILS = [
    [/Invalid Password/i, 'Wrong Steam account name or password.', true],
    [/Two-factor code mismatch|Invalid Login Auth Code|Steam Guard code:|Account Logon Denied/i, 'Enter your current Steam Guard code.', true],
    [/Cached credentials not found|password:\s*$|No cached/im, 'Sign in to Steam to continue.', true],
    [/Rate Limit Exceeded/i, 'Steam is limiting sign-ins. Wait a while, then retry.'],
    [/No subscription/i, "This account doesn't own this game."],
    [/Disk write failure|not enough (disk )?space|\(0x202\)/i, 'Disk problem. Check free space, then retry.'],
    [/Invalid platform/i, "This game isn't available for Windows."],
    [/FAILED \(([^)]+)\)|FAILED login.*?: *(.+)/i, 'Sign-in failed. Try signing in again.', true],
    [/ERROR! Failed to install app '\d+' \(([^)]+)\)/i, 'Steam could not install the game'],
  ];

  async function install(id, name, cred) {
    if (job) return 'Another game is still installing.';
    if (process.platform !== 'win32') return 'Background installs need Windows.';
    const j = job = { id, cancelled: false };
    state = { id, name, phase: 'working', text: 'Starting…', pct: null }; send(state);
    run(j, cred).catch((e) => { log('steamcmd: ' + e.message); if (!j.cancelled) set({ phase: 'error', text: e.message }); })
      .finally(() => { if (job === j) job = null; });
    return null;
  }

  async function run(j, cred) {
    const root = await steamRoot();
    if (!root) throw new Error("Steam wasn't found on this PC.");
    const user = String((cred && cred.user) || load().user || '').trim();
    const pass = String((cred && cred.pass) || ''), code = String((cred && cred.code) || '').trim();
    if (!user) return set({ phase: 'auth', text: 'Sign in to Steam to start installing.' });
    if (/["\r\n]/.test(user + pass + code)) return set({ phase: 'auth', text: 'Quotes and line breaks are not supported in sign-in details.' });
    const dir = await cmdDir(), exe = await ensureCmd(dir);
    if (j.cancelled) return;
    // the password goes in a short-lived script, never on the command line
    const script = path.join(dir, 'job-' + Date.now() + '.txt');
    fs.writeFileSync(script, ['@ShutdownOnFailedCommand 1', '@NoPromptForPassword 1', code && 'set_steam_guard_code ' + code,
      `login "${user}"` + (pass ? ` "${pass}"` : ''), `app_update ${j.id} validate`, 'quit'].filter(Boolean).join('\r\n'), { mode: 0o600 });
    const wipe = () => { try { fs.unlinkSync(script); } catch {} };
    const con = path.join(dir, 'logs', 'console_log.txt');
    let skip = read(con).length, out = '', last = Date.now(), seen = 0, fatal = null;
    set({ text: 'Signing in to Steam…' });
    const p = j.proc = spawn(exe, ['+runscript', script], { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const add = (d) => { out = (out + d).slice(-20000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const tick = setInterval(() => {
      // SteamCMD buffers its piped output on Windows, so also read its log and the download manifest
      let c = read(con); if (c.length < skip) skip = 0; c = c.slice(skip);
      const all = out + '\n' + c;
      if (all.length !== seen) { seen = all.length; last = Date.now(); }
      if (/Waiting for user info|Logged in OK|Update state/i.test(all)) wipe();
      if (/confirm.*(mobile|Steam Guard)|Steam Mobile app/i.test(all) && !/Update state|user info\.\.\.\s*OK/i.test(all)) set({ text: 'Approve the sign-in in the Steam app on your phone.' });
      const m = [...c.matchAll(/Update state \(0x\w+\) ([\w ]+), progress: ([\d.]+)/g)].pop() || [...out.matchAll(/Update state \(0x\w+\) ([\w ]+), progress: ([\d.]+)/g)].pop();
      const man = read(path.join(dir, 'steamapps', `appmanifest_${j.id}.acf`));
      const total = Number(val(man, 'BytesToDownload')), got = Number(val(man, 'BytesDownloaded'));
      if (m) set({ text: m[1].trim().replace(/^./, (x) => x.toUpperCase()) + '…', pct: Number(m[2]) });
      else if (total > 0) { last = Date.now(); set({ text: 'Downloading…', pct: Math.min(100, got / total * 100) }); }
      if (/Steam Guard code:|password:\s*$/i.test(all) || (!m && !total && Date.now() - last > 180000)) {
        fatal = /Guard code/i.test(all) ? null : 'Steam stopped responding. Retry, and sign in again if asked.';
        out += '\n' + c; kill(p);
      }
    }, 1000);
    await new Promise((res) => { p.on('close', res); p.on('error', res); });
    clearInterval(tick); wipe();
    if (j.cancelled) return;
    const all = out + '\n' + read(con).slice(skip);
    const man = read(path.join(dir, 'steamapps', `appmanifest_${j.id}.acf`));
    if (!(Number(val(man, 'StateFlags')) & 4) || !new RegExp(`App '${j.id}' (fully installed|already up to date)`).test(all)) {
      const f = FAILS.find(([re]) => re.test(all));
      log('steamcmd failed for ' + j.id + ': ' + (f ? f[1] : 'unknown'));
      if (f) return set({ phase: f[2] ? 'auth' : 'error', text: f[1] });
      throw new Error(fatal || 'The install stopped before finishing. Retry to resume it.');
    }
    save({ user });
    set({ text: 'Adding the game to your library…', pct: 100 });
    const folder = val(man, 'installdir');
    if (!folder || /[\\/]|^\.\.?$/.test(folder)) throw new Error('Steam returned an invalid game folder.');
    const from = path.join(dir, 'steamapps', 'common', folder), to = path.join(root, 'steamapps', 'common', folder);
    if (fs.existsSync(to)) throw new Error('A folder for this game already exists in your Steam library: ' + to);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try { await fs.promises.rename(from, to); }
    catch { await fs.promises.cp(from, to, { recursive: true }); await fs.promises.rm(from, { recursive: true, force: true }); }
    const file = `appmanifest_${j.id}.acf`;
    fs.copyFileSync(path.join(dir, 'steamapps', file), path.join(root, 'steamapps', file));
    fs.unlinkSync(path.join(dir, 'steamapps', file));
    save({ pending: [...(load().pending || []), j.id] }); // Steam has to re-read its library before playing
    set({ phase: 'done', text: 'Installed' });
  }

  const kill = (p) => p && p.pid && execFile('taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {});
  const cancel = () => { if (!job) return; job.cancelled = true; kill(job.proc); job = null; set({ phase: 'error', text: 'Install cancelled. Retry resumes it.' }); };
  const running = async () => /steam\.exe/i.test((await exec('tasklist.exe', ['/FI', 'IMAGENAME eq steam.exe', '/NH'])).o);

  // returns undefined when the normal steam:// launch is fine
  async function play(id) {
    const root = await steamRoot(); if (!root) return "Steam wasn't found on this PC.";
    const exe = path.join(root, 'steam.exe'), up = await running(), pending = (load().pending || []).includes(id);
    if (up && !pending) return undefined;
    if (up) {
      const r = await exec('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'RunningAppID']);
      if (/REG_DWORD\s+0x0*[1-9a-f]/i.test(r.o)) return 'Close the running game first, then press Play again.';
      await exec(exe, ['-shutdown']);
      for (let i = 0; i < 60 && await running(); i++) await sleep(1000);
      if (await running()) return "Steam didn't restart. Try again in a moment.";
    }
    spawn(exe, ['-silent', '-applaunch', id], { detached: true, stdio: 'ignore' }).unref();
    save({ pending: [] });
    return null;
  }

  ipcMain.handle('steam-install', (_e, id, name, cred) => /^\d{1,10}$/.test(String(id)) ? install(String(id), String(name || 'Game').slice(0, 100), cred) : 'That is not a Steam game ID.');
  async function uninstall(id) {
    if (process.platform !== 'win32') return 'Uninstalling needs Windows.';
    if (job) return 'Wait for the current install to finish.';
    const root = await steamRoot(); if (!root) return "Steam wasn't found on this PC.";
    const libs = [root, ...[...read(path.join(root, 'steamapps', 'libraryfolders.vdf')).matchAll(/"path"\s+"([^"]*)"/gi)].map((m) => m[1].replace(/\\\\/g, '\\'))];
    const file = `appmanifest_${id}.acf`;
    const apps = libs.map((l) => path.join(l, 'steamapps')).find((d) => fs.existsSync(path.join(d, file)));
    if (!apps) return "That game isn't installed.";
    const folder = val(read(path.join(apps, file)), 'installdir');
    if (!folder || /[\\/]|^\.\.?$/.test(folder)) return 'The game folder looks invalid, so nothing was removed.';
    const r = await exec('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'RunningAppID']);
    if (await running()) {
      if (/REG_DWORD\s+0x0*[1-9a-f]/i.test(r.o)) return 'Close the running game first.';
      // Steam must be closed, or it keeps listing the game
      const exe = path.join(root, 'steam.exe');
      await exec(exe, ['-shutdown']);
      for (let i = 0; i < 60 && await running(); i++) await sleep(1000);
      if (await running()) return "Steam didn't close. Try again in a moment.";
    }
    try {
      await fs.promises.rm(path.join(apps, 'common', folder), { recursive: true, force: true, maxRetries: 3 });
      fs.unlinkSync(path.join(apps, file));
    } catch (e) { log('uninstall ' + id + ': ' + e.message); return "Couldn't remove all the files. Close the game and try again."; }
    save({ pending: (load().pending || []).filter((x) => x !== id) });
    if (state.id === id) { state = { phase: 'idle' }; send(state); }
    return null;
  }

  ipcMain.handle('steam-uninstall', (_e, id) => /^\d{1,10}$/.test(String(id)) ? uninstall(String(id)) : 'That is not a Steam game ID.');
  ipcMain.handle('steam-state', () => state);
  ipcMain.on('steam-cancel', cancel);
  app.on('before-quit', () => job && kill(job.proc));
  return { play };
};
