/* eslint-disable no-undef */
const path = require("path");
const WebSocket = require("ws");
const initAPI = require("node-haxball");
const Updater = require("./updater/updater.js").default || require("./updater/updater.js");
const { createDebugSession } = require("./debug/debugSession.js");
const { LEGACY_EXPORT_FLAG, exportLegacyData, migrateLegacyData } = require("./updater/legacyData.js");

// The hidden instance that reads the data of Node Haxball Client (the app's old name) for NHCmod's
// first start, on the old data folder (updater/legacyData.js): it only does that, and quits.
const legacyExportArg = nw.App.argv.find((a) => a.startsWith(LEGACY_EXPORT_FLAG));
if (legacyExportArg) {
  exportLegacyData({ nw, file: legacyExportArg.slice(LEGACY_EXPORT_FLAG.length) }).finally(() => nw.App.quit());
}

// The log and crash reports (debug/debugSession.js), started before anything else so they also
// see the update check. In <user data>/Debug; the window gets it as window.nhcDebug.
let debugSession = null;
try {
  if (!legacyExportArg) {
    debugSession = createDebugSession({
      userDataDir: path.dirname(nw.App.dataPath),
      appVersion: nw.App.manifest.version,
      argv: nw.App.argv,
    });
    debugSession.attachProcess(process);
    debugSession.attachWindow(window);
  }
} catch (e) {
  console.error("Could not start the debug log:", e);
}

// nw.App.quit() closes no window, so the run is marked as ended normally first.
function quitApp(reason) {
  debugSession?.markClean(reason);
  nw.App.quit();
}

// Dev mode loads the app from the Vite server, which gets Node ("node-remote" in package.json): only
// from the NW.js of node_modules (npm run dev), never in a built app, whatever its arguments.
const isDev = nw.App.argv.includes("development") && /[\\/]node_modules[\\/]nw[\\/]/.test(process.execPath);
const openPath = isDev ? "http://localhost:5173" : "dist/index.html";

