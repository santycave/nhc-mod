// The local IPC protocol of the Discord desktop app (what Rich Presence libraries use).
// Every message is a frame: opcode (int32 little endian), length of the body (int32 LE) and the
// body, a JSON text. A connection starts with a HANDSHAKE ({ v: 1, client_id }); Discord answers
// with a FRAME carrying the READY event, and commands such as SET_ACTIVITY go as FRAMEs too.

export const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

const HEADER_BYTES = 8;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeFrame(op, payload) {
  const body = encoder.encode(JSON.stringify(payload ?? {}));
  const frame = new Uint8Array(HEADER_BYTES + body.length);
  const view = new DataView(frame.buffer);
  view.setInt32(0, op, true);
  view.setInt32(4, body.length, true);
  frame.set(body, HEADER_BYTES);
  return frame;
}

// Discord's answers are a few KB: a bigger frame is not Discord, and is not buffered.
export const MAX_FRAME_BYTES = 64 * 1024;

// Splits what the socket receives into frames: a chunk may hold part of a frame or several of them.
// onFrame({ op, data }) gets each one; data is null when its body is not valid JSON. A frame
// claiming more than MAX_FRAME_BYTES calls onInvalid() once and the rest is ignored.
export function createFrameDecoder(onFrame, onInvalid = () => {}) {
  let pending = new Uint8Array(0);
  let invalid = false;
  return (chunk) => {
    if (invalid) return;
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    const joined = new Uint8Array(pending.length + bytes.length);
    joined.set(pending, 0);
    joined.set(bytes, pending.length);
    pending = joined;
    while (pending.length >= HEADER_BYTES) {
      const view = new DataView(pending.buffer, pending.byteOffset, pending.byteLength);
      const op = view.getInt32(0, true);
      const length = view.getInt32(4, true);
      if (length < 0 || length > MAX_FRAME_BYTES) {
        invalid = true;
        pending = new Uint8Array(0);
        onInvalid();
        return;
      }
      if (pending.length < HEADER_BYTES + length) break;
      let data = null;
      try {
        data = JSON.parse(decoder.decode(pending.subarray(HEADER_BYTES, HEADER_BYTES + length)));
      } catch {
        data = null;
      }
      pending = pending.slice(HEADER_BYTES + length);
      onFrame({ op, data });
    }
  };
}

const SLOTS = 10; // Discord listens on the first free one of discord-ipc-0..9

// Where the Discord app may be listening, in the order to try them. Windows: named pipes. Linux
// and macOS: sockets in the runtime/temp folder, also inside the Flatpak and Snap app folders.
export function ipcPaths(platform, env = {}) {
  const slots = [...Array(SLOTS).keys()];
  if (platform === "win32") return slots.map((i) => `\\\\?\\pipe\\discord-ipc-${i}`);
  const base = (env.XDG_RUNTIME_DIR || env.TMPDIR || env.TMP || env.TEMP || "/tmp").replace(/\/+$/, "") || "/tmp";
  const folders = [base, `${base}/app/com.discordapp.Discord`, `${base}/snap.discord`];
  if (base !== "/tmp") folders.push("/tmp");
  return folders.flatMap((folder) => slots.map((i) => `${folder}/discord-ipc-${i}`));
}
