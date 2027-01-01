// New defaults for settings that existing profiles already saved: a profile keeps every value it
// stored, so a changed default would never reach it. Each step below runs once per profile (the
// profile's settingsVersion says which ones it had), so whatever the player changes afterwards
// stays as they left it. A new step gets the next number and goes at the end.

const STEPS = [
  // 1 (CVApp): the FPS limit follows the monitor's refresh rate (it was a fixed 80 FPS; an own
  // number is kept), immediate render is on and Discord Rich Presence is on.
  (data) => {
    const renderer = { ...(data.renderer ?? {}) };
    if (renderer.fpsLimit === undefined) {
      const old = renderer.targetFPS;
      renderer.fpsLimit = old === undefined || old === 80 ? "monitor" : Number(old) === 0 ? "unlimited" : "custom";
    }
    renderer.immediateRender = true;
    return { ...data, renderer, discord: { ...(data.discord ?? {}), enabled: true } };
  },
  // 2: the "Default" theme replaces Classic as the one everybody starts with, and Midnight and
  // Emerald are gone. A theme of the player's own is kept.
  (data) =>
    [undefined, "classic", "midnight", "emerald"].includes(data.theme) ? { ...data, theme: "default" } : data,
];

export const SETTINGS_VERSION = STEPS.length;

// Settings saved by an older version (no settingsVersion: before steps existed), with the steps
// they are missing applied. Anything else is returned as it is.
export function upgradeSettings(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const from = Number.isInteger(data.settingsVersion) && data.settingsVersion >= 0 ? data.settingsVersion : 0;
  if (from >= STEPS.length) return data;
  let out = data;
  for (let step = from; step < STEPS.length; step++) out = STEPS[step](out);
  return { ...out, settingsVersion: STEPS.length };
}
