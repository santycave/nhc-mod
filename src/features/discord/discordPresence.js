// The Discord Rich Presence of the app: the room Game is showing (published for the presence
// host, see DiscordPresenceHost.jsx) and the one connection to the Discord app.
import { isNW } from "../../platform/index.js";
import { createDiscordClient } from "./discordClient.js";

let currentRoom = null;
let currentRoomJson = "null";
const roomListeners = new Set();

// value: describeRoom(...) while a room is shown, null once it is left.
export function setRoomPresence(value) {
  const json = JSON.stringify(value ?? null);
  if (json === currentRoomJson) return;
  currentRoomJson = json;
  currentRoom = value ?? null;
  roomListeners.forEach((listener) => listener());
}

export const getRoomPresence = () => currentRoom;

export function subscribeRoomPresence(listener) {
  roomListeners.add(listener);
  return () => roomListeners.delete(listener);
}

// Only the desktop app (NW.js, which has Node's net) can reach the Discord app. null elsewhere.
let client;
export function getDiscordClient() {
  if (client !== undefined) return client;
  client = null;
  if (!isNW) return client;
  try {
    const req = window.require ?? window.nw?.require;
    client = createDiscordClient({
      net: req("net"),
      fs: req("fs"),
      uid: window.process?.getuid?.() ?? null,
      platform: window.process?.platform,
      env: window.process?.env ?? {},
      pid: window.process?.pid ?? null,
    });
  } catch (e) {
    console.error("Discord Rich Presence is not available", e);
  }
  return client;
}
