// Keeps a connection to the Discord desktop app while Rich Presence is on, and sends it the
// activity to show. Discord may be opened or closed at any time: while the presence is on, the
// client keeps trying to reach it, waiting longer after every failed try.
import { OP, createFrameDecoder, encodeFrame, ipcPaths } from "./ipc.js";

// NHCmod's Discord application: Discord shows its name on the profile ("Playing ...") and has the
// images the activity can use by key (the "logo" Art Asset).
export const DISCORD_CLIENT_ID = "1584928135206666372";
// Discord takes about 5 activity updates every 20 seconds: never send them more often than this.
export const MIN_UPDATE_MS = 4000;
const RETRY_MS = [5000, 10000, 20000, 40000, 60000];
const INVALID_CLIENT_ID = 4000; // close code Discord answers a handshake with an unknown application

// status.code: "off", "invalid-id" (Discord does not know the application), "connecting",
// "not-found" (Discord is not running, or not reachable), "connected" (with status.user) or
// "error" (status.message). A connected status may carry `error`: Discord refused the last activity.
//
// net: Node's net module; platform/env: process.platform and process.env (where the IPC socket
// is); pid: this process, which Discord links the activity to. fs/uid: Node's fs and this user's
// id, to skip sockets someone else made (Linux, macOS); timers/now: for tests.
export function createDiscordClient({ net, fs = null, uid = null, platform, env, pid = null, timers = globalThis, now = () => Date.now() }) {
  let enabled = false;
  let socket = null; // the connected socket (also during the handshake)
  let ready = false; // Discord answered the handshake: activities can be sent
  let generation = 0; // bumped on every new connection: events of older sockets are ignored
  let blocked = false; // Discord refused the application: no retries until the presence is turned off and on
  let retryTimer = null;
  let retryIndex = 0;
  let wanted = null; // the activity to show, null for none
  let lastSent = null; // JSON of the last activity sent on this connection
  let lastSentAt = -Infinity;
  let sendTimer = null;
  let nonce = 0;
  let status = { code: "off" };
  const listeners = new Set();

  const setStatus = (next) => {
    status = next;
    listeners.forEach((listener) => listener());
  };

  const write = (op, payload) => {
    try {
      const frame = encodeFrame(op, payload);
      // A Node Buffer where there is one: in NW.js the page and Node may not share the same Uint8Array.
      socket?.write(globalThis.Buffer?.from(frame) ?? frame);
    } catch (e) {
      console.error("Discord: could not write", e);
    }
  };

  function closeSocket() {
    generation++;
    ready = false;
    lastSent = null;
    timers.clearTimeout(sendTimer);
    sendTimer = null;
    const old = socket;
    socket = null;
    if (old) {
      try {
        old.destroy();
      } catch {
        // already closed
      }
    }
  }

  function scheduleRetry() {
    timers.clearTimeout(retryTimer);
    retryTimer = null;
    if (!enabled || blocked) return;
    const delay = RETRY_MS[Math.min(retryIndex++, RETRY_MS.length - 1)];
    retryTimer = timers.setTimeout(connect, delay);
  }

  // Sends the wanted activity if it changed, as soon as Discord's rate limit allows.
  function flush() {
    timers.clearTimeout(sendTimer);
    sendTimer = null;
    if (!ready) return;
    const json = JSON.stringify(wanted);
    if (json === lastSent) return;
    const wait = lastSentAt + MIN_UPDATE_MS - now();
    if (wait > 0) {
      sendTimer = timers.setTimeout(flush, wait);
      return;
    }
    lastSent = json;
    lastSentAt = now();
    write(OP.FRAME, {
      cmd: "SET_ACTIVITY",
      args: wanted ? { pid, activity: wanted } : { pid },
      nonce: String(++nonce),
    });
  }

  function onFrame({ op, data }, gen) {
    if (gen !== generation) return;
    if (op === OP.PING) {
      write(OP.PONG, data);
    } else if (op === OP.CLOSE) {
      if (data?.code === INVALID_CLIENT_ID) {
        blocked = true;
        setStatus({ code: "invalid-id" });
      } else {
        setStatus({ code: "error", message: data?.message ?? String(data?.code ?? "") });
      }
    } else if (op === OP.FRAME && data) {
      if (data.cmd === "DISPATCH" && data.evt === "READY") {
        ready = true;
        retryIndex = 0;
        const user = data.data?.user;
        setStatus({ code: "connected", user: user?.global_name || user?.username || null });
        flush();
      } else if (data.evt === "ERROR") {
        if (data.data?.code === INVALID_CLIENT_ID) {
          blocked = true;
          setStatus({ code: "invalid-id" });
        } else if (status.code === "connected") {
          setStatus({ ...status, error: data.data?.message ?? String(data.data?.code ?? "") });
        }
      } else if (data.cmd === "SET_ACTIVITY" && status.code === "connected" && status.error) {
        setStatus({ code: "connected", user: status.user });
      }
    }
  }

  function attach(connected, gen) {
    socket = connected;
    // Not Discord (a frame far bigger than Discord sends): drop the connection.
    const decode = createFrameDecoder((frame) => onFrame(frame, gen), () => connected.destroy());
    connected.on("data", (chunk) => {
      if (gen === generation) decode(chunk);
    });
    connected.on("error", () => {}); // "close" follows and handles it
    connected.on("close", () => {
      if (gen !== generation) return;
      socket = null;
      ready = false;
      lastSent = null;
      if (!blocked && status.code !== "error") setStatus({ code: "not-found" });
      scheduleRetry();
    });
    write(OP.HANDSHAKE, { v: 1, client_id: DISCORD_CLIENT_ID });
  }

  function ownedByMe(file) {
    if (platform === "win32" || !fs || uid == null) return true;
    try {
      return fs.statSync(file).uid === uid;
    } catch {
      return false; // not there: nothing to connect to
    }
  }

  // Tries every place Discord may listen at, one after the other.
  function connect() {
    timers.clearTimeout(retryTimer);
    retryTimer = null;
    closeSocket();
    if (!enabled || blocked) return;
    const gen = generation;
    const paths = ipcPaths(platform, env);
    if (status.code !== "not-found") setStatus({ code: "connecting" });
    const tryPath = (i) => {
      if (gen !== generation) return;
      if (i >= paths.length) {
        setStatus({ code: "not-found" });
        scheduleRetry();
        return;
      }
      // In a shared folder like /tmp, another user of the computer could make a socket where
      // Discord's goes and read the presence: only this user's are used.
      if (!ownedByMe(paths[i])) {
        tryPath(i + 1);
        return;
      }
      let candidate;
      try {
        candidate = net.createConnection(paths[i]);
      } catch {
        tryPath(i + 1);
        return;
      }
      let opened = false;
      candidate.once("connect", () => {
        opened = true;
        if (gen !== generation) candidate.destroy();
        else attach(candidate, gen);
      });
      candidate.once("error", () => {
        if (opened) return;
        candidate.destroy();
        tryPath(i + 1);
      });
    };
    tryPath(0);
  }

  return {
    // { enabled }: connects, or disconnects (which also removes the activity from the profile).
    configure({ enabled: on } = {}) {
      if (!!on === enabled) return;
      enabled = !!on;
      blocked = false;
      retryIndex = 0;
      timers.clearTimeout(retryTimer);
      retryTimer = null;
      if (enabled) {
        connect();
      } else {
        closeSocket();
        setStatus({ code: "off" });
      }
    },
    // The activity to show (built by buildActivity), or null for none.
    setActivity(activity) {
      wanted = activity ?? null;
      flush();
    },
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      enabled = false;
      timers.clearTimeout(retryTimer);
      retryTimer = null;
      closeSocket();
      setStatus({ code: "off" });
    },
  };
}
