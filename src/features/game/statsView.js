// The stats box over the game, in HaxBall's look (game.css .stats-view): "Ping: average - max",
// "Fps", "Input lag" and "Packet loss", with the network graph under them. The renderer makes one
// and feeds it from what it already measures; the lines are written directly (textContent), never
// through React: the FPS and input lag once a second, the ping, packet loss and graph with each
// ping (the room pings once a second). Nothing here runs per frame.
import { t } from "../../i18n/index.js";
import { hudFreeStyle } from "./hudLayout.js";
import { GRAPH, NET_SAMPLES, createSampleWindow, formatInputLag, graphColumns, lossPercent, pingValues } from "./statsBox.js";

// HaxBall's colors: a ping, and a ping that got no answer.
const PING_COLOR = "#32ff32";
const LOST_COLOR = "#c13535";
const LINES = ["ping", "fps", "inputLag", "packetLoss"];

// The texts of the lines (the HUD editor shows the same ones).
export const statsTexts = {
  ping: (average, max) => t("Ping: {average} - {max}", { average, max }),
  fps: (fps) => t("Fps: {fps}", { fps }),
  inputLag: (ms) => t("Input lag: {ms} ms", { ms: formatInputLag(ms) }),
  packetLoss: (percent) => t("Packet loss: {percent}%", { percent }),
};

// Draws the network graph of samples (oldest first; raw pings, < 0 for one with no answer) on a
// GRAPH.columns x GRAPH.height canvas.
export function drawStatsGraph(canvas, samples) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, GRAPH.columns, GRAPH.height);
  for (const column of graphColumns(samples)) {
    ctx.fillStyle = column.lost ? LOST_COLOR : PING_COLOR;
    ctx.fillRect(column.x, GRAPH.height - column.height, 1, column.height);
  }
}

// Makes the box at the end of parent (the game area) and returns what the renderer drives it with.
// Grouped, its lines share one box; ungrouped (the HUD layout's choice), each has its own, placed
// apart and with no background.
// A line only shows once it has a value: the ping, packet loss and graph after the first ping (so
// never in rooms you host, or in replays), the input lag after the first input drawn.
export function createStatsView(parent) {
  const makeBox = (part) => {
    const container = document.createElement("div");
    container.className = part ? "stats-view-container stats-part" : "stats-view-container";
    container.hidden = true;
    const box = document.createElement("div");
    box.className = "stats-view";
    container.appendChild(box);
    parent.appendChild(container);
    return { container, box };
  };
  const group = makeBox(false);
  // The part ids of the HUD layout are the names of the lines; the graph goes with the ping.
  const parts = {};
  for (const name of LINES) parts[name] = makeBox(true);
  const lines = {};
  for (const name of LINES) {
    lines[name] = document.createElement("p");
    lines[name].hidden = true;
  }
  const graph = document.createElement("div");
  graph.className = "graph";
  graph.hidden = true;
  const canvas = document.createElement("canvas");
  canvas.width = GRAPH.columns;
  canvas.height = GRAPH.height;
  graph.appendChild(canvas);

  let grouped = null;
  const arrange = (value) => {
    if (value === grouped) return;
    grouped = value;
    const home = (name) => (grouped ? group.box : parts[name].box);
    for (const name of LINES) home(name).appendChild(lines[name]);
    home("ping").appendChild(graph);
  };
  arrange(true);

  const place = (container, item) => {
    const style = hudFreeStyle(item);
    container.style.left = style.left;
    container.style.top = style.top;
    container.style.transform = style.transform;
    container.style.transformOrigin = style.transformOrigin;
    container.style.opacity = item.opacity !== 1 ? String(item.opacity) : "";
  };

  const samples = createSampleWindow(NET_SAMPLES);
  const texts = {};
  // What the settings show, what has a value yet, and whether a plugin hides the box (app.hideHud).
  let shown = { ping: true, fps: true, inputLag: true, packetLoss: true };
  const measured = { ping: false, fps: false, inputLag: false };
  let hidden = false;

  const setText = (name, text) => {
    if (texts[name] === text) return;
    texts[name] = text;
    lines[name].textContent = text;
  };
  const show = (element, visible) => {
    if (element.hidden === visible) element.hidden = !visible;
  };
  const refresh = () => {
    const ping = shown.ping && measured.ping;
    const visible = {
      ping,
      fps: shown.fps && measured.fps,
      inputLag: shown.inputLag && measured.inputLag,
      packetLoss: shown.packetLoss && measured.ping,
    };
    for (const name of LINES) show(lines[name], visible[name]);
    show(graph, ping);
    show(group.container, grouped && !hidden && LINES.some((name) => visible[name]));
    for (const name of LINES) show(parts[name].container, !grouped && !hidden && visible[name]);
  };
  const measure = (name) => {
    if (measured[name]) return;
    measured[name] = true;
    refresh();
  };

  return {
    // { ping, fps, inputLag, packetLoss }: the lines the settings show (ping: with the graph).
    setShown(wanted) {
      shown = { ...wanted };
      refresh();
    },
    setHidden(value) {
      if (hidden === !!value) return;
      hidden = !!value;
      refresh();
    },
    // layout: a resolved HUD layout (hudLayout.js).
    setPlacement(layout) {
      arrange(layout.stats.grouped);
      place(group.container, layout.stats);
      for (const name of LINES) place(parts[name].container, layout[name]);
      refresh();
    },
    setFps(fps) {
      setText("fps", statsTexts.fps(fps));
      measure("fps");
    },
    setInputLag(ms) {
      setText("inputLag", statsTexts.inputLag(ms));
      measure("inputLag");
    },
    // A ping as the room reports it (room.onPingChange): raw (< 0: no answer), and the median and
    // highest of its last pings.
    addPing(raw, median, max) {
      samples.push(raw);
      const ping = pingValues(median, max);
      setText("ping", statsTexts.ping(ping.average, ping.max));
      setText("packetLoss", statsTexts.packetLoss(lossPercent(samples.values)));
      drawStatsGraph(canvas, samples.values);
      measure("ping");
    },
    destroy() {
      group.container.remove();
      for (const name of LINES) parts[name].container.remove();
    },
  };
}
