// Profiles: several sets of settings, each with its own auth key, nick, flag, avatar, language,
// theme, keys, video, sound, addons... Every key of the player data belongs to the profile, also
// the ones added in later versions, because a profile keeps the whole object.
//
// Storage (localStorage, or anything with getItem/setItem/removeItem):
//   "profiles"         { currentId, list: [{ id, name, createdAt }] }
//   "playerData"       the settings of the profile in use. The whole app reads and writes this key
//                      as it always did, so it does not need to know about profiles.
//   "playerData:<id>"  the saved settings of each of the other profiles.
// Switching saves "playerData" as the copy of the profile that was in use and moves the copy of
// the other one into "playerData". Only the profile in use lacks a copy, except in the middle of
// a switch: init() finishes a switch that the app was closed in the middle of.

import { isAuthKey } from "./authKey.js";

export const PROFILES_KEY = "profiles";
export const LIVE_KEY = "playerData";
export const PROFILE_FILE_TYPE = "nhc-profile";
export const PROFILE_FILE_VERSION = 1;
export const MAX_PROFILE_NAME = 32;

const ID_PATTERN = /^[a-z0-9-]{1,40}$/;

const slotKey = (id) => `${LIVE_KEY}:${id}`;
const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const copy = (value) => JSON.parse(JSON.stringify(value));
const coded = (code, message) => Object.assign(new Error(message), { code });

export function cleanProfileName(name) {
  return typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, MAX_PROFILE_NAME) : "";
}

// `name`, or "name (2)", "name (3)"... when another profile already has it.
export function uniqueProfileName(name, taken) {
  const base = cleanProfileName(name).replace(/ \(\d+\)$/, "") || "Profile";
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const first = cleanProfileName(name) || base;
  if (!used.has(first.toLowerCase())) return first;
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, MAX_PROFILE_NAME - String(n).length - 3)} (${n})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

// The file a profile is exported to (and imported from).
export function serializeProfile(profile, data) {
  return JSON.stringify({
    type: PROFILE_FILE_TYPE,
    version: PROFILE_FILE_VERSION,
    name: profile.name,
    createdAt: profile.createdAt,
    data,
  }, null, 2);
}

// Reads an exported profile. Throws an Error with a `code`: "badJson" (not JSON at all) or
// "notProfile" (JSON, but not a profile).
export function parseProfileFile(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw coded("badJson", "The file is not valid JSON");
  }
  if (!isPlainObject(file) || file.type !== PROFILE_FILE_TYPE || !isPlainObject(file.data)) {
    throw coded("notProfile", "The file is not a profile");
  }
  const data = copy(file.data);
  // A broken key would only make joining rooms fail later: drop it (a new one is made when needed).
  if (data.authKey != null && !isAuthKey(data.authKey)) data.authKey = null;
  // A clips folder on another computer (\\server\share): Windows would send it the player's login
  // the moment the clips are listed or saved. Clips go to the default folder instead.
  if (isPlainObject(data.clips) && typeof data.clips.folder === "string" && /^\s*[\\/]{2}/.test(data.clips.folder)) {
    data.clips = { ...data.clips, folder: "" };
  }
  return {
    name: cleanProfileName(file.name),
    createdAt: Number.isFinite(file.createdAt) ? file.createdAt : null,
    data,
  };
}

function defaultMakeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// options.now: clock (tests); options.makeId: id generator (tests). Ids are made unique anyway.
export function createProfileStore(storage, { now = () => Date.now(), makeId = defaultMakeId } = {}) {
  const readJSON = (key) => {
    try {
      const text = storage.getItem(key);
      return text == null ? null : JSON.parse(text);
    } catch {
      return null;
    }
  };
  const writeJSON = (key, value) => storage.setItem(key, JSON.stringify(value));
  const readSlot = (id) => {
    const data = readJSON(slotKey(id));
    return isPlainObject(data) ? data : null;
  };

  const newId = (taken) => {
    const base = String(makeId()).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30) || "p";
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    return id;
  };

  // The index, without broken or repeated entries. null when there is none.
  const readIndex = () => {
    const index = readJSON(PROFILES_KEY);
    if (!isPlainObject(index) || !Array.isArray(index.list)) return null;
    const seen = new Set();
    const list = [];
    for (const p of index.list) {
      if (!isPlainObject(p) || typeof p.id !== "string" || !ID_PATTERN.test(p.id) || seen.has(p.id)) continue;
      seen.add(p.id);
      list.push({
        id: p.id,
        name: cleanProfileName(p.name) || p.id,
        createdAt: Number.isFinite(p.createdAt) ? p.createdAt : 0,
      });
    }
    return { currentId: typeof index.currentId === "string" ? index.currentId : null, list };
  };
  const writeIndex = (index) => writeJSON(PROFILES_KEY, index);

  const requireIndex = () => {
    const index = readIndex();
    if (!index || !index.list.length) throw coded("noProfiles", "Profiles are not initialized");
    return index;
  };
  const requireProfile = (index, id) => {
    const profile = index.list.find((p) => p.id === id);
    if (!profile) throw coded("notFound", `No profile ${id}`);
    return profile;
  };

  const store = {
    // Call once before the app reads "playerData". defaultName: the name of the first profile.
    init(defaultName = "Default") {
      const index = readIndex() ?? { currentId: null, list: [] };
      const ids = new Set(index.list.map((p) => p.id));
      if (!ids.has(index.currentId)) {
        // First run with profiles (or a damaged index): the settings in use become a profile of
        // their own, so they are never lost.
        const id = ID_PATTERN.test(index.currentId ?? "") ? index.currentId : newId(ids);
        const name = uniqueProfileName(defaultName, index.list.map((p) => p.name));
        index.list.unshift({ id, name, createdAt: now() });
        index.currentId = id;
        writeIndex(index);
      }
      // A switch the app was closed in the middle of: the copy of the profile in use is the
      // right data (the profile it was leaving already has its own copy).
      const pending = readSlot(index.currentId);
      if (pending) {
        writeJSON(LIVE_KEY, pending);
        storage.removeItem(slotKey(index.currentId));
      }
      return store.getIndex();
    },

    // { currentId, list: [{ id, name, createdAt }] } (a copy).
    getIndex() {
      return readIndex() ?? { currentId: null, list: [] };
    },

    // The settings of a profile. live: the settings in use when the caller has newer ones than
    // "playerData" (the app saves them a moment after changing them).
    readData(id, live) {
      const index = requireIndex();
      requireProfile(index, id);
      if (id === index.currentId) return copy(live ?? readJSON(LIVE_KEY) ?? {});
      return readSlot(id) ?? {};
    },

    // Every profile with its settings: [{ id, name, createdAt, current, data }].
    entries(live) {
      const index = store.getIndex();
      return index.list.map((p) => ({
        ...p,
        current: p.id === index.currentId,
        data: p.id === index.currentId ? copy(live ?? readJSON(LIVE_KEY) ?? {}) : readSlot(p.id) ?? {},
      }));
    },

    // A new profile with these settings (not switched to). Returns { id, name, createdAt }.
    create(name, data = {}) {
      const index = requireIndex();
      const profile = {
        id: newId(new Set(index.list.map((p) => p.id))),
        name: uniqueProfileName(name, index.list.map((p) => p.name)),
        createdAt: now(),
      };
      writeJSON(slotKey(profile.id), isPlainObject(data) ? data : {});
      index.list.push(profile);
      writeIndex(index);
      return { ...profile };
    },

    duplicate(id, live) {
      const index = requireIndex();
      const source = requireProfile(index, id);
      return store.create(source.name, store.readData(id, live));
    },

    rename(id, name) {
      const clean = cleanProfileName(name);
      if (!clean) throw coded("emptyName", "The name is empty");
      const index = requireIndex();
      requireProfile(index, id).name = clean;
      writeIndex(index);
      return clean;
    },

    // Changes one setting of a profile that is not in use (the one in use is changed through the app).
    setField(id, field, value) {
      const index = requireIndex();
      requireProfile(index, id);
      if (id === index.currentId) throw coded("inUse", "Change the profile in use through the app");
      writeJSON(slotKey(id), { ...(readSlot(id) ?? {}), [field]: value });
    },

    // Makes `id` the profile in use and returns its settings, for the app to load them.
    // live: the current settings (see readData). On failure nothing changes.
    switchTo(id, live) {
      const index = requireIndex();
      requireProfile(index, id);
      const from = index.currentId;
      if (id === from) return store.readData(id, live);
      const target = readSlot(id) ?? {};
      writeJSON(slotKey(from), live ?? readJSON(LIVE_KEY) ?? {});
      try {
        writeIndex({ ...index, currentId: id });
        writeJSON(LIVE_KEY, target);
      } catch (e) {
        try {
          writeIndex(index);
          storage.removeItem(slotKey(from));
        } catch {
          // init() finishes the switch on the next start.
        }
        throw e;
      }
      storage.removeItem(slotKey(id));
      return target;
    },

    // Deletes a profile; never the last one. Deleting the one in use first switches to another:
    // returns { id, data } of that one then (for the app to load), otherwise null.
    remove(id, live) {
      let index = requireIndex();
      requireProfile(index, id);
      if (index.list.length <= 1) throw coded("lastProfile", "The last profile cannot be deleted");
      let switched = null;
      if (id === index.currentId) {
        const next = index.list.find((p) => p.id !== id);
        switched = { id: next.id, data: store.switchTo(next.id, live) };
        index = requireIndex();
      }
      index.list = index.list.filter((p) => p.id !== id);
      writeIndex(index);
      storage.removeItem(slotKey(id));
      return switched;
    },

    // file: what parseProfileFile() returned. Added as a new profile (never replaces one).
    importProfile(file) {
      return store.create(file.name || "Imported", file.data);
    },
  };
  return store;
}
