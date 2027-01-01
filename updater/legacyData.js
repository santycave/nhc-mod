// Bringing the player's data over from the app's old names (NHCmod, Node Haxball Client).
//
// NW.js keeps an app's data in a folder named after package.json's "name"
// (%LOCALAPPDATA%\<name>\User Data, ~/.config/<name>), so CVApp starts with an empty one. The
// web storage there (localStorage: profiles and settings; IndexedDB: sounds, avatars, field
// pictures, stadiums) belongs to the app's origin, chrome-extension://<id>; package.json's
// "domain" keeps the old id, so the old data can be read and written with the same keys.
//
// On CVApp's first start (main.js), if the old folder exists, CVApp runs itself once more with
// --user-data-dir=<old folder> and LEGACY_EXPORT_FLAG: that hidden instance reads the old storage
// through the browser itself (no database files are copied by hand) and writes it to a temp file,
// which the normal start then loads (both through a hidden page, updater/storage.html). The plugins
// folder and the default clips folder are copied.
// Nothing of the old installation is changed or deleted.
import { Buffer } from "node:buffer";
import child_process from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

// The app's old names, the newest first: the data of the first one found is brought.
export const LEGACY_NAMES = ["nhcmod", "node-haxball-client"];
export const LEGACY_EXPORT_FLAG = "--nhc-export-legacy=";
export const MAX_ATTEMPTS = 3;
export const LEGACY_CLIPS_FOLDERS = ["NHCmod Clips", "Haxball Clips"];
export const CLIPS_FOLDER = "CVApp Clips";
const EXPORT_TIMEOUT_MS = 30000;
const OLD_APP_WAIT_MS = 15000;

// The old app's user data folder, where this app's is (the segment named after the app swapped).
export function legacyPaths(dataPath, appName, sep = path.sep, legacyName = LEGACY_NAMES[0]) {
  // Parse with the rules of the separator, not of the OS running this (the tests use both).
  const paths = sep === "\\" ? path.win32 : path.posix;
  const parts = paths.dirname(dataPath).split(/[\\/]/);
  const index = parts.lastIndexOf(appName);
  if (index < 0 || LEGACY_NAMES.includes(appName)) return null;
  parts[index] = legacyName;
  const userData = parts.join(sep);
  return { userData, dataPath: userData + sep + paths.basename(dataPath) };
}

// ---- Values of the web storage, as JSON (IndexedDB holds Blobs and binary data) ----

const TAG = "__nhcLegacy";
const toBase64 = (bytes) => Buffer.from(bytes).toString("base64");

// The values come from another window (the hidden page), so `instanceof` does not work on them:
// their kind is told by their tag ("[object Blob]"...).
const kindOf = (value) => Object.prototype.toString.call(value).slice(8, -1);

export async function encodeValue(value) {
  if (value === null || typeof value !== "object") return value;
  const kind = kindOf(value);
  if (kind === "Blob" || kind === "File") {
    return { [TAG]: "blob", type: value.type, data: toBase64(new Uint8Array(await value.arrayBuffer())) };
  }
  if (kind === "ArrayBuffer") return { [TAG]: "arraybuffer", data: toBase64(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value)) {
    return { [TAG]: "typed", kind, data: toBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  }
  if (kind === "Date") return { [TAG]: "date", time: value.getTime() };
  if (Array.isArray(value)) return Promise.all(value.map(encodeValue));
  if (kind === "Map") return { [TAG]: "map", entries: await Promise.all([...value].map(async ([k, v]) => [await encodeValue(k), await encodeValue(v)])) };
  if (kind === "Set") return { [TAG]: "set", values: await Promise.all([...value].map(encodeValue)) };
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = await encodeValue(v);
  return out;
}

export function decodeValue(value, scope = globalThis) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => decodeValue(v, scope));
  const bytes = () => new Uint8Array(Buffer.from(value.data, "base64"));
  switch (value[TAG]) {
    case "blob": return new scope.Blob([bytes()], { type: value.type });
    case "arraybuffer": return bytes().buffer;
    case "typed": {
      const Kind = scope[value.kind] ?? Uint8Array;
      const b = bytes();
      return new Kind(b.buffer, b.byteOffset, b.byteLength / (Kind.BYTES_PER_ELEMENT ?? 1));
    }
    case "date": return new Date(value.time);
    case "map": return new Map(value.entries.map(([k, v]) => [decodeValue(k, scope), decodeValue(v, scope)]));
    case "set": return new Set(value.values.map((v) => decodeValue(v, scope)));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = decodeValue(v, scope);
  return out;
}