// Only the app's own pages may load in its windows (remote pages get no Node now, but the player
// would take them for the client). Links that would open a window go to the system's browser, and
// links never take a window to another site; NW.js does not report navigations made by scripts,
// src/main.jsx stops those.
const isAppUrl = (url) => url.startsWith(`${location.protocol}//${location.host}/`) || (isDev && url.startsWith("http://localhost:5173/"));
function guardWindow(win) {
  win.on("new-win-policy", (frame, url, policy) => {
    policy.ignore();
    if (/^https?:\/\//i.test(url)) nw.Shell.openExternal(url);
  });
  win.on("navigation", (frame, url, policy) => {
    // frame: an iframe of the page (the captcha's), which may load other sites.
    if (frame || isAppUrl(url)) return;
    policy.ignore();
    debugSession?.warn("window", `Blocked a navigation to ${url}`);
  });
}

const UPDATE_INSTALL_FLAG = "--update-install=";
const updateInstallArg = nw.App.argv.find((a) => a.startsWith(UPDATE_INSTALL_FLAG));

if (isDev) {
  const e = document.createElement('script');
  e.src = 'http://localhost:8097';
  document.head.appendChild(e);
}

// Data brought from the app's old name before the window first reads it (updater/legacyData.js).
let legacyDataReady = Promise.resolve();

function openMainWindow() {
  legacyDataReady.then(openMainWindowNow);
}

function openMainWindowNow() {
  debugSession?.info("app", `Opening the main window (${openPath})`);
  nw.Window.open(openPath, {}, function(win) {
    guardWindow(win);
    const w = win.window;
    if (debugSession) {
      // Before initAPI: node-haxball logs through this window's console.
      w.nhcDebug = debugSession;
      debugSession.attachWindow(w);
      // Not win.on("close"): with a close listener NW.js waits for this page to answer, and a
      // frozen window could not be closed any more. The page goes away only when closed.
      w.addEventListener("pagehide", () => debugSession.markClean("the window was closed"));
      for (const event of ["minimize", "restore", "maximize", "enter-fullscreen", "leave-fullscreen"]) {
        win.on(event, () => debugSession.info("window", event));
      }
    }
    const API = initAPI({
      RTCPeerConnection: w.RTCPeerConnection,
      RTCIceCandidate: w.RTCIceCandidate,
      RTCSessionDescription: w.RTCSessionDescription,
      fetch: w.fetch.bind(w),
      WebSocket: WebSocket,
      crypto: w.crypto,
      setTimeout: w.setTimeout.bind(w),
      clearTimeout: w.clearTimeout.bind(w),
      setInterval: w.setInterval.bind(w),
      clearInterval: w.clearInterval.bind(w),
      requestAnimationFrame: w.requestAnimationFrame.bind(w),
      cancelAnimationFrame: w.cancelAnimationFrame.bind(w),
      performance: w.performance,
      console: w.console,
    });
    w.API = API;
    API.Impl.Core.Team.blue.name = "Blue";
    API.Impl.Core.Team.red.name = "Red";
    API.Impl.Core.Team.spec.name = "Spectators";
  });
}

function showUpdatePrompt(remoteManifest) {
  nw.Window.open("updater/update-prompt.html", {
    width: 440,
    height: 200,
    resizable: false,
    show: true,
    position: 'center'
  }, function (promptWin) {
    guardWindow(promptWin);
    // Closed without an answer, no window is left and the app ends.
    let answered = false;
    promptWin.window.addEventListener('pagehide', () => {
      if (!answered) debugSession?.markClean("the update window was closed");
    });
    promptWin.on('loaded', () => {
      promptWin.window.onAccept = function () {
        answered = true;
        debugSession?.info("update", "Update accepted");
        showUpdateProgress(remoteManifest);
        promptWin.close();
      };
      promptWin.window.onDecline = function () {
        answered = true;
        debugSession?.info("update", "Update declined");
        openMainWindow();
        promptWin.close();
      };
      promptWin.window.setVersionInfo(nw.App.manifest.version, remoteManifest.version);
    })
  });
}

function showUpdateProgress(remoteManifest) {
  nw.Window.open("updater/update-progress.html", {
    width: 440,
    height: 170,
    resizable: false,
    frame: true,
    position: 'center'
  }, async function (progressWin) {
    guardWindow(progressWin);
    progressWin.window.addEventListener('pagehide', () => {
      debugSession?.markClean("the update window was closed");
    });
    progressWin.on('loaded', async function () {
      const w = progressWin.window;
      let downloading = true;
      try {
        w.setStatus("Downloading update...");
        const filePath = await updater.download(remoteManifest, (percent) => {
          if (downloading) w.setProgress(percent);
        });

        downloading = false;
        w.setStatus("Extracting update...");
        const newExecPath = await new Promise((resolve, reject) => {
          updater.unpack(filePath, (err, execPath) => err ? reject(err) : resolve(execPath), remoteManifest);
        });

        w.setStatus("Installing update...");

        const installTargetPath = updater.getAppPath();
        updater.run(newExecPath, [`--update-install=${installTargetPath}`], {}, (runErr) => {
          if (runErr) {
            w.setError(`Could not launch update: ${runErr.message}`);
            return;
          }
          quitApp("closed to install the update");
        });

      } catch (err) {
        w.setError(`Update failed: ${err.message}`);
      }
    })
  });
}

const updater = new Updater(nw.App.manifest);

if (legacyExportArg) {
  // only the export (top of this file)
} else if (updateInstallArg) {
  const targetPath = updateInstallArg.slice(UPDATE_INSTALL_FLAG.length);

  updater.install(targetPath, (installErr) => {
    if (installErr) {
      console.error("Error installing update:", installErr.message);
      openMainWindow();
      return;
    }

    const installedExecPath = updater.getAppExecAt(targetPath);
    updater.run(installedExecPath, [], {}, (runErr) => {
      if (runErr) {
        console.error("Could not relaunch installed app:", runErr.message);
        openMainWindow();
        return;
      }
      quitApp("the installed update was started");
    });
  });
} else {
  if (!isDev) legacyDataReady = migrateLegacyData({ nw, log: (message) => debugSession?.info("migrate", message) });
  updater.checkNewVersion((err, newerVersionExists, remoteManifest) => {
    if (err) {
      console.error("Error checking for updates:", err.message);
      debugSession?.warn("update", `Update check failed: ${err.message}`);
      openMainWindow();
      return;
    }
    if (newerVersionExists) {
      debugSession?.info("update", `Version ${remoteManifest.version} is available`);
      showUpdatePrompt(remoteManifest);
    } else {
      openMainWindow();
    }
  });
}