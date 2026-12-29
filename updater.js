// Updates CouchView from its GitHub releases. A release is tagged with the version (v1.0.1) and has
// app.asar attached. The new file is downloaded next to the old one, swapped in after CouchView closes,
// and CouchView is started again.
const path = require('path');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = process.versions.electron ? require('original-fs') : require('fs'); // treat .asar as a plain file

const API = 'https://api.github.com/repos/Harzon/CouchView/releases/latest';
const numbers = (v) => String(v).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
function isNewer(a, b) {
  const x = numbers(a), y = numbers(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// Waits for CouchView to close, swaps the files (keeping the old one as app.asar.old) and starts it again.
const SWAP = `
$ErrorActionPreference = 'Stop'
try { Wait-Process -Id $env:CV_PID -Timeout 60 } catch {}
for ($i = 0; $i -lt 30; $i++) {
  try {
    Copy-Item -LiteralPath $env:CV_APP -Destination ($env:CV_APP + '.old') -Force
    Move-Item -LiteralPath $env:CV_NEW -Destination $env:CV_APP -Force
    break
  } catch { Start-Sleep -Milliseconds 500 }
}
Start-Process -FilePath $env:CV_EXE
`;

module.exports = ({ app, ipcMain, net, log }) => {
  let found = null, busy = false;

  async function check() {
    const res = await net.fetch(API, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 404) return { none: true };
    if (!res.ok) throw new Error('GitHub answered ' + res.status);
    const release = await res.json();
    const asset = (release.assets || []).find((a) => a.name === 'app.asar');
    found = asset && isNewer(release.tag_name, app.getVersion()) ? { version: numbers(release.tag_name).join('.'), asset } : null;
    return found ? { version: found.version } : { latest: true };
  }

  async function install(progress) {
    const target = app.getAppPath();
    if (process.platform !== 'win32' || !app.isPackaged || !/app\.asar$/i.test(target)) return "This copy can't update itself.";
    const next = target + '.new';
    try {
      const res = await net.fetch(found.asset.browser_download_url, { signal: AbortSignal.timeout(5 * 60000) });
      if (!res.ok) throw new Error('GitHub answered ' + res.status);
      const hash = crypto.createHash('sha256'), parts = [];
      let got = 0;
      for (const reader = res.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); hash.update(value); got += value.length;
        progress(Math.min(100, Math.floor(got * 100 / (found.asset.size || got))));
      }
      // never install a half or damaged download
      const digest = found.asset.digest;
      if (got !== found.asset.size || (digest && digest !== 'sha256:' + hash.digest('hex'))) throw new Error('the download is incomplete');
      try { fs.writeFileSync(next, Buffer.concat(parts)); }
      catch (err) { log('update: ' + err.message); return "CouchView isn't allowed to change its own folder."; }
      const script = Buffer.from(SWAP, 'utf16le').toString('base64');
      // "start" gives PowerShell its own process, so it carries on after CouchView has closed
      const child = spawn('cmd.exe', ['/d', '/s', '/c', `"start "" /min powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${script}"`], {
        detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
        env: { ...process.env, CV_PID: String(process.pid), CV_APP: target, CV_NEW: next, CV_EXE: process.execPath },
      });
      await new Promise((ok, fail) => { child.on('spawn', ok); child.on('error', fail); });
      child.unref();
      setTimeout(() => app.quit(), 800);
      return null;
    } catch (err) {
      log('update: ' + err.message);
      return 'The update failed. Check your internet connection and try again.';
    }
  }

  ipcMain.handle('update-check', () => check().catch((err) => { log('update: ' + err.message); return { error: true }; }));
  ipcMain.handle('update-install', async (e) => {
    if (busy || !found) return null;
    busy = true;
    try { return await install((p) => { if (!e.sender.isDestroyed()) e.sender.send('update-progress', p); }); }
    finally { busy = false; }
  });
};
