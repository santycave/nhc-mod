// The refresh rate (Hz) of the monitor the window is on, asked to the system: the default FPS limit
// follows it (renderer.fpsLimit "monitor"). requestAnimationFrame can't tell it: with
// --disable-frame-rate-limit and --disable-gpu-vsync (package.json) it runs as fast as it can.
//   Windows: EnumDisplayDevicesW + EnumDisplaySettingsW (user32, through win32-api's koffi).
//   Linux: xrandr (X11, and Xwayland on Wayland).
//   Android (no NW.js): measured from the frames, which follow the screen there.
// When none of that works, FALLBACK_HZ.

export const FALLBACK_HZ = 60;
const ENUM_CURRENT_SETTINGS = 0xffffffff;
const DISPLAY_DEVICE_ATTACHED_TO_DESKTOP = 0x1;
const DISPLAY_DEVICE_PRIMARY_DEVICE = 0x4;

// A sane refresh rate, rounded (59.94 -> 60, 143.98 -> 144); null for anything else.
export function cleanHz(value) {
  const hz = Math.round(Number(value));
  return hz >= 24 && hz <= 1000 ? hz : null;
}

// The display holding the middle of the window (all rectangles in the same units), else the one
// it overlaps most, else the primary one.
export function pickDisplay(displays, win) {
  if (!displays.length) return null;
  if (win) {
    const cx = win.x + win.width / 2, cy = win.y + win.height / 2;
    const inside = displays.find((d) => cx >= d.x && cx < d.x + d.width && cy >= d.y && cy < d.y + d.height);
    if (inside) return inside;
    const overlap = (d) => Math.max(0, Math.min(win.x + win.width, d.x + d.width) - Math.max(win.x, d.x))
      * Math.max(0, Math.min(win.y + win.height, d.y + d.height) - Math.max(win.y, d.y));
    const best = displays.reduce((a, b) => (overlap(b) > overlap(a) ? b : a));
    if (overlap(best) > 0) return best;
  }
  return displays.find((d) => d.primary) ?? displays[0];
}

// The outputs xrandr lists as connected and in use: [{ x, y, width, height, hz, primary }].
export function parseXrandr(text) {
  const displays = [];
  let current = null;
  for (const line of String(text).split("\n")) {
    const output = /^\S+ connected (primary )?(\d+)x(\d+)\+(\d+)\+(\d+)/.exec(line);
    if (output) {
      current = { primary: !!output[1], width: +output[2], height: +output[3], x: +output[4], y: +output[5], hz: null };
      displays.push(current);
      continue;
    }
    if (/^\S/.test(line)) {
      current = null;
      continue;
    }
    // A mode line: "   1920x1080     60.00*+  59.94    50.00"; the current rate has the "*".
    const rate = current && /(\d+(?:\.\d+)?)\*/.exec(line);
    if (rate && /^\s+\d+x\d+/.test(line)) current.hz = cleanHz(rate[1]);
  }
  return displays.filter((d) => d.hz);
}

let win32 = null;
function win32Api(req) {
  if (win32) return win32;
  const { ffi, Def } = req("win32-api");
  const user32 = ffi.load("user32.dll");
  win32 = {
    EnumDisplayDevicesW: user32.func("EnumDisplayDevicesW", Def.BOOL, [Def.WString, Def.DWORD, Def.LPVOID, Def.DWORD]),
    EnumDisplaySettingsW: user32.func("EnumDisplaySettingsW", Def.BOOL, [Def.WString, Def.DWORD, Def.LPVOID]),
  };
  return win32;
}

// Every monitor of the desktop, in physical pixels: [{ x, y, width, height, hz, primary }].
function windowsDisplays(req) {
  const { Buffer } = req("buffer");
  const api = win32Api(req);
  const displays = [];
  const device = Buffer.alloc(840); // DISPLAY_DEVICEW
  for (let i = 0; i < 32; i++) {
    device.fill(0);
    device.writeUInt32LE(840, 0); // cb
    if (!api.EnumDisplayDevicesW(null, i, device, 0)) break;
    const flags = device.readUInt32LE(324);
    if (!(flags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP)) continue;
    const name = device.toString("utf16le", 4, 68).replace(/\0.*$/s, "");
    const mode = Buffer.alloc(220); // DEVMODEW
    mode.writeUInt16LE(220, 68); // dmSize
    if (!api.EnumDisplaySettingsW(name, ENUM_CURRENT_SETTINGS, mode)) continue;
    const hz = cleanHz(mode.readUInt32LE(184)); // dmDisplayFrequency (0 or 1 = the hardware default)
    if (!hz) continue;
    displays.push({
      x: mode.readInt32LE(76), y: mode.readInt32LE(80), // dmPosition
      width: mode.readUInt32LE(172), height: mode.readUInt32LE(176),
      hz, primary: !!(flags & DISPLAY_DEVICE_PRIMARY_DEVICE),
    });
  }
  return displays;
}

function xrandrDisplays(req) {
  return new Promise((resolve) => {
    try {
      req("child_process").execFile("xrandr", ["--current"], { timeout: 3000 }, (error, stdout) => {
        resolve(error ? [] : parseXrandr(stdout));
      });
    } catch {
      resolve([]);
    }
  });
}

// The window, in the physical pixels the system uses for its displays.
function windowRect() {
  try {
    const w = window.nw.Window.get();
    const scale = window.devicePixelRatio || 1;
    return { x: w.x * scale, y: w.y * scale, width: w.width * scale, height: w.height * scale };
  } catch {
    return null;
  }
}

// Outside NW.js (Android's WebView) there are no such flags and frames follow the screen: the
// median time between 40 of them.
function measureFrameRate() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== "function") return resolve(null);
    const times = [];
    const step = (t) => {
      times.push(t);
      if (times.length < 41) return requestAnimationFrame(step);
      const gaps = times.slice(1).map((v, i) => v - times[i]).sort((a, b) => a - b);
      resolve(cleanHz(1000 / gaps[gaps.length >> 1]));
    };
    requestAnimationFrame(step);
  });
}

// Resolves to { hz, detected }: detected false means FALLBACK_HZ (the system did not say).
export async function getMonitorRefreshRate() {
  const req = typeof window !== "undefined" && window.nw ? window.require : null;
  if (!req) {
    const hz = await measureFrameRate();
    return hz ? { hz, detected: true } : { hz: FALLBACK_HZ, detected: false };
  }
  try {
    const platform = req("process").platform;
    const displays = platform === "win32" ? windowsDisplays(req) : platform === "linux" ? await xrandrDisplays(req) : [];
    const display = pickDisplay(displays, windowRect());
    if (display) return { hz: display.hz, detected: true };
  } catch (e) {
    console.warn("Could not read the monitor's refresh rate", e);
  }
  return { hz: FALLBACK_HZ, detected: false };
}

// The FPS limit the renderer gets (0 = none). renderer.fpsLimit: "monitor" (the monitor's refresh
// rate, the default), "unlimited" or "custom" (renderer.targetFPS; 0 there = none too).
export function effectiveFpsLimit(renderer, monitorHz) {
  if (renderer?.fpsLimit === "unlimited") return 0;
  if (renderer?.fpsLimit === "custom") {
    const custom = Math.round(Number(renderer.targetFPS));
    return Number.isFinite(custom) && custom >= 0 ? custom : 0;
  }
  return monitorHz ?? FALLBACK_HZ;
}
