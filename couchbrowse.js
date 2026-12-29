// Downloads the latest CouchBrowse release from GitHub and unpacks it for CouchView.
const path = require('path');
// Electron's own fs treats app.asar files as folders, which breaks deleting or moving a downloaded app.
const fs = process.versions.electron ? require('original-fs') : require('fs');
const { execFile } = require('child_process');

// Windows (or its antivirus) can hold on to freshly unzipped files for a moment, so try a few times.
const RETRY = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
const wipe = (p) => { try { fs.rmSync(p, RETRY); } catch {} }; // tidying up must never hide the real result
async function move(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (err) { if (i >= 15) throw err; await new Promise((r) => setTimeout(r, 400)); }
  }
}

const API = 'https://api.github.com/repos/Harzon/CouchBrowse/releases/latest';

// The Windows .zip of a release (not the "Source code" archives, which GitHub doesn't list as assets).
function pickAsset(assets) {
  const zips = (assets || []).filter((a) => /\.zip$/i.test(a.name) && !/linux|mac|darwin|arm64|source/i.test(a.name));
  return zips.find((a) => /win|x64/i.test(a.name)) || zips[0] || null;
}

function findExe(dir, depth = 0) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const hit = list.find((e) => e.isFile() && e.name.toLowerCase() === 'couchbrowse.exe');
  if (hit) return path.join(dir, hit.name);
  if (depth < 3) for (const e of list) {
    const found = e.isDirectory() && findExe(path.join(dir, e.name), depth + 1);
    if (found) return found;
  }
  return null;
}

// tar.exe ships with Windows 10 and 11 and reads .zip files.
function unzip(zip, to) {
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  return new Promise((resolve, reject) => {
    execFile(tar, ['-xf', zip, '-C', to], { windowsHide: true, timeout: 5 * 60000 }, (err) => (err ? reject(new Error("Couldn't unzip CouchBrowse.")) : resolve()));
  });
}

async function download(net, asset, file, progress) {
  const ctl = new AbortController();
  let stall;
  const alive = () => { clearTimeout(stall); stall = setTimeout(() => ctl.abort(), 30000); }; // give up if nothing arrives
  try {
    alive();
    const res = await net.fetch(asset.browser_download_url, { signal: ctl.signal });
    if (!res.ok) throw new Error('The download failed.');
    const out = await fs.promises.open(file, 'w');
    let got = 0, shown = -1;
    try {
      for (const reader = res.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        await out.write(value);
        got += value.length;
        const pct = asset.size ? Math.min(100, Math.floor(got * 100 / asset.size)) : 0;
        if (pct !== shown) progress((shown = pct));
      }
    } finally { await out.close(); }
    if (asset.size && got !== asset.size) throw new Error('The download failed.');
  } finally { clearTimeout(stall); }
}

module.exports = ({ app, ipcMain, net, log }) => {
  const root = () => path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'TV Home CouchBrowse');
  let running = null;

  async function install(progress) {
    if (process.platform !== 'win32') return { error: 'CouchBrowse can only be installed on Windows.' };
    const res = await net.fetch(API, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("Couldn't reach GitHub. Try again later.");
    const asset = pickAsset((await res.json()).assets);
    if (!asset) throw new Error('The latest CouchBrowse release has no Windows zip file.');

    const dir = root(), zip = path.join(dir, 'download.zip'), fresh = path.join(dir, 'new'), live = path.join(dir, 'app');
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.rmSync(fresh, RETRY); // left over from an earlier try
      fs.mkdirSync(fresh);
      await download(net, asset, zip, progress);
      progress(101); // unzipping
      await unzip(zip, fresh);
      if (!findExe(fresh)) throw new Error('CouchBrowse.exe was not found in the download.');
      // swap in the new copy only once it is complete
      try { fs.rmSync(live, RETRY); await move(fresh, live); }
      catch (err) { log('couchbrowse: ' + err.message); throw new Error('Close CouchBrowse and try again.'); }
      return { path: findExe(live) };
    } finally {
      wipe(zip);
      wipe(fresh);
    }
  }

  ipcMain.handle('couch-find', () => findExe(path.join(root(), 'app')));
  ipcMain.handle('couch-install', (e) => {
    const progress = (p) => { if (!e.sender.isDestroyed()) e.sender.send('couch-progress', p); };
    running = running || install(progress)
      .catch((err) => {
        log('couchbrowse: ' + (err && err.message || err));
        const known = /^(Couldn't|The |CouchBrowse|Close )/.test(err && err.message);
        return { error: known ? err.message : 'The download failed. Check your internet connection and try again.' };
      })
      .finally(() => { running = null; });
    return running;
  });
};
