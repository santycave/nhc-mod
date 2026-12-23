// Where clips go: a folder on desktop (NW.js has Node's fs), a download elsewhere (Android saves
// downloads in Download/NHCmod, see platform/android/downloads.js).
import { downloadFile } from "../../utils/downloadFile.js";

export const CLIP_EXTENSION = ".hbr2";

const two = (n) => String(n).padStart(2, "0");

// "Clip-2026-12-21-18h05m09s.hbr2": sorts by date and is safe on every file system.
export function clipFileName(prefix, date = new Date()) {
  return `${prefix}-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}-${two(date.getHours())}h${two(date.getMinutes())}m${two(date.getSeconds())}s${CLIP_EXTENSION}`;
}

// Two clips in the same second (a goal clip and the hotkey) must not overwrite each other.
export function uniqueFileName(name, exists) {
  if (!exists(name)) return name;
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!exists(candidate)) return candidate;
  }
}

export function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Node's fs/path/os in NW.js; null on Android and in a plain browser.
export function getNodeModules() {
  if (typeof window === "undefined") return null;
  const req = window.require ?? window.nw?.require;
  if (typeof req !== "function") return null;
  try {
    return { fs: req("fs"), path: req("path"), os: req("os") };
  } catch {
    return null;
  }
}

const listeners = new Set();

// Called after a clip is saved or deleted, so open lists refresh.
export function subscribeClips(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (e) {
      console.error(e);
    }
  });
}

// The clip files, with Node's modules (`node`, as getNodeModules returns them) or without
// (then clips are downloaded and there is no folder to list).
export function createClipStore(node = getNodeModules()) {
  // Documents/NHCmod Clips: where clips go until the player picks another folder. (It was
  // "Haxball Clips": the first start of NHCmod copies that folder here, updater/legacyData.js.)
  const defaultFolder = () => (node ? node.path.join(node.os.homedir(), "Documents", "NHCmod Clips") : null);
  // The folder a setting names. One that is not a full path (a broken setting, e.g. the
  // "C:\fakepath\..." a file input may give) is not used: clips go to the default folder then.
  const folderOf = (setting) => {
    if (!node) return null;
    const custom = typeof setting === "string" ? setting.trim() : "";
    return custom && node.path.isAbsolute(custom) ? custom : defaultFolder();
  };

  return {
    hasFolder: !!node,
    folderOf,
    defaultFolder,

    // Returns { name, path } (path is null when it was downloaded).
    save(bytes, prefix, folderSetting) {
      const name = clipFileName(prefix);
      if (!node) {
        downloadFile(name, "application/octet-stream", bytes);
        return { name, path: null };
      }
      const { fs, path } = node;
      const dir = folderOf(folderSetting);
      fs.mkdirSync(dir, { recursive: true });
      const unique = uniqueFileName(name, (n) => fs.existsSync(path.join(dir, n)));
      const file = path.join(dir, unique);
      fs.writeFileSync(file, bytes);
      changed();
      return { name: unique, path: file };
    },

    // The clips (any .hbr2 in the folder), newest first. A missing folder has none.
    list(folderSetting) {
      if (!node) return [];
      const { fs, path } = node;
      const dir = folderOf(folderSetting);
      if (!fs.existsSync(dir)) return [];
      const clips = [];
      for (const name of fs.readdirSync(dir)) {
        if (!name.toLowerCase().endsWith(CLIP_EXTENSION)) continue;
        const file = path.join(dir, name);
        try {
          const stat = fs.statSync(file);
          if (stat.isFile()) clips.push({ name, path: file, size: stat.size, time: stat.mtimeMs });
        } catch {
          // deleted meanwhile
        }
      }
      return clips.sort((a, b) => b.time - a.time || b.name.localeCompare(a.name));
    },

    read(file) {
      return new Uint8Array(node.fs.readFileSync(file));
    },

    remove(file) {
      node.fs.unlinkSync(file);
      changed();
    },

    // Opens the folder in the system's file manager (creating it first).
    openFolder(folderSetting) {
      if (!node) return;
      const dir = folderOf(folderSetting);
      node.fs.mkdirSync(dir, { recursive: true });
      globalThis.nw?.Shell?.openItem?.(dir);
    },
  };
}

let defaultStore = null;
export const getClipStore = () => (defaultStore ??= createClipStore());
