// Rooms created from a HaxBall Headless API script (the "Script" mode of Create room).
//
// The script runs inside the client: HBInit(config) gives it a room object with the Headless API's
// methods and callbacks. The client then creates the room as usual with that config (so the host
// still sees and plays in it) and adds a node-haxball plugin to it that hands the room's events to
// the script's callbacks: plugins get every event without replacing the room's onAfterXxx
// handlers, which the client's room session uses. The mapping follows node-haxball's
// headlessWrapper.js.
import { t } from "../../../i18n/index.js";

export const SCRIPT_PLUGIN_NAME = "headlessScript";
export const SCRIPT_FILE_NAME = "room-script.js";
// Lines new Function() puts before the script ("function anonymous(...\n) {\n").
const FUNCTION_HEADER_LINES = 2;
// How long a message the script sent is waited for, to tell it from the host's own chat.
const OWN_CHAT_MS = 2000;
// Errors of one callback written to the console (a broken onGameTick would fill it 60 times a second).
const CONSOLE_ERRORS_PER_CALLBACK = 5;

// A problem with the script itself (it does not compile, throws while starting, or never calls
// HBInit): the room is not created. line: where it happened in the script, when known.
export class HeadlessScriptError extends Error {
  constructor(message, line = null) {
    super(message);
    this.name = "HeadlessScriptError";
    this.line = line;
  }
}

const text = (value) => (typeof value === "string" && value.trim() ? value : null);

// What the client uses of HBInit's config; null fields were not given (the client's defaults apply).
// geo uses the Headless API's { code, lat, lon } and comes out as node-haxball's { lat, lon, flag }.
export function normalizeHeadlessConfig(config) {
  const c = config && typeof config === "object" ? config : {};
  const lat = Number(c.geo?.lat), lon = Number(c.geo?.lon);
  const geo = c.geo && typeof c.geo === "object" && Number.isFinite(lat) && Number.isFinite(lon)
    && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? { lat, lon, flag: typeof c.geo.code === "string" ? c.geo.code.toLowerCase() : null }
    : null;
  const maxPlayers = Math.round(Number(c.maxPlayers));
  return {
    roomName: text(c.roomName),
    playerName: text(c.playerName),
    password: text(c.password),
    maxPlayers: c.maxPlayers != null && Number.isFinite(maxPlayers) ? Math.max(1, Math.min(30, maxPlayers)) : null,
    public: c.public == null ? null : !!c.public,
    geo,
    token: text(c.token)?.trim() ?? null,
    noPlayer: !!c.noPlayer,
  };
}

// Line of the script where `error` was thrown, from its stack (the script is "room-script.js").
export function scriptErrorLine(error) {
  const match = /room-script\.js:(\d+):\d+/.exec(String(error?.stack ?? ""));
  if (!match) return null;
  const line = Number(match[1]) - FUNCTION_HEADER_LINES;
  return line > 0 ? line : null;
}

/**
 * Runs `code` (a Headless API script) and prepares its room.
 * Throws a HeadlessScriptError when the script can't start.
 * options:
 * - onError(callbackName, error): a callback of the script threw while the room runs (default:
 *   the console, and the first one of each callback once as a chat notice through onNotice).
 * - onNotice(text): a message for the host (the client shows it in the room's chat).
 * - timers: object with setTimeout/clearTimeout/setInterval/clearInterval (tests).
 * Returns { config, room, plugin, open(room), dispose() }:
 * - config: normalizeHeadlessConfig of what the script gave HBInit.
 * - room: the Headless API room object the script got.
 * - plugin: the node-haxball plugin to add to the created room.
 * - open(room): the room was created (calls made before it are run now).
 * - dispose(): the room is gone, or was never created: the script's timers stop.
 */
