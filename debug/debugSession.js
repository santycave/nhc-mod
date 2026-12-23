// The desktop client's log and crash reports. main.js starts one session per run of the app,
// before any window opens, and hands it to the window as window.nhcDebug.
//
// Everything lives in <user data>/Debug (next to Chromium's own Crashpad folder):
// - logs/<start>.log: what was logged in a run. The newest KEEP_LOGS runs are kept.
// - session.json: the run in progress, with what the window last told about it (screen, room,
//   GPU...). Marked clean when the app closes normally: finding it unclean at the next start means
//   that run crashed, froze and was closed, or had its process ended.
// - crashes/<time>/: one folder per crash: report.txt (what happened, the system, the last log
//   lines), the run's log and the crash dumps (.dmp) Chromium wrote for it.
// - reports/: the .zip files made by Settings > Debug > "Save debug report".
// - settings.json: { debugMode }, read here because it matters before the window exists.
//
// Debug mode logs everything (console.log included); without it, from "info" up.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import AdmZip from "adm-zip";
import {
  LEVELS, captureConsole, captureWindowErrors, createLogCore, describeError, fileStamp, firstSighting, formatTime,
  shortenUrls,
} from "./logCore.js";
import { describeMinidump, summarizeMinidump } from "./minidump.js";

const KEEP_LOGS = 15;
const KEEP_CRASHES = 10;
const KEEP_REPORTS = 5;
const TAIL_LINES = 300; // of the log, in a crash report
const MAX_LOG_BYTES = 20 * 1024 * 1024; // per run; after it, only errors are written
const MAX_LINES_PER_SECOND = 200; // more are counted, not written (errors always are)
const FLUSH_MS = 500;
const URGENT_MS = 100; // an error reaches the file within this (a crash may follow it)
const SETTLE_MS = 5000; // a dump this recent may still be being written
const MAX_ZIPPED_LOG = 3 * 1024 * 1024; // per log in the debug report (its start and end)
const ZIPPED_DUMP_CRASHES = 2; // the newest crash reports keep their dumps in the debug report
const HEARTBEAT_MS = 15000;
const DUMP_SCAN_MS = 30000;
const MAX_DUMPS = 2; // the newest, copied into one crash report (a renderer's can take 30 MB)
const INFO_WRITE_MS = 2000;

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

// The player's home folder holds their user name: the files they may send (logs, crash reports,
// debug reports) say "~" instead. Also in JSON (doubled backslashes) and with forward slashes.
export function hideHome(text, home = safeHomedir(), caseInsensitive = process.platform === "win32") {
  if (typeof text !== "string" || !home || home.length < 3) return text;
  const forms = new Set([home, home.replace(/\\/g, "/"), home.replace(/\\/g, "\\\\")]);
  for (const form of forms) {
    // Only the whole folder name: C:\Users\Ana must not cut C:\Users\Anabel.
    const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`${escaped}(?=[\\\\/"'\\s]|$)`, caseInsensitive ? "gim" : "gm"), "~");
  }
  return text;
}

function safeHomedir() {
  try {
    return os.homedir();
  } catch {
    return "";
  }
}

// Written whole or not at all: a crash in the middle of writing leaves the old file.
function writeJson(file, value) {
  const text = JSON.stringify(value, null, 2);
  try {
    fs.writeFileSync(`${file}.tmp`, text);
    fs.renameSync(`${file}.tmp`, file);
  } catch {
    fs.writeFileSync(file, text);
  }
}

const listDir = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

// The newest `keep` entries of dir whose names match (names are timestamps, so they sort by time).
function prune(dir, keep, match) {
  const names = listDir(dir).map((e) => e.name).filter(match).sort();
  for (const name of names.slice(0, Math.max(0, names.length - keep))) {
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    } catch {
      // in use: next time
    }
  }
}

function uniqueName(dir, base, ext = "") {
  let name = base;
  for (let n = 2; fs.existsSync(path.join(dir, name + ext)); n++) name = `${base}-${n}`;
  return name;
}

// The last `lines` lines of a text file (reading at most its last 512 KB).
function tailFile(file, lines) {
  try {
    const size = fs.statSync(file).size;
    const length = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(length);
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, buf, 0, length, size - length);
    } finally {
      fs.closeSync(fd);
    }
    const all = buf.toString("utf8").split(/\r?\n/);
    if (all.at(-1) === "") all.pop();
    return all.slice(-lines);
  } catch {
    return [];
  }
}

