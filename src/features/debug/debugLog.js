// The client's log, as the window uses it. In the desktop app it is main.js's debug session
// (debug/debugSession.js: a file per run in <user data>/Debug, crash reports, crash dumps); on
// Android and in a browser, a log kept in memory that "Save debug report" downloads as text.
//
// Imported first by main.jsx: on Android and in a browser it starts capturing the console and the
// uncaught errors here (main.js does it on the desktop, before the page loads).
import { useSyncExternalStore } from "react";
import { LEVELS, captureConsole, captureWindowErrors, createLogCore, describeError, formatEntry, formatTime, repeatLine } from "../../../debug/logCore.js";
import { version as appVersion } from "../../../package.json";

const MODE_KEY = "nhc-debug-mode";

function createMemorySession() {
  let debugMode = false;
  try {
    debugMode = localStorage.getItem(MODE_KEY) === "1";
  } catch {
    // no storage
  }
  const minLevel = () => (debugMode ? LEVELS.debug : LEVELS.info);
  const core = createLogCore({ minLevel });
  const info = {};
  const started = Date.now();
  const system = { app: appVersion, os: navigator.userAgent };
  const session = {
    started,
    paths: null,
    filesOk: false,
    system,
    previousCrash: null,
    get debugMode() {
      return debugMode;
    },
    debugModeForced: false,
    log: core.log,
    entries: core.entries,
    subscribe: core.subscribe,
    setDebugMode(on) {
      debugMode = !!on;
      try {
        localStorage.setItem(MODE_KEY, debugMode ? "1" : "0");
      } catch {
        // no storage
      }
      core.log("info", "debug", `Debug mode ${debugMode ? "on" : "off"}`);
      core.notify({ type: "mode", debugMode });
    },
    setInfo(key, value) {
      if (value == null) delete info[key];
      else info[key] = value;
    },
    getInfo: () => ({ ...info }),
    describeSystem: () => [`App: ${appVersion}`, `Browser: ${navigator.userAgent}`, ...Object.entries(info).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)}: ${typeof v === "string" ? v : JSON.stringify(v)}`)],
    saveCrash({ title, error } = {}) {
      core.log("error", "crash", title ?? "The interface crashed", error);
      return null;
    },
    listCrashes: () => [],
    deleteCrashes() {},
    exportReport: null,
    flush() {},
    markClean() {},
  };
  captureConsole(window.console, core.log, minLevel);
  captureWindowErrors(window, core.log);
  core.log("info", "app", `Run started (${appVersion}, ${navigator.userAgent})`);
  return session;
}

// main.js sets window.nhcDebug before the page's scripts run.
export const debugSession = (typeof window !== "undefined" && window.nhcDebug) || createMemorySession();

// log.info("room", "Joined ...", detail): detail goes below the line (a stack, a list).
export const log = {
  debug: (source, message, detail) => debugSession.log("debug", source, message, detail),
  info: (source, message, detail) => debugSession.log("info", source, message, detail),
  warn: (source, message, detail) => debugSession.log("warn", source, message, detail),
  error: (source, message, detail) => debugSession.log("error", source, message, detail),
};

export { describeError, formatTime };

export function setDebugInfo(key, value) {
  try {
    debugSession.setInfo(key, value);
  } catch {
    // never let the log break the app
  }
}

// Why node-haxball closed a room (an HBError; nothing when the player left), e.g.
// "RoomFull: The room is full."
export function describeRoomReason(reason) {
  if (reason == null) return "left by the player";
  const codes = window.API?.Errors?.ErrorCodes ?? {};
  const name = Object.keys(codes).find((key) => codes[key] === reason.code) ?? (reason.code != null ? `code ${reason.code}` : null);
  let text = "";
  try {
    text = String(reason.toString?.() ?? "");
  } catch {
    // some errors cannot describe themselves
  }
  if (!text || text === "[object Object]") text = reason.message ?? "";
  return [name, text].filter(Boolean).join(": ") || "unknown";
}

// The room the player is in, for crash reports: '"Futsal x4" (host)'.
export function setRoomInfo(room, role) {
  setDebugInfo("room", room ? `"${room.name ?? "?"}" (${role})` : null);
}

// Settings > Debug's test of the crash screen: DebugHost throws while rendering, as a real bug would.
const testCrashListeners = new Set();
export function requestTestCrash() {
  log.info("debug", "Testing the crash screen");
  testCrashListeners.forEach((listener) => listener());
}
export function subscribeTestCrash(listener) {
  testCrashListeners.add(listener);
  return () => testCrashListeners.delete(listener);
}

const subscribeMode = (callback) => debugSession.subscribe((event) => {
  if (event.type === "mode") callback();
});
const getMode = () => debugSession.debugMode;

export function useDebugMode() {
  return useSyncExternalStore(subscribeMode, getMode);
}

// The whole log of this run as text (Android and the browser save this as their report).
export function logAsText() {
  const lines = [
    `NHCmod log, ${formatTime(Date.now())}`,
    `Debug mode: ${debugSession.debugMode ? "on" : "off"}`,
    "",
    ...debugSession.describeSystem(),
    "",
  ];
  for (const entry of debugSession.entries()) {
    lines.push(formatEntry(entry));
    if (entry.repeats) lines.push(repeatLine(entry));
  }
  return lines.join("\n");
}
