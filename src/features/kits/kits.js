// Team kits (uniforms): what a HaxBall admin sets with
//   /colors red|blue <angle> <text color> <stripe 1> [stripe 2] [stripe 3]
// A kit keeps its colors as 6-digit hex strings without "#" (as typed in /colors) and the angle of
// the stripes in degrees, 0-359. The game keeps that angle in 256 steps per turn
// (TeamColors.angle), so a few angles round: angleToGame/angleFromGame do what node-haxball does.

export const MAX_STRIPES = 3;
export const MAX_KIT_NAME = 40;
export const MAX_SAVED_KITS = 200;
export const KITS_FILE_FORMAT = "nhc-kits";
export const KITS_FILE_VERSION = 1;
export const TEAM_IDS = { red: 1, blue: 2 };
const TEAM_NAMES = { 1: "red", 2: "blue" };

export const COLORS_USAGE = "/colors <red|blue> <angle> <text color> <color 1> [color 2] [color 3]";

// A whole number of degrees, 0-359 (360 is 0, -90 is 270), or null when it is not a number.
export function normalizeAngle(value) {
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return ((Math.round(n) % 360) + 360) % 360;
}

// The TeamColors.angle the game stores for an angle in degrees (room.setTeamColors does 256*angle/360|0).
export function angleToGame(degrees) {
  return ((256 * (normalizeAngle(degrees) ?? 0)) / 360) | 0;
}

// The angle in degrees of a TeamColors.angle (as TeamColors.angleDeg reads it).
export function angleFromGame(raw) {
  const steps = ((Math.trunc(Number(raw) || 0) % 256) + 256) % 256;
  return Math.ceil((360 * steps) / 256) % 360;
}

// The rotation (radians) the game's renderer gives the stripes of a kit.
export function gameRotation(degrees) {
  return (Math.PI * angleToGame(degrees)) / 128;
}

