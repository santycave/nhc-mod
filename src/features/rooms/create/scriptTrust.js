// Room scripts run in the client's own window: unlike haxball.com's headless page, they can reach
// the computer (files, programs, every profile's auth key). So a script the player has not run yet
// (new, changed, imported in a profile...) is only started after they confirm it.
//
// The scripts already confirmed are kept by their SHA-256, in their own localStorage key: not in the
// player data, so an exported profile can carry a script but never its confirmation.

export const TRUSTED_SCRIPTS_KEY = "trustedRoomScripts";
const MAX_TRUSTED = 50;

export async function scriptHash(code) {
  const bytes = new TextEncoder().encode(code ?? "");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function readTrusted(storage) {
  try {
    const list = JSON.parse(storage.getItem(TRUSTED_SCRIPTS_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((h) => typeof h === "string") : [];
  } catch {
    return [];
  }
}

// storage: localStorage, or anything with getItem/setItem.
export function createScriptTrust(storage = globalThis.localStorage) {
  return {
    async isTrusted(code) {
      return readTrusted(storage).includes(await scriptHash(code));
    },
    // The newest confirmations are kept; very old ones are asked again.
    async trust(code) {
      const hash = await scriptHash(code);
      const list = [hash, ...readTrusted(storage).filter((h) => h !== hash)].slice(0, MAX_TRUSTED);
      try {
        storage.setItem(TRUSTED_SCRIPTS_KEY, JSON.stringify(list));
      } catch (e) {
        console.error("Could not save the confirmed script", e);
      }
    },
  };
}
