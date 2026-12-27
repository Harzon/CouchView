// Reads the keyboard layouts installed in Windows (the ones in the taskbar's language switcher) and what
// every key types in each of them, for the on-screen keyboard.
const { execFile } = require('child_process');

const PS_KEYS = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Globalization; using System.Collections.Generic; using System.Runtime.InteropServices; using Microsoft.Win32;
public static class TvHomeKeys {
  [DllImport("user32.dll")] static extern int GetKeyboardLayoutList(int n, [Out] IntPtr[] list);
  [DllImport("user32.dll", EntryPoint = "MapVirtualKeyExW")] static extern uint MapVirtualKeyEx(uint code, uint type, IntPtr hkl);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ToUnicodeEx(uint vk, uint sc, byte[] state, [Out] char[] buf, int cch, uint flags, IntPtr hkl);

  // scan codes of the typing keys, row by row, as they sit on a real keyboard
  static readonly uint[][] ROWS = {
    new uint[] { 0x29, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x0B, 0x0C, 0x0D },
    new uint[] { 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1A, 0x1B, 0x2B },
    new uint[] { 0x1E, 0x1F, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28 },
    new uint[] { 0x56, 0x2C, 0x2D, 0x2E, 0x2F, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35 }
  };

  // level: 0 plain, 1 Shift, 2 AltGr, 3 Shift + AltGr
  static string Type(IntPtr hkl, uint sc, int level, uint flags, out bool dead) {
    dead = false;
    uint vk = sc == 0x39 ? 0x20 : MapVirtualKeyEx(sc, 3, hkl);
    if (vk == 0) return "";
    byte[] st = new byte[256];
    if ((level & 1) != 0) st[0x10] = 0x80;
    if ((level & 2) != 0) { st[0x11] = 0x80; st[0x12] = 0x80; st[0xA2] = 0x80; st[0xA5] = 0x80; }
    char[] buf = new char[16];
    int n = ToUnicodeEx(vk, sc, st, buf, buf.Length, flags, hkl);
    if (n < 0) { dead = true; n = 1; }
    if (n == 0 || buf[0] < ' ' || buf[0] == (char)127) return "";
    return new string(buf, 0, Math.Min(n, buf.Length));
  }
  // forget a pending accent
  static void Clear(IntPtr hkl) { bool d; Type(hkl, 0x39, 0, 0, out d); Type(hkl, 0x39, 0, 0, out d); }

  static string Json(string s) {
    StringBuilder b = new StringBuilder("\\"");
    foreach (char c in s) {
      if (c >= ' ' && c < 127 && c != '"' && c != '\\\\') b.Append(c);
      else b.Append("\\\\u").Append(((int)c).ToString("x4"));
    }
    return b.Append('"').ToString();
  }

  // "Arabic (101)", "United States-Dvorak"...
  static string LayoutName(int lang, int device) {
    try {
      using (RegistryKey root = Registry.LocalMachine.OpenSubKey("SYSTEM\\\\CurrentControlSet\\\\Control\\\\Keyboard Layouts")) {
        if ((device & 0xF000) != 0xF000) {
          using (RegistryKey k = root.OpenSubKey((device == 0 ? lang : device).ToString("x8"))) return k == null ? "" : (k.GetValue("Layout Text") as string ?? "");
        }
        string id = (device & 0x0FFF).ToString("x4");
        foreach (string name in root.GetSubKeyNames()) {
          using (RegistryKey k = root.OpenSubKey(name)) {
            if (string.Equals(k.GetValue("Layout Id") as string, id, StringComparison.OrdinalIgnoreCase)) return k.GetValue("Layout Text") as string ?? "";
          }
        }
      }
    } catch { }
    return "";
  }

  static string Layout(IntPtr hkl) {
    long v = hkl.ToInt64();
    int lang = (int)(v & 0xFFFF), device = (int)((v >> 16) & 0xFFFF);
    string name = "";
    try {
      CultureInfo c = CultureInfo.GetCultureInfo(lang);
      name = (c.Parent != null && c.Parent.Name.Length > 0 ? c.Parent : c).NativeName;
    } catch { }

    List<string> rows = new List<string>();
    List<uint> deadSc = new List<uint>(); List<int> deadLevel = new List<int>(); List<string> deadChar = new List<string>();
    foreach (uint[] row in ROWS) {
      List<string> keys = new List<string>();
      foreach (uint sc in row) {
        string[] out4 = new string[4]; int isDead = 0;
        for (int level = 0; level < 4; level++) {
          bool d; out4[level] = Json(Type(hkl, sc, level, 4, out d));   // 4: look only, keep the keyboard state
          if (d) { isDead |= 1 << level; deadSc.Add(sc); deadLevel.Add(level); deadChar.Add(Type(hkl, sc, level, 4, out d)); }
        }
        if (out4[0] != "\\"\\"" || out4[1] != "\\"\\"") keys.Add("[" + string.Join(",", out4) + "," + isDead + "]");
      }
      rows.Add("[" + string.Join(",", keys.ToArray()) + "]");
    }

    // what each accent key turns each letter into, asked from Windows itself
    List<string> accents = new List<string>();
    HashSet<string> done = new HashSet<string>();
    for (int i = 0; i < deadSc.Count; i++) {
      if (!done.Add(deadChar[i])) continue;
      List<string> pairs = new List<string>();
      HashSet<string> seen = new HashSet<string>();
      foreach (uint[] row in ROWS) foreach (uint sc in row) for (int level = 0; level < 4; level++) {
        bool d; string plain = Type(hkl, sc, level, 4, out d);
        if (plain.Length == 0 || d || !seen.Add(plain)) continue;
        Clear(hkl);
        Type(hkl, deadSc[i], deadLevel[i], 0, out d);
        string both = Type(hkl, sc, level, 0, out d);
        if (both.Length == 1 && both != plain) pairs.Add(Json(plain) + ":" + Json(both));
      }
      Clear(hkl);
      accents.Add(Json(deadChar[i]) + ":{" + string.Join(",", pairs.ToArray()) + "}");
    }

    return "{\\"id\\":" + Json(v.ToString("x")) + ",\\"name\\":" + Json(name) + ",\\"layout\\":" + Json(LayoutName(lang, device))
      + ",\\"rows\\":[" + string.Join(",", rows.ToArray()) + "],\\"accents\\":{" + string.Join(",", accents.ToArray()) + "}}";
  }

  public static string List() {
    int n = GetKeyboardLayoutList(0, null);
    IntPtr[] list = new IntPtr[n];
    n = GetKeyboardLayoutList(n, list);
    List<string> all = new List<string>();
    for (int i = 0; i < n; i++) all.Add(Layout(list[i]));
    return "[" + string.Join(",", all.ToArray()) + "]";
  }
}
'@
[Console]::Out.Write([TvHomeKeys]::List())
`;

module.exports = ({ ipcMain, log }) => {
  const encoded = Buffer.from(PS_KEYS, 'utf16le').toString('base64');
  let running = null;
  const read = () => {
    if (process.platform !== 'win32') return Promise.resolve([]);
    if (!running) {
      running = new Promise((resolve) => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
          { windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
            running = null;
            try {
              if (err) throw err;
              resolve(JSON.parse(out));
            } catch (e) {
              log('keyboard layouts error: ' + (e.message || e).toString().slice(0, 500));
              resolve([]); // the on-screen keyboard keeps its built-in English
            }
          });
      });
    }
    return running;
  };
  ipcMain.handle('keyboard-layouts', read);
};
