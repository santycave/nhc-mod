// The pictures the field background is painted with. Four slots:
//   grass          the field of "grass" stadiums (bgType 1)
//   grassOutside   around the field of grass stadiums (by default nothing: the stadium's own color)
//   hockey         the field of "hockey" stadiums (bgType 2)
//   hockeyOutside  around the field of hockey stadiums
// Each slot uses a built-in picture ("default" is the bundled image; the others are painted from it
// at runtime by fieldAssetsLoader.js) or one the player uploaded ("custom:<sha256>", kept in
// IndexedDB by fieldImageStore.js), repeated at a scale (2 = the game's own look).
// Settings: playerData.field = { [slot]: { image, custom, scale } }; `custom` remembers the last
// uploaded picture of the slot, so it can be picked again after trying a built-in one.

export const FIELD_SLOTS = ["grass", "grassOutside", "hockey", "hockeyOutside"];

// The renderer image each slot replaces (renderer.js params.images and setFieldAssets keys).
export const SLOT_IMAGE_KEYS = { grass: "grass", grassOutside: "grassOutside", hockey: "concrete", hockeyOutside: "concrete2" };

// The bundled picture a slot's variants are painted from, unless the variant names another (`base`).
export const SLOT_BASE = { grass: "grass", grassOutside: "grass", hockey: "hockey", hockeyOutside: "hockeyOutside" };

// The color grass stadiums usually have around the field (the classic ones' bgColor): what the
// settings previews show for "default" around the grass field.
export const STADIUM_GRASS_COLOR = "#718c5a";

export const DEFAULT_SCALE = 2;
// Not 0: a picture drawn at scale 0 cannot repeat. Typing 0 gives this minimum.
export const MIN_SCALE = 0.01;
export const MAX_SCALE = 5;

export const CUSTOM_PREFIX = "custom:";

// Built-in pictures of each slot. A variant other than "default" is a recipe applied to the
// slot's bundled image (or the one `base` names): `shade` covers it with a translucent color,
// `stripes` lightens and darkens alternate tiles (mowing stripes), `color` is one solid color (the
// average of the bundled image, for the classic look without texture). `none`: no picture at all
// (the renderer keeps the stadium's color).
export const FIELD_VARIANTS = {
  grass: [
    { id: "default" },
    { id: "dark", shade: { color: "#0b1a06", alpha: 0.35 } },
    { id: "striped", stripes: { alpha: 0.07 } },
    { id: "flat", color: "#749864" },
  ],
  grassOutside: [
    { id: "default", none: true },
    { id: "grass", base: "grass" },
    { id: "dark", base: "grass", shade: { color: "#0b1a06", alpha: 0.45 } },
    { id: "flat", color: "#5f7b4c" },
    { id: "concrete", base: "hockeyOutside" },
  ],
  hockey: [
    { id: "default" },
    { id: "dark", shade: { color: "#000000", alpha: 0.35 } },
    { id: "flat", color: "#6d6d6d" },
  ],
  hockeyOutside: [
    { id: "default" },
    { id: "dark", shade: { color: "#000000", alpha: 0.35 } },
    { id: "flat", color: "#575757" },
  ],
};

export const isCustomRef = (value) => typeof value === "string" && /^custom:[0-9a-f]{64}$/.test(value);
export const customRef = (hash) => CUSTOM_PREFIX + hash;
export const customHash = (ref) => (isCustomRef(ref) ? ref.slice(CUSTOM_PREFIX.length) : null);

export function defaultSlotSettings() {
  return { image: "default", custom: null, scale: DEFAULT_SCALE };
}

export function defaultFieldSettings() {
  return Object.fromEntries(FIELD_SLOTS.map((slot) => [slot, defaultSlotSettings()]));
}

export function normalizeScale(value) {
  const n = Number(value);
  if (value === null || value === "" || !Number.isFinite(n)) return DEFAULT_SCALE;
  const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));
  return Math.round(clamped * 100) / 100;
}

const isVariant = (slot, id) => FIELD_VARIANTS[slot].some((variant) => variant.id === id);

export function normalizeSlotSettings(slot, raw) {
  const settings = raw && typeof raw === "object" ? raw : {};
  const custom = isCustomRef(settings.custom) ? settings.custom : null;
  let image = settings.image;
  if (!isVariant(slot, image) && !isCustomRef(image)) image = "default";
  return { image, custom: custom ?? (isCustomRef(image) ? image : null), scale: normalizeScale(settings.scale) };
}

export function normalizeFieldSettings(raw) {
  const settings = raw && typeof raw === "object" ? raw : {};
  return Object.fromEntries(FIELD_SLOTS.map((slot) => [slot, normalizeSlotSettings(slot, settings[slot])]));
}

export function isDefaultSlot(settings) {
  return settings.image === "default" && settings.scale === DEFAULT_SCALE;
}

// What a slot shows: { slot, imageKey, scale, variant, custom } where `variant` is the built-in
// recipe ("default" when it is the bundled image as is) and `custom` the uploaded picture to use
// instead, if any (the variant is then the fallback when that picture cannot be read).
export function resolveFieldSlot(slot, raw) {
  const settings = normalizeSlotSettings(slot, raw);
  const custom = isCustomRef(settings.image) ? settings.image : null;
  const variant = FIELD_VARIANTS[slot].find((v) => v.id === (custom ? "default" : settings.image));
  return { slot, imageKey: SLOT_IMAGE_KEYS[slot], scale: settings.scale, variant, custom };
}

export function resolveFieldSettings(raw) {
  const settings = normalizeFieldSettings(raw);
  return Object.fromEntries(FIELD_SLOTS.map((slot) => [slot, resolveFieldSlot(slot, settings[slot])]));
}

// The slots whose picture or scale differ between two settings (to reload only those).
export function changedSlots(before, after) {
  const a = normalizeFieldSettings(before), b = normalizeFieldSettings(after);
  return FIELD_SLOTS.filter((slot) => a[slot].image !== b[slot].image || a[slot].scale !== b[slot].scale);
}

// The player's field settings, published by App so renderers created outside React components
// (createGameRenderer, used by rooms and replays) can read them.
let current = null;
export function setFieldSettings(settings) {
  current = settings ?? null;
}
export function getFieldSettings() {
  return current;
}