// A file whole, or its start and end when it is longer than max bytes.
function readCapped(file, max) {
  const size = fs.statSync(file).size;
  if (size <= max) return fs.readFileSync(file);
  const head = Math.min(256 * 1024, Math.floor(max / 4));
  const tail = max - head;
  const fd = fs.openSync(file, "r");
  try {
    const start = Buffer.alloc(head);
    const end = Buffer.alloc(tail);
    fs.readSync(fd, start, 0, head, 0);
    fs.readSync(fd, end, 0, tail, size - tail);
    const cut = Buffer.from(`\n\n    (... ${formatBytes(size - head - tail)} cut here to keep the report small ...)\n\n`, "utf8");
    return Buffer.concat([start, cut, end]);
  } finally {
    fs.closeSync(fd);
  }
}

const formatBytes = (bytes) => (bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : `${Math.round(bytes / 1048576)} MB`);

function formatDuration(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return `${Math.max(0, Math.round(ms / 1000))} s`;
  if (minutes < 120) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function utcOffset(ms) {
  const offset = -new Date(ms).getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

// The machine and the app, read once per run.
export function readSystem({ appVersion, versions = process.versions, argv = [] } = {}) {
  const cpus = (() => {
    try {
      return os.cpus();
    } catch {
      return [];
    }
  })();
  let osName = `${os.type()} ${os.release()}`;
  try {
    if (os.version) osName = `${os.version()} ${os.release()}`;
  } catch {
    // older Node
  }
  return {
    app: appVersion ?? "?",
    nw: versions.nw ? `${versions.nw}${versions["nw-flavor"] ? ` (${versions["nw-flavor"]})` : ""}` : null,
    chromium: versions.chromium ?? null,
    node: versions.node ?? null,
    os: `${osName} (${os.arch()})`,
    cpu: cpus.length ? `${cpus[0].model.trim()} x${cpus.length}` : "?",
    ram: formatBytes(os.totalmem()),
    freeRam: formatBytes(os.freemem()),
    argv: argv.join(" "),
  };
}

// The "System" and "State" lines of a crash report: the system read at the start of the run,
// then what the window told (info): GPU, screen, where the player was, the settings that matter.
export function describeRun(system, info) {
  system ??= {};
  info ??= {};
  const lines = [];
  const add = (label, value) => {
    if (value != null && value !== "") lines.push(`${label}: ${value}`);
  };
  const runtime = [system.nw && `NW.js ${system.nw}`, system.chromium && `Chromium ${system.chromium}`, system.node && `Node ${system.node}`].filter(Boolean).join(", ");
  add("App", `${system.app ?? "?"}${runtime ? ` (${runtime})` : ""}`);
  add("OS", system.os);
  add("CPU", system.cpu);
  add("RAM", system.ram && `${system.ram}${system.freeRam ? ` (${system.freeRam} free when the run started)` : ""}`);
  add("GPU", info.gpu);
  add("Screen", info.screen);
  add("Arguments", system.argv);
  for (const [key, value] of Object.entries(info)) {
    if (key === "gpu" || key === "screen") continue;
    add(key[0].toUpperCase() + key.slice(1), typeof value === "string" ? value : JSON.stringify(value));
  }
  return lines;
}

// report.txt: meant to be read by a person (or pasted to an AI), so plain text in sections.
export function crashReportText({ title, time, run, error, componentStack, dumps = [], system, info, tail = [], debugMode }) {
  const out = ["NHCmod: crash report", "", `What happened: ${title}`, `When: ${formatTime(time)} (${utcOffset(time)})`];
  if (run) {
    out.push(`Run: started ${formatTime(run.started)}${run.lastSeen ? `, last sign of life ${formatTime(run.lastSeen)} (${formatDuration(run.lastSeen - run.started)} after the start)` : ""}`);
  }
  out.push(`Debug mode: ${debugMode ? "on" : "off"}`);
  if (error) out.push("", "Error", ...shortenUrls(error).split("\n").map((line) => `    ${line}`));
  if (componentStack) out.push("", "Where in the interface", ...shortenUrls(componentStack).trim().split("\n").map((line) => `    ${line.trim()}`));
  if (dumps.length) {
    out.push("", "Crash dumps (open them with WinDbg or Visual Studio for the full stack)");
    for (const dump of dumps) out.push(`    ${dump.name}: ${dump.description}`);
  }
  out.push("", "System and state", ...describeRun(system, info).map((line) => `    ${line}`));
  out.push("", `Last log lines (${tail.length}, the newest last)`, ...tail.map((line) => `    ${line}`));
  return `${out.join("\n")}\n`;
}

// options: userDataDir (where Chromium keeps its data: the Debug folder goes inside), appVersion,
// argv (--debug turns debug mode on for this run), now, intervals (false in tests: call tick()).
export function createDebugSession({ userDataDir, appVersion, argv = [], versions = process.versions, now = () => Date.now(), intervals = true, pid = process.pid } = {}) {
  const base = path.join(userDataDir, "Debug");
  const dirs = { base, logs: path.join(base, "logs"), crashes: path.join(base, "crashes"), reports: path.join(base, "reports") };
  const crashpadDirs = [path.join(userDataDir, "Crashpad"), path.join(userDataDir, "Crash Reports")];
  const markerFile = path.join(base, "session.json");
  const settingsFile = path.join(base, "settings.json");

  let filesOk = true;
  try {
    for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  } catch {
    filesOk = false;
  }

  const forced = argv.includes("--debug");
  let debugMode = forced || readJson(settingsFile)?.debugMode === true;
  const started = now();
  const id = filesOk ? uniqueName(dirs.logs, fileStamp(started), ".log") : fileStamp(started);
  const logFile = path.join(dirs.logs, `${id}.log`);
  const system = readSystem({ appVersion, versions, argv });
  const info = {};
  const handledDumps = new Set();

  let fd = null;
  if (filesOk) {
    try {
      fd = fs.openSync(logFile, "a");
    } catch {
      fd = null;
    }
  }

  let pending = [];
  let flushTimer = null;
  let written = 0;
  let full = false;
  let secondStart = 0;
  let secondCount = 0;
  let dropped = 0;
  let lastFlush = 0;
  let urgentTimer = false;
  let clean = false;

  function flush() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    urgentTimer = false;
    lastFlush = now();
    if (!pending.length || fd == null) return;
    const text = hideHome(`${pending.join("\n")}\n`);
    pending = [];
    try {
      fs.writeSync(fd, text);
    } catch {
      fd = null; // disk full, folder gone: the log goes on in memory
    }
  }

  // A line to the run's log file, in batches. Errors get twice the limits and reach the file
  // within URGENT_MS.
  function write(text, urgent = false) {
    if (fd == null) return;
    const time = now();
    if (time - secondStart >= 1000) {
      if (dropped) pending.push(`    (${dropped} lines not written: too many in one second)`);
      secondStart = time;
      secondCount = 0;
      dropped = 0;
    }
    if (++secondCount > MAX_LINES_PER_SECOND * (urgent ? 2 : 1)) {
      dropped++;
      return;
    }
    if (written >= MAX_LOG_BYTES) {
      if (!full) pending.push(`    (the log reached ${formatBytes(MAX_LOG_BYTES)}: from here only errors are written)`);
      full = true;
      if (!urgent || written >= MAX_LOG_BYTES * 2) return;
    }
    pending.push(text);
    written += text.length + 1;
    if (urgent && time - lastFlush >= URGENT_MS) flush();
    else if (urgent && !urgentTimer) {
      clearTimeout(flushTimer);
      urgentTimer = true;
      flushTimer = setTimeout(flush, URGENT_MS);
    } else if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
  }

  const minLevel = () => (debugMode ? LEVELS.debug : LEVELS.info);
  const core = createLogCore({ now, minLevel, write });
  const { log, notify, writeRepeats } = core;
  const seenErrors = new WeakSet();

  // The run in progress, for the next start to find (see the top of the file).
  function writeMarker() {
    if (!filesOk) return;
    try {
      writeJson(markerFile, { id, pid, started, lastSeen: now(), logFile, clean, debugMode, system, info, handledDumps: [...handledDumps] });
    } catch {
      // the next heartbeat tries again
    }
  }
  let infoTimer = null;
  const writeMarkerSoon = () => {
    if (!infoTimer) infoTimer = setTimeout(() => {
      infoTimer = null;
      writeMarker();
    }, INFO_WRITE_MS);
  };

  // The crash dumps Chromium wrote between `from` and `to` (ms), oldest first.
  function findDumps(from, to = Infinity) {
    const found = [];
    const visit = (dir, depth) => {
      for (const entry of listDir(dir)) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory() && depth < 2) visit(file, depth + 1);
        else if (entry.isFile() && entry.name.toLowerCase().endsWith(".dmp")) {
          try {
            const { mtimeMs, size } = fs.statSync(file);
            if (mtimeMs >= from - 2000 && mtimeMs <= to) found.push({ name: entry.name, file, time: mtimeMs, size });
          } catch {
            // being written
          }
        }
      }
    };
    crashpadDirs.forEach((dir) => visit(dir, 0));
    return found.sort((a, b) => a.time - b.time);
  }

  // simulated: Chromium saved the dump while running (DumpWithoutCrashing): nothing crashed.
  function readDump(dump) {
    try {
      const summary = summarizeMinidump(fs.readFileSync(dump.file));
      return { ...dump, description: describeMinidump(summary), simulated: !!summary?.simulated };
    } catch (e) {
      return { ...dump, description: `could not be read (${e.message})`, simulated: false };
    }
  }

  // A folder in crashes/ with report.txt, the run's log and the dumps; { id, dir, file, kind, title, time }.
  function saveCrash({ kind, title, time = now(), run = null, error = null, componentStack = null, dumps = [], runLog = null, tail, runSystem = system, runInfo = info, runDebugMode = debugMode }) {
    if (!filesOk) return null;
    const name = uniqueName(dirs.crashes, `${fileStamp(time)}${kind === "interface" ? "-interface" : ""}`);
    const dir = path.join(dirs.crashes, name);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const described = dumps.slice(-MAX_DUMPS).map((dump) => (dump.description ? dump : readDump(dump)));
      for (const dump of described) {
        try {
          fs.copyFileSync(dump.file, path.join(dir, dump.name));
        } catch {
          dump.description += " (could not be copied)";
        }
      }
      if (runLog) {
        try {
          fs.copyFileSync(runLog, path.join(dir, "log.txt"));
        } catch {
          // the log was rotated away
        }
      }
      const text = crashReportText({ title, time, run, error, componentStack, dumps: described, system: runSystem, info: runInfo, tail: tail ?? [], debugMode: runDebugMode });
      const file = path.join(dir, "report.txt");
      fs.writeFileSync(file, hideHome(text));
      const meta = { id: name, kind, title, time, error: error?.split("\n")[0] ?? null, dumps: described.map((d) => `${d.name}: ${d.description}`) };
      writeJson(path.join(dir, "meta.json"), JSON.parse(hideHome(JSON.stringify(meta))));
      prune(dirs.crashes, KEEP_CRASHES, () => true);
      return { ...meta, dir, file };
    } catch (e) {
      log("warn", "debug", `Could not save the crash report in ${dir}`, describeError(e));
      return null;
    }
  }

  // Dumps written while this run goes on: a process of the client other than the window's crashed
  // (the GPU process, usually) and the client went on.
  function scanDumps() {
    const fresh = findDumps(started).filter((d) => !handledDumps.has(d.name) && now() - d.time >= SETTLE_MS);
    if (!fresh.length) return null;
    fresh.forEach((d) => handledDumps.add(d.name));
    const described = fresh.map(readDump);
    for (const dump of described.filter((d) => d.simulated)) {
      log("warn", "crash", `Chromium saved a diagnostic report, nothing crashed: ${dump.description}`, dump.file);
    }
    const crashed = described.filter((d) => !d.simulated);
    writeMarker();
    if (!crashed.length) return null;
    for (const dump of crashed) log("error", "crash", `A process of the client crashed: ${dump.description}`, dump.file);
    const crash = saveCrash({ kind: "process", title: "A process of the client crashed and the client went on (often the GPU process: the screen may have flickered or gone black)", dumps: crashed, tail: core.tail(TAIL_LINES) });
    if (crash) notify({ type: "crash", crash });
    return crash;
  }

  // How the last run ended, at this run's start.
  function checkPreviousRun(previous) {
    if (!previous || previous.id === id) return null;
    const handled = new Set(previous.handledDumps ?? []);
    const dumps = findDumps(previous.started ?? 0, started).filter((d) => !handled.has(d.name)).map(readDump)
      .filter((d) => !d.simulated);
    const tail = previous.logFile ? tailFile(previous.logFile, TAIL_LINES) : [];
    const common = {
      run: previous, dumps, runLog: previous.logFile, tail, runSystem: previous.system, runInfo: previous.info ?? {},
      runDebugMode: previous.debugMode, time: dumps.at(-1)?.time ?? previous.lastSeen ?? previous.started,
    };
    if (!previous.clean) {
      const crashed = dumps.length ? `It crashed (${dumps.at(-1).description})` : "It crashed without a crash dump, froze and was closed, or its process was ended (Task Manager, a shutdown)";
      return saveCrash({ kind: "closed", title: `The client closed without finishing normally. ${crashed}.`, ...common });
    }
    if (dumps.length) return saveCrash({ kind: "process", title: "A process of the client crashed during the last run and the client went on (often the GPU process)", ...common });
    return null;
  }

  // ---- start ----
  const header = `=== NHCmod ${appVersion ?? "?"}: run started ${formatTime(started)} (${utcOffset(started)}), pid ${pid} ===`;
  write(header, true);
  log("info", "app", `App ${system.app}, NW.js ${system.nw ?? "-"}, Chromium ${system.chromium ?? "-"}, Node ${system.node ?? "-"}`);
  log("info", "app", `${system.os}, ${system.cpu}, ${system.ram} RAM (${system.freeRam} free)`);
  if (system.argv) log("info", "app", `Arguments: ${system.argv}`);
  log("info", "debug", `Debug mode ${debugMode ? "on" : "off"}${forced ? " (started with --debug)" : ""}. Log: ${logFile}`);

  const previous = filesOk ? readJson(markerFile) : null;
  writeMarker();
  let previousCrash = null;
  try {
    previousCrash = checkPreviousRun(previous);
  } catch (e) {
    log("warn", "debug", "Could not check how the last run ended", describeError(e));
  }
  if (previousCrash) log("warn", "crash", `The last run did not end normally. Report: ${previousCrash.file}`, previousCrash.dumps.join("\n") || null);
  // Dumps of older runs are not this run's.
  findDumps(0, started).forEach((d) => handledDumps.add(d.name));
  writeMarker();
  if (filesOk) prune(dirs.logs, KEEP_LOGS, (name) => name.endsWith(".log"));

  const timers = [];
  function tick() {
    writeRepeats();
    flush();
    writeMarker();
  }
  if (intervals) {
    timers.push(setInterval(tick, HEARTBEAT_MS));
    timers.push(setInterval(() => {
      try {
        scanDumps();
      } catch {
        // next time
      }
    }, DUMP_SCAN_MS));
  }

  const session = {
    id,
    started,
    paths: { ...dirs, logFile, crashpad: crashpadDirs[0] },
    filesOk,
    system,
    previousCrash,
    get debugMode() {
      return debugMode;
    },
    debugModeForced: forced,

    log,
    debug: (source, message, detail) => log("debug", source, message, detail),
    info: (source, message, detail) => log("info", source, message, detail),
    warn: (source, message, detail) => log("warn", source, message, detail),
    error: (source, message, detail) => log("error", source, message, detail),
    entries: core.entries,
    subscribe: core.subscribe,

    setDebugMode(on) {
      debugMode = !!on;
      try {
        writeJson(settingsFile, { debugMode });
      } catch (e) {
        log("warn", "debug", "Could not save the debug mode", describeError(e));
      }
      log("info", "debug", `Debug mode ${debugMode ? "on" : "off"}`);
      writeMarker();
      notify({ type: "mode", debugMode });
    },

    // What crash reports show about the state of the client (gpu, screen, page, room, settings...).
    setInfo(key, value) {
      if (value == null) delete info[key];
      else info[key] = value;
      writeMarkerSoon();
    },
    getInfo: () => ({ ...info }),
    describeSystem: () => describeRun(system, info),

    // A console goes to the log (once, however many times it is given).
    captureConsole: (con, source = "console") => captureConsole(con, log, minLevel, source),
    // A window's console and uncaught errors go to the log.
    attachWindow(w) {
      captureConsole(w.console, log, minLevel);
      captureWindowErrors(w, log, seenErrors);
    },
    // Errors of Node's side (callbacks of fs, sockets...) that no window reported.
    attachProcess(proc) {
      proc.on("uncaughtException", (error) => {
        if (!firstSighting(seenErrors, error)) return;
        const [first, ...rest] = describeError(error).split("\n");
        log("error", "node", `Uncaught ${first}`, rest.join("\n") || null);
      });
      proc.on("unhandledRejection", (reason) => {
        if (!firstSighting(seenErrors, reason)) return;
        const [first, ...rest] = describeError(reason).split("\n");
        log("error", "node", `Unhandled promise rejection: ${first}`, rest.join("\n") || null);
      });
    },

    // An error the interface could not recover from (the crash screen shows it).
    saveCrash({ title, error, componentStack } = {}) {
      log("error", "crash", title ?? "The interface crashed", error);
      flush();
      const crash = saveCrash({ kind: "interface", title: title ?? "The interface crashed", error: error ? String(error) : null, componentStack, tail: core.tail(TAIL_LINES), runLog: logFile });
      if (crash) notify({ type: "crash", crash });
      return crash;
    },
    listCrashes() {
      return listDir(dirs.crashes)
        .filter((e) => e.isDirectory())
        .map((e) => {
          const meta = readJson(path.join(dirs.crashes, e.name, "meta.json"));
          return meta && { ...meta, dir: path.join(dirs.crashes, e.name), file: path.join(dirs.crashes, e.name, "report.txt") };
        })
        .filter(Boolean)
        .sort((a, b) => b.time - a.time);
    },
    deleteCrashes() {
      for (const e of listDir(dirs.crashes)) {
        try {
          fs.rmSync(path.join(dirs.crashes, e.name), { recursive: true, force: true });
        } catch {
          // open somewhere
        }
      }
      log("info", "debug", "Crash reports deleted");
    },
    scanDumps,

    // A .zip with what the developer needs: the system, the last logs and the crash reports
    // (kept small enough to send: long logs cut in the middle, dumps of the newest crashes only).
    // extraText: what the window adds (its settings, the page...). Returns the zip's path.
    exportReport(extraText = "") {
      writeRepeats();
      flush();
      writeMarker();
      const zip = new AdmZip();
      const systemText = [
        `NHCmod debug report, ${formatTime(now())} (${utcOffset(now())})`,
        `Debug mode: ${debugMode ? "on" : "off"}`,
        `Crash dumps are included for the newest ${ZIPPED_DUMP_CRASHES} crash reports; the others are in ${dirs.crashes}`,
        "",
        ...describeRun(system, info),
        extraText ? `\n${extraText}` : "",
      ].join("\n");
      zip.addFile("system.txt", Buffer.from(hideHome(systemText), "utf8"));
      const add = (zipPath, file) => {
        try {
          zip.addFile(zipPath, readCapped(file, MAX_ZIPPED_LOG));
        } catch {
          // rotated away meanwhile
        }
      };
      const logs = listDir(dirs.logs).map((e) => e.name).filter((n) => n.endsWith(".log")).sort().slice(-5);
      for (const name of logs) add(`logs/${name}`, path.join(dirs.logs, name));
      const crashes = listDir(dirs.crashes).filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
      crashes.forEach((name, newest) => {
        const dir = path.join(dirs.crashes, name);
        for (const entry of listDir(dir).filter((e) => e.isFile())) {
          const file = path.join(dir, entry.name);
          if (!entry.name.toLowerCase().endsWith(".dmp")) add(`crashes/${name}/${entry.name}`, file);
          else if (newest < ZIPPED_DUMP_CRASHES) zip.addLocalFile(file, `crashes/${name}`);
        }
      });
      const file = path.join(dirs.reports, `debug-report-${fileStamp(now())}.zip`);
      zip.writeZip(file);
      prune(dirs.reports, KEEP_REPORTS, (name) => name.endsWith(".zip"));
      log("info", "debug", `Debug report saved: ${file}`);
      return file;
    },

    flush() {
      writeRepeats();
      flush();
    },
    tick,
    // The app is closing normally: the next start will not report a crash.
    markClean(reason = "the app was closed") {
      if (clean) return;
      log("info", "app", `Run ended normally (${reason})`);
      writeRepeats();
      clean = true;
      flush();
      writeMarker();
    },
    // Tests: stops the timers and closes the log.
    dispose() {
      timers.forEach((timer) => clearInterval(timer));
      if (infoTimer) clearTimeout(infoTimer);
      flush();
      if (fd != null) {
        try {
          fs.closeSync(fd);
        } catch {
          // already closed
        }
        fd = null;
      }
    },
  };
  return session;
}
