// What Discord shows on the player's profile (the "activity" of Rich Presence), built from where
// the player is in the client and their settings (playerData.discord).
import playerDefaultValues from "../../hooks/PlayerDataDefaultValues.js";
import { roomPlayerLimit } from "../game/playerChat.js";
import { t } from "../../i18n/index.js";

export const DISCORD_DEFAULTS = playerDefaultValues.discord;

// The image Discord shows next to the activity: NHCmod's logo (an Art Asset of NHCmod's Discord
// application), unless the player gives a link to an image of their own.
export const DEFAULT_LARGE_IMAGE = "logo";
const LARGE_IMAGE_TEXT = "NHCmod";
// Discord refuses the whole activity when an image link is longer than this.
export const MAX_IMAGE_URL = 256;

const SWITCH_SETTINGS = ["enabled", "showRoomName", "showPlayers", "showElapsed", "showScore", "showJoinButton"];

// A link Discord can show as the large image: https, no spaces, at most MAX_IMAGE_URL characters.
export function isValidImageUrl(value) {
  if (typeof value !== "string" || value.length > MAX_IMAGE_URL || !/^https:\/\/\S+$/i.test(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

// Always a complete settings object, whatever was saved before. Older versions also saved an
// application ID, images of that application with their texts, and the texts shown in a room
// (clientId, smallImage, smallText, largeText, details, state): those are ignored, and so is an old
// largeImage that is not a link (an asset key of the player's own application).
export function normalizeDiscordSettings(value) {
  const v = value && typeof value === "object" ? value : {};
  const settings = {};
  for (const key of SWITCH_SETTINGS) settings[key] = typeof v[key] === "boolean" ? v[key] : DISCORD_DEFAULTS[key];
  const largeImage = typeof v.largeImage === "string" ? v.largeImage.trim() : "";
  settings.largeImage = isValidImageUrl(largeImage) ? largeImage : "";
  return settings;
}

export const roomLink = (roomId) => `https://www.haxball.com/play?c=${encodeURIComponent(roomId)}`;

// The room id in a HaxBall room link (".../play?c=<id>[&p=1]"), or null.
export function roomIdFromLink(link) {
  const match = typeof link === "string" ? link.match(/[?&]c=([^&#\s]+)/) : null;
  return match ? decodeURIComponent(match[1]) : null;
}

// Where the player is: "room" (in a room or sandbox), "joining", "creating", "replay" or "menu".
export function presenceScreen(pathname, inRoom) {
  if (inRoom) return "room";
  const path = String(pathname ?? "");
  if (path.startsWith("/JoinRoom")) return "joining";
  if (path.startsWith("/CreateRoom")) return "creating";
  if (path.startsWith("/Replay")) return "replay";
  return "menu";
}

// What the presence tells about a room (Game publishes it while it shows one).
// roomInfo: what the room list knew about it ({ id, name, maxPlayers, password }), if anything.
export function describeRoom(room, roomInfo, joinedAt) {
  const gameState = room?.gameState;
  const password = room?.isHost
    ? room.password != null && room.password !== ""
    : (typeof roomInfo?.password === "boolean" ? roomInfo.password : null);
  return {
    name: room?.name || roomInfo?.name || "",
    players: room?.players?.length ?? 0,
    max: roomPlayerLimit(room, roomInfo),
    isHost: !!room?.isHost,
    team: room?.currentPlayer?.team?.id ?? null,
    score: gameState ? { red: gameState.redScore ?? 0, blue: gameState.blueScore ?? 0 } : null,
    id: roomInfo?.id ?? roomIdFromLink(room?.link) ?? null,
    password, // null when unknown (joined by link)
    joinedAt,
  };
}

const MAX_TEXT = 128;
// Discord refuses texts shorter than 2 characters or longer than 128: those are left out or cut.
function fitText(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (text.length < 2) return undefined;
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

const roomStatus = (room) => (room.isHost ? t("Hosting") : room.team ? t("Playing") : t("Spectating"));

const SCREEN_DETAILS = {
  menu: () => t("In the menus"),
  joining: () => t("Joining a room"),
  creating: () => t("Creating a room"),
  replay: () => t("Watching a replay"),
};

// presence: { screen, since (ms, when the player got there), room (describeRoom) }.
// settings: playerData.discord. Returns the activity for SET_ACTIVITY.
export function buildActivity(presence, rawSettings) {
  const settings = normalizeDiscordSettings(rawSettings);
  const activity = { instance: false };
  const room = presence?.screen === "room" ? presence.room : null;
  let start = presence?.since;

  if (room) {
    start = room.joinedAt ?? start;
    const stateParts = [roomStatus(room)];
    if (settings.showScore && room.score) stateParts.push(t("Red {red} - {blue} Blue", room.score));
    if (settings.showPlayers && !room.max) stateParts.push(t("{count} players", { count: room.players }));
    activity.details = fitText(settings.showRoomName && room.name ? room.name : t("In a room"));
    activity.state = fitText(stateParts.join(" · "));
    if (settings.showPlayers && room.max) {
      const players = Math.max(1, room.players);
      activity.party = {
        id: `haxball-${room.id ?? room.name ?? "room"}`.slice(0, 128),
        size: [players, Math.max(players, room.max)],
      };
    }
    if (settings.showJoinButton && room.id && room.password === false) {
      activity.buttons = [{ label: t("Join Room").slice(0, 32), url: roomLink(room.id) }];
    }
  } else {
    activity.details = fitText((SCREEN_DETAILS[presence?.screen] ?? SCREEN_DETAILS.menu)());
  }

  if (settings.showElapsed && Number.isFinite(start)) activity.timestamps = { start: Math.round(start) };

  // Always an image: Discord does not reliably show the application's icon by itself.
  activity.assets = { large_image: settings.largeImage || DEFAULT_LARGE_IMAGE, large_text: LARGE_IMAGE_TEXT };

  for (const key of Object.keys(activity)) if (activity[key] === undefined) delete activity[key];
  return activity;
}
