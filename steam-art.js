// Game pictures. 1) the ones Steam has already saved on this PC (appcache/librarycache), 2) the Steam Store.
const fs = require('fs');
const path = require('path');

// file names Steam uses, best first
const NAMES = {
  wide: ['header.jpg', 'library_header.jpg', 'library_hero.jpg'],
  tall: ['library_600x900.jpg', 'library_capsule.jpg', 'header.jpg'],
};

// every file below the game's folder: newer Steam versions put each picture in its own sub-folder
function walk(dir, depth, out) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) walk(p, depth - 1, out); } else out.push(p);
  }
  return out;
}

function localArt(root, id, shape) {
  const cache = path.join(root, 'appcache', 'librarycache');
  const files = walk(path.join(cache, id), 2, []);
  for (const name of NAMES[shape]) {
    // older Steam versions: librarycache/<id>_<name>
    for (const f of [...files.filter((x) => path.basename(x).toLowerCase() === name), path.join(cache, `${id}_${name}`)]) {
      try { return 'data:image/jpeg;base64,' + fs.readFileSync(f).toString('base64'); } catch {}
    }
  }
  return null;
}

module.exports = ({ ipcMain, net, steamRoot, log }) => {
  const store = new Map(); // id -> picture address from the Store (or null when the game has none)
  let queue = Promise.resolve(); // one request at a time: the Store blocks callers that ask too fast

  async function askStore(id) {
    if (store.has(id)) return store.get(id);
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 10000);
    try {
      const res = await net.fetch(`https://store.steampowered.com/api/appdetails?appids=${id}&filters=basic`, { signal: ctl.signal });
      if (res.status !== 200) return null; // busy or blocked: not remembered, so it is asked again later
      const j = await res.json(), d = j && j[id] && j[id].data;
      const url = (d && d.header_image) || null;
      store.set(id, url);
      return url;
    } catch (e) { log('game picture ' + id + ': ' + (e.message || e)); return null; }
    finally { clearTimeout(to); }
  }

  ipcMain.handle('steam-art', async (_e, id, shape) => {
    id = String(id); shape = shape === 'tall' ? 'tall' : 'wide';
    if (!/^\d+$/.test(id)) return null;
    const root = await steamRoot();
    const local = root && localArt(root, id, shape);
    if (local) return local;
    const asked = queue.then(() => askStore(id));
    queue = asked.catch(() => {});
    return asked;
  });
};