export function createHeadlessScript(code, API, options = {}) {
  const { Utils, OperationType, CollisionFlags } = API;
  const host = options.timers ?? globalThis;
  const now = () => Date.now();
  let room = null; // the node-haxball room, once known
  let ready = false; // the room was created: calls are no longer queued
  let disposed = false;
  let config = null;
  let queue = []; // calls the script made before the room was created
  const timeouts = new Set();
  const intervals = new Set();
  let ownChats = []; // { text, at }: messages the script sent (see onOperationReceived)

  // ---- Errors of the running script ----
  const errorCounts = new Map();
  const reportError = options.onError ?? ((name, error) => {
    const count = (errorCounts.get(name) ?? 0) + 1;
    errorCounts.set(name, count);
    if (count <= CONSOLE_ERRORS_PER_CALLBACK) console.error(`Room script error in ${name}:`, error);
    if (count === 1) options.onNotice?.(t("Room script error in {where}: {error}", { where: name, error: String(error?.message ?? error) }));
  });
  const run = (name, fn, args = [], self = headlessRoom) => {
    if (disposed || typeof fn !== "function") return undefined;
    try {
      return fn.apply(self, args);
    } catch (error) {
      reportError(name, error);
      return undefined;
    }
  };
  const call = (name, ...args) => run(name, headlessRoom[name], args);

  // ---- The Headless API's objects, built from node-haxball's (copies: changing them does nothing) ----
  const convertPlayer = (player) => {
    if (player == null) return null;
    const disc = player.disc;
    return {
      name: player.name,
      team: player.team?.id,
      id: player.id,
      admin: player.isAdmin,
      position: disc ? { x: disc.pos.x, y: disc.pos.y } : null,
      auth: player.auth,
      conn: player.conn,
    };
  };
  const playerById = (id) => convertPlayer(room?.getPlayer(id));
  const scores = () => {
    const gameState = room?.gameState;
    return gameState ? {
      red: gameState.redScore,
      blue: gameState.blueScore,
      time: gameState.timeElapsed,
      scoreLimit: gameState.scoreLimit,
      timeLimit: gameState.timeLimit,
    } : null;
  };
  const discProperties = (disc) => (disc == null ? null : {
    x: disc.pos.x,
    y: disc.pos.y,
    xspeed: disc.speed.x,
    yspeed: disc.speed.y,
    xgravity: disc.gravity.x,
    ygravity: disc.gravity.y,
    radius: disc.radius,
    bCoeff: disc.bCoeff,
    invMass: disc.invMass,
    damping: disc.damping,
    color: disc.color,
    cMask: disc.cMask,
    cGroup: disc.cGroup,
  });

  // A method that changes the room. node-haxball wants these after the current game tick (as
  // headlessWrapper.js does); before the room exists they wait for it.
  const action = (name, fn, ticks = 1) => (...args) => {
    if (disposed) return;
    const later = () => Utils.runAfterGameTick(() => {
      if (room && !disposed) run(name, () => fn(room, ...args));
    }, ticks);
    if (ready) later();
    else queue.push(later);
  };
  // One that works right away (or waits for the room, too).
  const direct = (name, fn) => (...args) => {
    if (disposed) return undefined;
    if (ready && room) return fn(room, ...args);
    queue.push(() => room && run(name, () => fn(room, ...args)));
    return undefined;
  };

  const headlessRoom = {
    CollisionFlags,
    sendChat: action("sendChat", (r, message, targetId) => {
      ownChats.push({ text: String(message), at: now() });
      r.sendChat(message, targetId);
    }),
    setPlayerAdmin: action("setPlayerAdmin", (r, playerId, admin) => r.setPlayerAdmin(playerId, admin)),
    setPlayerTeam: action("setPlayerTeam", (r, playerId, team) => r.setPlayerTeam(playerId, team)),
    kickPlayer: action("kickPlayer", (r, playerId, reason, ban) => r.kickPlayer(playerId, reason, ban)),
    clearBan: direct("clearBan", (r, playerId) => r.clearBan(playerId)),
    clearBans: direct("clearBans", (r) => r.clearBans()),
    setScoreLimit: action("setScoreLimit", (r, limit) => r.setScoreLimit(limit)),
    setTimeLimit: action("setTimeLimit", (r, limit) => r.setTimeLimit(limit)),
    setCustomStadium: action("setCustomStadium", (r, contents) => {
      const stadium = Utils.parseStadium(contents);
      if (!stadium) throw new Error("not a valid stadium");
      r.setCurrentStadium(stadium);
    }),
    setDefaultStadium: action("setDefaultStadium", (r, stadiumName) => {
      const stadium = Utils.getDefaultStadiums().find((s) => s.name == stadiumName);
      if (!stadium) throw new Error(`there is no default stadium called "${stadiumName}"`);
      r.setCurrentStadium(stadium);
    }),
    setTeamsLock: action("setTeamsLock", (r, locked) => {
      const current = r.teamsLocked ?? r.state?.teamsLocked;
      if (!!current !== !!locked) r.lockTeams();
    }),
    setTeamColors: action("setTeamColors", (r, team, angle, textColor, colors) => r.setTeamColors(team, angle, textColor, ...(colors ?? []))),
    startGame: action("startGame", (r) => r.startGame()),
    stopGame: action("stopGame", (r) => r.stopGame()),
    pauseGame: action("pauseGame", (r, pauseState) => {
      if (r.isGamePaused() !== !!pauseState) r.pauseGame();
    }),
    getPlayer: (playerId) => playerById(playerId),
    getPlayerList: () => (room?.players ?? []).map(convertPlayer),
    getScores: () => scores(),
    getBallPosition: () => {
      const ball = room?.getBall?.();
      return ball ? { x: ball.pos.x, y: ball.pos.y } : null;
    },
    startRecording: direct("startRecording", (r) => r.startRecording()),
    stopRecording: () => (ready && room && !disposed ? room.stopRecording() : null),
    setPassword: direct("setPassword", (r, password) => r.setProperties({ password: password ?? null })),
    setRequireRecaptcha: direct("setRequireRecaptcha", (r, required) => {
      r.requireRecaptcha = !!required;
    }),
    reorderPlayers: action("reorderPlayers", (r, playerIdList, moveToTop) => r.reorderPlayers(playerIdList, moveToTop)),
    // The Headless API's color null / undefined is the default (white): node-haxball's -1.
    sendAnnouncement: action("sendAnnouncement", (r, message, targetId, color, style, sound) =>
      r.sendAnnouncement(message, targetId ?? null, color ?? -1, style ?? "normal", sound ?? 1), 3),
    setKickRateLimit: action("setKickRateLimit", (r, min = 2, rate = 0, burst = 0) => r.setKickRateLimit(min, rate, burst)),
    setPlayerAvatar: action("setPlayerAvatar", (r, playerId, avatar) => r.setPlayerAvatar(playerId, avatar, true)),
    setDiscProperties: action("setDiscProperties", (r, discIndex, properties) => r.setDiscProperties(discIndex, properties)),
    getDiscProperties: (discIndex) => discProperties(room?.getDisc?.(discIndex)),
    setPlayerDiscProperties: action("setPlayerDiscProperties", (r, playerId, properties) => r.setPlayerDiscProperties(playerId, properties)),
    getPlayerDiscProperties: (playerId) => discProperties(room?.getPlayer(playerId)?.disc),
    getDiscCount: () => room?.gameState?.physicsState?.discs?.length || 0,
  };

  // ---- Timers: the script's own, stopped with the room ----
  const timers = {
    setTimeout: (fn, ms, ...args) => {
      const id = host.setTimeout(() => {
        timeouts.delete(id);
        run("setTimeout", fn, args, undefined);
      }, ms);
      timeouts.add(id);
      return id;
    },
    clearTimeout: (id) => {
      timeouts.delete(id);
      host.clearTimeout(id);
    },
    setInterval: (fn, ms, ...args) => {
      const id = host.setInterval(() => run("setInterval", fn, args, undefined), ms);
      intervals.add(id);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
      host.clearInterval(id);
    },
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    timeouts.forEach((id) => host.clearTimeout(id));
    intervals.forEach((id) => host.clearInterval(id));
    timeouts.clear();
    intervals.clear();
    queue = [];
    ownChats = [];
    room = null;
  };

  const open = (createdRoom) => {
    if (disposed || ready) return;
    room = createdRoom ?? room;
    if (!room) return;
    ready = true;
    const waiting = queue;
    queue = [];
    waiting.forEach((later) => later());
  };

  // Whether the host's chat message `message` is one the script sent (and forgets it).
  const takeOwnChat = (message) => {
    const time = now();
    ownChats = ownChats.filter((entry) => time - entry.at < OWN_CHAT_MS);
    const i = ownChats.findIndex((entry) => entry.text === message);
    if (i < 0) return false;
    ownChats.splice(i, 1);
    return true;
  };

  // ---- The plugin that delivers the room's events ----
  const plugin = Object.create(API.Plugin.prototype);
  API.Plugin.call(plugin, SCRIPT_PLUGIN_NAME, true, {
    version: "1.0",
    author: "NHCmod",
    description: "Runs the room's Headless API script.",
    allowFlags: API.AllowFlags?.CreateRoom,
  });
  Object.assign(plugin, {
    initialize() {
      if (!room && this.room) room = this.room;
    },
    finalize() {
      dispose();
    },
    onRoomLink: (link) => call("onRoomLink", link),
    onPlayerJoin: (player) => call("onPlayerJoin", convertPlayer(player)),
    // The Headless API tells a kick twice: the player left, then they were kicked.
    onPlayerLeave: (player, reason, isBanned, byId) => {
      const left = convertPlayer(player);
      call("onPlayerLeave", left);
      if (reason != null) call("onPlayerKicked", left, reason, isBanned, playerById(byId));
    },
    onGameEnd: () => call("onTeamVictory", scores()),
    // onPlayerChat returning false hides the message. The host's own chat counts too (so the host
    // can use the script's commands), but not what the script itself sent.
    onOperationReceived: (type, msg) => {
      if (type !== OperationType.SendChat || disposed) return true;
      if (msg.byId === 0 && takeOwnChat(msg.text)) return true;
      return call("onPlayerChat", playerById(msg.byId), msg.text) !== false;
    },
    onPlayerBallKick: (playerId) => call("onPlayerBallKick", playerById(playerId)),
    onTeamGoal: (teamId) => call("onTeamGoal", teamId),
    onGameStart: (byId) => call("onGameStart", playerById(byId)),
    onGameStop: (byId) => call("onGameStop", playerById(byId)),
    onPlayerAdminChange: (id, isAdmin, byId) => call("onPlayerAdminChange", playerById(id), playerById(byId)),
    onPlayerTeamChange: (id, teamId, byId) => call("onPlayerTeamChange", playerById(id), playerById(byId)),
    onGameTick: () => call("onGameTick"),
    onGamePauseChange: (isPaused, byId) => call(isPaused ? "onGamePause" : "onGameUnpause", playerById(byId)),
    onPositionsReset: () => call("onPositionsReset"),
    onPlayerInputChange: (id) => call("onPlayerActivity", playerById(id)),
    onStadiumChange: (stadium, byId) => call("onStadiumChange", stadium?.name, playerById(byId)),
    onKickRateLimitChange: (min, rate, burst, byId) => call("onKickRateLimitSet", min, rate, burst, playerById(byId)),
    onTeamsLockChange: (value, byId) => call("onTeamsLockChange", value, playerById(byId)),
  });

  // ---- Start the script ----
  let calls = 0;
  const HBInit = (scriptConfig) => {
    if (calls++ > 0) throw new Error("HBInit can only be called once");
    config = normalizeHeadlessConfig(scriptConfig);
    return headlessRoom;
  };
  let start;
  try {
    start = new Function("HBInit", "setTimeout", "clearTimeout", "setInterval", "clearInterval", `${code ?? ""}\n//# sourceURL=${SCRIPT_FILE_NAME}`);
  } catch (error) {
    throw new HeadlessScriptError(t("The script has a syntax error: {error}", { error: error?.message ?? String(error) }));
  }
  try {
    start(HBInit, timers.setTimeout, timers.clearTimeout, timers.setInterval, timers.clearInterval);
  } catch (error) {
    dispose();
    throw new HeadlessScriptError(t("The script failed while starting: {error}", { error: error?.message ?? String(error) }), scriptErrorLine(error));
  }
  if (!config) {
    dispose();
    throw new HeadlessScriptError(t("The script must call HBInit({ ... }) to create its room."));
  }

  return {
    config,
    room: headlessRoom,
    plugin,
    open,
    dispose,
    get disposed() {
      return disposed;
    },
  };
}

// The script a new one starts from: a small Headless API example.
export const SCRIPT_TEMPLATE = `// HaxBall Headless API: https://github.com/haxball/haxball-issues/wiki/Headless-Host
// HBInit's settings replace the ones of the form. The client always keeps your own player.
var room = HBInit({
  roomName: "My room",
  maxPlayers: 12,
  public: true,
  // password: "secret",
  // token: "thr1.AAAAA...", // without a token, the captcha opens
  // geo: { code: "ar", lat: -34.6, lon: -58.4 },
});

room.setDefaultStadium("Big");
room.setScoreLimit(3);
room.setTimeLimit(3);

room.onPlayerJoin = function (player) {
  room.sendAnnouncement("Welcome, " + player.name + "! Type !help", player.id, 0x8ED2AB, "bold");
};

room.onPlayerChat = function (player, message) {
  if (message === "!help") {
    room.sendAnnouncement("Commands: !help", player.id);
    return false; // the others don't see it
  }
};

room.onTeamVictory = function (scores) {
  room.sendAnnouncement("Final score: " + scores.red + " - " + scores.blue);
};
`;
