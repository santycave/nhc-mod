// The numbers of the stats box at the bottom left of the game (HaxBall's own "stats view"): ping,
// FPS, input lag and packet loss, and the network graph under them. Plain functions with no DOM,
// tested in tests/statsBox.test.js; statsView.js puts them on the page.

// The network graph as HaxBall draws it: a 32 x 64 px canvas stretched over the box (pixelated),
// one 1 px column per ping from the bottom, 400 ms being the full height. A ping that got no answer
// (or whose answer came after a newer one's) is a red column as tall as 150 ms.
export const GRAPH = { columns: 32, height: 64, maxMs: 400, lostMs: 150 };
// The room pings the host once a second: packet loss is counted over the pings the graph shows.
export const NET_SAMPLES = GRAPH.columns;
// Input lag is the average of the last 10 inputs drawn.
export const INPUT_LAG_SAMPLES = 10;
// The texts change at most once a second.
export const UPDATE_MS = 1000;

// The last `size` values pushed, oldest first.
export function createSampleWindow(size) {
  const values = [];
  return {
    values,
    push(value) {
      values.push(value);
      if (values.length > size) values.shift();
    },
    clear() {
      values.length = 0;
    },
  };
}

// Pings that got no answer (raw < 0, as the room reports them), in whole percents of the samples.
export function lossPercent(samples) {
  if (samples.length === 0) return 0;
  let lost = 0;
  for (const sample of samples) if (sample < 0) lost++;
  return Math.round((100 * lost) / samples.length);
}

// HaxBall shows the room's median and highest ping of its last pings, in whole ms.
export function pingValues(median, max) {
  const whole = (ms) => (Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0);
  return { average: whole(median), max: whole(max) };
}

// One decimal under 10 ms ("4.2"), whole ms above ("12"), so the line keeps its width.
export function formatInputLag(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "0.0";
  return ms < 9.95 ? ms.toFixed(1) : String(Math.round(ms));
}

// The columns of the graph for samples (oldest first), the newest at the right:
// [{ x, height, lost }] with x in canvas columns and height in canvas px (not rounded: like
// HaxBall's, a ping of a few ms is a faint fraction of a pixel).
export function graphColumns(samples, graph = GRAPH) {
  const shown = samples.slice(-graph.columns);
  const first = graph.columns - shown.length;
  return shown.map((sample, i) => {
    const lost = sample < 0;
    const ms = lost ? graph.lostMs : Math.min(Math.max(sample, 0), graph.maxMs);
    return { x: first + i, height: (ms * graph.height) / graph.maxMs, lost };
  });
}

// Counts frames: frame(now) returns the frames per second once a second has gone by since the
// first frame (or the last result), null otherwise. A pause of more than a second without frames
// (no game, a hidden window) starts the count again instead of giving a low number.
export function createFpsCounter() {
  let since = null, last = null, frames = 0;
  return {
    frame(now) {
      const gap = last === null ? Infinity : now - last;
      last = now;
      if (since === null || gap > UPDATE_MS) {
        since = now;
        frames = 0;
        return null;
      }
      frames++;
      if (now - since < UPDATE_MS) return null;
      const fps = Math.round((frames * 1000) / (now - since));
      frames = 0;
      since = now;
      return fps;
    },
    reset() {
      since = last = null;
      frames = 0;
    },
  };
}

// The input lag of the last INPUT_LAG_SAMPLES inputs: add(ms) for each input drawn; take() gives
// their average when an input came since the last take(), null otherwise.
export function createInputLagMeter(size = INPUT_LAG_SAMPLES) {
  const recent = createSampleWindow(size);
  let fresh = false;
  return {
    add(ms) {
      recent.push(ms);
      fresh = true;
    },
    take() {
      if (!fresh) return null;
      fresh = false;
      let sum = 0;
      for (const ms of recent.values) sum += ms;
      return sum / recent.values.length;
    },
    reset() {
      recent.clear();
      fresh = false;
    },
  };
}