// ---- Reading and writing a window's storage (run in the app's own pages) ----

const request = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

// { localStorage: { key: value }, indexedDB: [{ name, version, stores: [...] }] }
export async function exportStorage(win) {
  const local = {};
  for (let i = 0; i < win.localStorage.length; i++) {
    const key = win.localStorage.key(i);
    local[key] = win.localStorage.getItem(key);
  }
  const databases = [];
  for (const { name, version } of await win.indexedDB.databases()) {
    const db = await request(win.indexedDB.open(name));
    try {
      const stores = [];
      for (const storeName of db.objectStoreNames) {
        const store = db.transaction(storeName, "readonly").objectStore(storeName);
        const indexes = [...store.indexNames].map((n) => {
          const index = store.index(n);
          return { name: n, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
        });
        const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
        const records = [];
        for (let i = 0; i < keys.length; i++) records.push([await encodeValue(keys[i]), await encodeValue(values[i])]);
        stores.push({ name: storeName, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes, records });
      }
      databases.push({ name, version, stores });
    } finally {
      db.close();
    }
  }
  return { localStorage: local, indexedDB: databases };
}

// Writes an export into this window's storage. Databases that already exist here are left alone.
export async function importStorage(win, dump) {
  for (const [key, value] of Object.entries(dump.localStorage ?? {})) win.localStorage.setItem(key, value);
  const existing = new Set((await win.indexedDB.databases()).map((d) => d.name));
  let records = 0;
  for (const database of dump.indexedDB ?? []) {
    if (existing.has(database.name)) continue;
    const open = win.indexedDB.open(database.name, database.version);
    open.onupgradeneeded = () => {
      for (const s of database.stores) {
        const store = open.result.createObjectStore(s.name, { keyPath: s.keyPath ?? undefined, autoIncrement: s.autoIncrement });
        for (const index of s.indexes) store.createIndex(index.name, index.keyPath, { unique: index.unique, multiEntry: index.multiEntry });
      }
    };
    const db = await request(open);
    try {
      for (const s of database.stores) {
        if (!s.records.length) continue;
        const tx = db.transaction(s.name, "readwrite");
        const store = tx.objectStore(s.name);
        for (const [key, value] of s.records) {
          const decoded = decodeValue(value, win);
          if (s.keyPath == null) store.put(decoded, decodeValue(key, win));
          else store.put(decoded);
          records++;
        }
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      }
    } finally {
      db.close();
    }
  }
  return { keys: Object.keys(dump.localStorage ?? {}).length, databases: (dump.indexedDB ?? []).length, records };
}

// ---- The old app's folder (Node side of main.js) ----

// Whether the old app is running on its data folder (its process singleton lock).
export function isLegacyAppRunning(userData, { platform = process.platform, fsModule = fs, hostname = os.hostname() } = {}) {
  if (platform === "win32") {
    let fd;
    try {
      fd = fsModule.openSync(path.join(userData, "lockfile"), "r+");
    } catch (e) {
      return e.code !== "ENOENT"; // held open by the running app
    }
    fsModule.closeSync(fd);
    return false; // left behind by a crash
  }
  try {
    const [host, pid] = fsModule.readlinkSync(path.join(userData, "SingletonLock")).split(/-(?=\d+$)/);
    if (host !== hostname) return false;
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs the hidden exporting instance on the old data folder; resolves with the export or null.
export async function runLegacyExport({ execPath, appArgs = [], userData, log = () => {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvapp-migrate-"));
  const file = path.join(dir, "export.json");
  try {
    const child = child_process.spawn(execPath, [...appArgs, `--user-data-dir=${userData}`, `${LEGACY_EXPORT_FLAG}${file}`], { stdio: "ignore", windowsHide: true });
    const exited = await Promise.race([
      new Promise((resolve) => child.once("exit", () => resolve(true)).once("error", (e) => { log(`could not start: ${e.message}`); resolve(true); })),
      sleep(EXPORT_TIMEOUT_MS).then(() => false),
    ]);
    if (!exited) {
      log("the export took too long");
      child.kill();
      return null;
    }
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } finally {
    // It holds the profiles' private auth keys: never left behind.
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Copies a folder that is missing (or empty) here from the old place; never overwrites.
export function copyFolderIfMissing(from, to) {
  if (!fs.existsSync(from)) return false;
  if (fs.existsSync(to) && fs.readdirSync(to).length) return false;
  fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false });
  return true;
}

// A hidden page of the app's own origin, for its web storage: main.js's background page has Node's
// localStorage (Node 25's, which is not the browser's) in place of the browser's.
export function openStorageWindow(nw) {
  return new Promise((resolve, reject) => {
    try {
      nw.Window.open("updater/storage.html", { show: false, width: 200, height: 100 }, (w) => {
        w.on("loaded", () => resolve({ win: w.window, close: () => w.close(true) }));
      });
    } catch (e) {
      reject(e);
    }
  });
}

// Written once the migration is done or given up (in the user data folder, so the hidden window
// is only opened on the first starts): { at, result } or { attempts }.
const markerFile = (nw) => path.join(path.dirname(nw.App.dataPath), "legacy-import.json");
function readMarker(nw) {
  try {
    return JSON.parse(fs.readFileSync(markerFile(nw), "utf8"));
  } catch {
    return null;
  }
}
function writeMarker(nw, value) {
  try {
    fs.writeFileSync(markerFile(nw), JSON.stringify(value));
  } catch {
    // tried again at the next start
  }
}

// The whole migration, from main.js. Resolves when done or skipped; never throws.
export async function migrateLegacyData({ nw, log = () => {} }) {
  let storage = null;
  try {
    const state = readMarker(nw);
    if (state?.at || (state?.attempts ?? 0) >= MAX_ATTEMPTS) return;
    let legacy = null;
    let legacyName = null;
    for (const name of LEGACY_NAMES) {
      const found = legacyPaths(nw.App.dataPath, nw.App.manifest.name, path.sep, name);
      if (found && fs.existsSync(path.join(found.userData, "Local State"))) {
        legacy = found;
        legacyName = name;
        break;
      }
    }
    if (!legacy) {
      writeMarker(nw, { at: Date.now(), result: "nothing to bring" });
      return;
    }
    storage = await openStorageWindow(nw);
    const store = storage.win.localStorage;
    // This app was already used (e.g. the old data could not be read at its first start): its
    // own data stays as it is.
    if (store.getItem("playerData") != null || store.getItem("profiles") != null) {
      writeMarker(nw, { at: Date.now(), result: "this app already had data" });
      return;
    }
    log(`Bringing the data of ${legacyName} from ${legacy.userData}`);
    const end = Date.now() + OLD_APP_WAIT_MS;
    while (isLegacyAppRunning(legacy.userData) && Date.now() < end) await sleep(500);
    if (isLegacyAppRunning(legacy.userData)) {
      writeMarker(nw, { attempts: (state?.attempts ?? 0) + 1 });
      log(`${legacyName} is open: its data is brought the next time`);
      return;
    }
    // A build has its app in package.nw next to the executable; from source, the app folder.
    const packaged = path.join(path.dirname(process.execPath), "package.nw");
    const appArgs = [fs.existsSync(packaged) ? packaged : process.cwd()];
    const dump = await runLegacyExport({ execPath: process.execPath, appArgs, userData: legacy.userData, log });
    if (!dump) {
      writeMarker(nw, { attempts: (state?.attempts ?? 0) + 1 });
      log("The old data could not be read");
      return;
    }
    const result = await importStorage(storage.win, dump);
    const plugins = copyFolderIfMissing(path.join(legacy.dataPath, "addons"), path.join(nw.App.dataPath, "addons"));
    const documents = path.join(os.homedir(), "Documents");
    const clips = LEGACY_CLIPS_FOLDERS.some((folder) => copyFolderIfMissing(path.join(documents, folder), path.join(documents, CLIPS_FOLDER)));
    const summary = `${result.keys} settings, ${result.records} stored files and stadiums${plugins ? ", plugins" : ""}${clips ? ", clips" : ""}`;
    writeMarker(nw, { at: Date.now(), result: summary });
    log(`Brought from ${legacyName}: ${summary}`);
  } catch (e) {
    log(`Bringing the old data failed: ${e?.stack ?? e}`);
  } finally {
    storage?.close();
  }
}

// The hidden exporting instance: main.js calls this instead of starting the app.
export async function exportLegacyData({ nw, file }) {
  let storage = null;
  try {
    storage = await openStorageWindow(nw);
    const dump = await exportStorage(storage.win);
    fs.writeFileSync(file, JSON.stringify(dump), { mode: 0o600 });
  } catch (e) {
    try {
      fs.writeFileSync(`${file}.error`, String(e?.stack ?? e));
    } catch {
      // nothing else to do
    }
  } finally {
    storage?.close();
  }
}