// "#E56E56", "e56e56", "0xE56E56" or a number 0-0xFFFFFF -> "E56E56"; null for anything else.
export function normalizeColor(value) {
  if (typeof value === "number")
    return Number.isInteger(value) && value >= 0 && value <= 0xffffff ? value.toString(16).padStart(6, "0").toUpperCase() : null;
  if (typeof value !== "string") return null;
  const hex = value.trim().replace(/^(#|0x)/i, "");
  return /^[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : null;
}

// A color written in a /colors command. HaxBall reads it as parseInt("0x" + token), so 1-6 hex
// digits are valid and "FFF" means 000FFF, not white.
export function parseCommandColor(token) {
  const hex = String(token ?? "").trim().replace(/^(#|0x)/i, "");
  return /^[0-9a-f]{1,6}$/i.test(hex) ? hex.padStart(6, "0").toUpperCase() : null;
}

export const colorToNumber = (hex) => parseInt(hex, 16);

function cleanName(name) {
  const text = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
  return text.slice(0, MAX_KIT_NAME);
}

// A valid kit { id, name, angle, text, stripes } from anything that looks like one, or null.
// Missing angle/text take the game's defaults (0 and white); 1-3 stripes are required.
export function normalizeKit(raw) {
  if (!raw || typeof raw !== "object") return null;
  const angle = normalizeAngle(raw.angle ?? 0);
  const text = normalizeColor(raw.text ?? "FFFFFF");
  if (angle == null || !text || !Array.isArray(raw.stripes)) return null;
  const stripes = raw.stripes.slice(0, MAX_STRIPES).map(normalizeColor);
  if (stripes.length === 0 || stripes.some((stripe) => !stripe)) return null;
  const id = typeof raw.id === "string" && raw.id ? raw.id.slice(0, 64) : null;
  return { id, name: cleanName(raw.name), angle, text, stripes };
}

// The saved kits (playerData.kits), valid and with unique ids; anything broken is dropped.
export function normalizeSavedKits(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const kits = [];
  for (const raw of list) {
    const kit = normalizeKit(raw);
    if (!kit || !kit.id || seen.has(kit.id) || isPresetId(kit.id)) continue;
    seen.add(kit.id);
    kits.push(kit);
    if (kits.length >= MAX_SAVED_KITS) break;
  }
  return kits;
}

export function newKitId() {
  return `kit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Same colors and angle (the name and id do not count).
export function sameColors(a, b) {
  return !!a && !!b && a.angle === b.angle && a.text === b.text &&
    a.stripes.length === b.stripes.length && a.stripes.every((stripe, i) => stripe === b.stripes[i]);
}

export function sameKit(a, b) {
  return sameColors(a, b) && a.name === b.name;
}

// Generic kits that are always offered (no real club names or crests).
export const KIT_PRESETS = [
  { id: "preset:classic-red", name: "Classic Red", angle: 0, text: "FFFFFF", stripes: ["E56E56"] },
  { id: "preset:classic-blue", name: "Classic Blue", angle: 0, text: "FFFFFF", stripes: ["5689E5"] },
  { id: "preset:white", name: "White", angle: 0, text: "000000", stripes: ["FFFFFF"] },
  { id: "preset:black-white-stripes", name: "Black & White stripes", angle: 0, text: "D62E2E", stripes: ["FFFFFF", "000000", "FFFFFF"] },
  { id: "preset:green-white-hoops", name: "Green & White hoops", angle: 90, text: "000000", stripes: ["138A36", "FFFFFF", "138A36"] },
  { id: "preset:yellow", name: "Yellow", angle: 0, text: "1E3A8A", stripes: ["F5D90A"] },
];

export const isPresetId = (id) => typeof id === "string" && id.startsWith("preset:");

// Reads a /colors command: "/colors red 60 FFFFFF 000000 FF0000", the same without "/colors"
// ("red 60 FFFFFF 000000", as kits are often shared) or without the team ("60 FFFFFF 000000").
// "/colors blue clear" puts a team back to its default colors.
// Returns { ok: true, team: 1|2|null, kit: { angle, text, stripes } } or { ok: true, team, clear: true },
// or { ok: false, error } with error "empty", "angle", "colors" (too few) or "color" (not hex).
// Like HaxBall, colors after the third stripe are ignored.
export function parseColorsCommand(input) {
  const tokens = typeof input === "string" ? input.trim().split(/\s+/).filter(Boolean) : [];
  const word = (i) => tokens[i]?.toLowerCase();
  if (word(0) === "/colors" || word(0) === "colors") tokens.shift();
  let team = null;
  if (word(0) === "red" || word(0) === "blue") team = TEAM_IDS[tokens.shift().toLowerCase()];
  if (tokens.length === 0) return { ok: false, error: "empty" };
  if (word(0) === "clear") return { ok: true, team, clear: true };
  // HaxBall reads the angle with parseInt: decimals are cut, any whole number is an angle.
  if (!/^[+-]?\d+(\.\d+)?$/.test(tokens[0])) return { ok: false, error: "angle" };
  const angle = normalizeAngle(Math.trunc(Number(tokens[0])));
  const colors = tokens.slice(1, 2 + MAX_STRIPES).map(parseCommandColor);
  if (colors.length < 2) return { ok: false, error: "colors" };
  if (colors.some((color) => !color)) return { ok: false, error: "color" };
  return { ok: true, team, kit: { angle, text: colors[0], stripes: colors.slice(1) } };
}

// The /colors command that sets this kit for a team (1 red, 2 blue).
export function formatColorsCommand(kit, team = 1) {
  return `/colors ${TEAM_NAMES[team] ?? "red"} ${kit.angle} ${kit.text} ${kit.stripes.join(" ")}`;
}

// The arguments after the team id for room.setTeamColors(teamId, angle, textColor, ...stripeColors):
// the angle in degrees and the colors as numbers.
export function kitToTeamColorsArgs(kit) {
  return [kit.angle, colorToNumber(kit.text), ...kit.stripes.map(colorToNumber)];
}

// The kit a team wears in a room, from room.state.teamColors[teamId]; null when there is none.
// Transparent colors (-1, only possible through plugins) become black or white.
export function kitFromTeamColors(teamColors) {
  if (!teamColors || teamColors.inner == null) return null;
  const stripes = Array.from(teamColors.inner).slice(0, MAX_STRIPES).map((color) => normalizeColor(color) ?? "000000");
  if (stripes.length === 0) return null;
  return {
    angle: angleFromGame(teamColors.angle),
    text: normalizeColor(teamColors.text) ?? "FFFFFF",
    stripes,
  };
}

// The color each team wears in a room that sets none (renderer.js: defaultTeamColors).
const DEFAULT_STRIPE = { 1: "E56E56", 2: "5689E5" };
const isDark = (hex) => {
  const n = colorToNumber(hex);
  return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 0xff) + 0.0722 * (n & 0xff) < 50;
};

// How the scoreboard paints a team's square with its kit, from room.state.teamColors[teamId]; null
// for the game's default color, which is left to the theme.
export function scoreboardKit(teamColors, teamId) {
  const kit = kitFromTeamColors(teamColors);
  if (!kit) return null;
  const { stripes, angle } = kit;
  if (stripes.length === 1 && stripes[0] === DEFAULT_STRIPE[teamId]) return null;
  const at = (i) => `${+((100 * i) / stripes.length).toFixed(2)}%`;
  const bands = stripes.map((color, i) => `#${color} ${at(i)} ${at(i + 1)}`);
  return {
    color: `#${stripes[0]}`,
    // The game's stripes run left to right at angle 0, which is 90deg for CSS.
    image: `linear-gradient(${(90 + angle) % 360}deg, ${bands.join(", ")})`,
    dark: stripes.every(isDark),
  };
}

// A kits file: { format: "nhc-kits", version: 1, kits: [{ name, angle, text, stripes }] }.
export function exportKitsJson(kits) {
  return JSON.stringify({
    format: KITS_FILE_FORMAT,
    version: KITS_FILE_VERSION,
    kits: kits.map(({ name, angle, text, stripes }) => ({ name, angle, text, stripes })),
  }, null, 2);
}

// Reads a kits file, a plain array of kits or a single kit. Every kit gets a new id, so importing
// never replaces a saved one. Returns { ok: true, kits, skipped } (skipped: entries that were not
// valid kits) or { ok: false, error } with error "json" (not JSON), "format" or "empty".
export function importKitsJson(text, makeId = newKitId) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "json" };
  }
  let list;
  if (Array.isArray(data)) list = data;
  else if (data && typeof data === "object" && Array.isArray(data.kits)) list = data.kits;
  else if (data && typeof data === "object" && Array.isArray(data.stripes)) list = [data];
  else return { ok: false, error: "format" };
  const kits = [];
  for (const raw of list) {
    const kit = normalizeKit(raw);
    if (kit) kits.push({ ...kit, id: makeId() });
  }
  if (kits.length === 0) return { ok: false, error: "empty" };
  return { ok: true, kits, skipped: list.length - kits.length };
}
