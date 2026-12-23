// The in-game HUD and where each part of it goes. The player arranges it in HudLayoutEditor;
// GameStateGUI draws the scoreboard and the timer, the renderer the stats box (statsView.js: ping,
// FPS, input lag, packet loss and the network graph, in HaxBall's look), all from the layout
// resolveHudLayout() gives.
//
// Saved in player.hud.elements as { [id]: { visible, inBar, anchor, x, y, scale, opacity } }:
// - anchor: the corner, side or center of the game view the element sticks to; the same point of
//   the element sits there (a "bottom-right" element keeps its bottom-right corner there), so a
//   layout fits any screen size.
// - x, y: px from that point (right, down); scale: size multiplier; opacity: 0.1-1.
// - inBar (scoreboard, timer): inside the classic top bar, where anchor, x and y do not apply.
// - the stats box keeps no visible here: player.renderer.showNetGraph (the ping line and the
//   graph), showFPS, showInputLag and showPacketLoss (the renderer's variables) show its lines, see
//   STATS_TOGGLES. In a resolved layout its element carries those four switches, and visible says
//   whether any of them is on (the box only shows then).
// Anything missing or invalid falls back to the default, which is the classic layout. Entries of
// elements there are no more (the FPS, input lag, network graph and packet loss texts the renderer
// drew before the stats box) are ignored, and dropped the next time the layout is saved.

export const HUD_ELEMENTS = ["scoreboard", "timer", "stats"];
// Page elements of the top bar (GameStateGUI); the stats box is the renderer's.
export const BAR_ELEMENTS = ["scoreboard", "timer"];
export const ANCHORS = ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"];

// The renderer variables (and player.renderer settings) that show the lines of the stats box, in
// the order of the lines: ping (with the graph), FPS, input lag, packet loss.
export const STATS_TOGGLES = ["showNetGraph", "showFPS", "showInputLag", "showPacketLoss"];

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 3;
export const MIN_OPACITY = 0.1;
export const MAX_OFFSET = 4000;

const DEFAULTS = {
  // x and y only apply once moved out of the bar.
  scoreboard: { visible: true, inBar: true, anchor: "top", x: -150, y: 0, scale: 1, opacity: 1 },
  timer: { visible: true, inBar: true, anchor: "top", x: 115, y: 0, scale: 1, opacity: 1 },
  // HaxBall's place: the bottom-left corner (the box keeps its 4 px margin inside its element).
  stats: {
    visible: true, anchor: "bottom-left", x: 0, y: 0, scale: 1, opacity: 1,
    showNetGraph: true, showFPS: true, showInputLag: true, showPacketLoss: true,
  },
};

const ANCHOR_FRACTIONS = {
  "top-left": [0, 0], "top": [0.5, 0], "top-right": [1, 0],
  "left": [0, 0.5], "center": [0.5, 0.5], "right": [1, 0.5],
  "bottom-left": [0, 1], "bottom": [0.5, 1], "bottom-right": [1, 1],
};
const ANCHOR_GRID = [
  ["top-left", "top", "top-right"],
  ["left", "center", "right"],
  ["bottom-left", "bottom", "bottom-right"],
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const round1 = (value) => Math.round(value * 10) / 10;

export const isBarElement = (id) => BAR_ELEMENTS.includes(id);

export function defaultHudElement(id) {
  return { ...DEFAULTS[id] };
}

export function defaultHudLayout() {
  const layout = {};
  for (const id of HUD_ELEMENTS) layout[id] = defaultHudElement(id);
  return layout;
}

// The stats element with the switches of its lines that toggles has (booleans only) and visible
// following them.
export function setStatsToggles(item, toggles) {
  const result = { ...item };
  for (const toggle of STATS_TOGGLES) {
    if (typeof toggles?.[toggle] === "boolean") result[toggle] = toggles[toggle];
  }
  result.visible = STATS_TOGGLES.some((toggle) => result[toggle]);
  return result;
}

// A complete, valid element from whatever was saved for it.
export function normalizeHudElement(id, saved) {
  const defaults = DEFAULTS[id];
  const item = isObject(saved) ? saved : {};
  const result = {
    visible: typeof item.visible === "boolean" ? item.visible : defaults.visible,
    anchor: ANCHORS.includes(item.anchor) ? item.anchor : defaults.anchor,
    x: isNumber(item.x) ? round1(clamp(item.x, -MAX_OFFSET, MAX_OFFSET)) : defaults.x,
    y: isNumber(item.y) ? round1(clamp(item.y, -MAX_OFFSET, MAX_OFFSET)) : defaults.y,
    scale: isNumber(item.scale) ? clamp(item.scale, MIN_SCALE, MAX_SCALE) : defaults.scale,
    opacity: isNumber(item.opacity) ? clamp(item.opacity, MIN_OPACITY, 1) : defaults.opacity,
  };
  if (isBarElement(id)) {
    result.inBar = typeof item.inBar === "boolean" ? item.inBar : defaults.inBar;
    return result;
  }
  for (const toggle of STATS_TOGGLES) result[toggle] = defaults[toggle];
  return setStatsToggles(result, item);
}

// The layout to draw: player.hud, with the lines of the stats box shown as the renderer settings
// say (player.renderer, or anything with showNetGraph/showFPS/showInputLag/showPacketLoss). This
// is also what migrates players from before the HUD layout: they keep the classic spots and toggles.
export function resolveHudLayout(savedHud, toggles) {
  const elements = isObject(savedHud) && isObject(savedHud.elements) ? savedHud.elements : {};
  const layout = {};
  for (const id of HUD_ELEMENTS) layout[id] = normalizeHudElement(id, elements[id]);
  layout.stats = setStatsToggles(layout.stats, toggles);
  return layout;
}

// What player.hud keeps of a layout: everything but the switches of the stats box, which the
// renderer settings hold.
export function savedHudLayout(layout) {
  const elements = {};
  for (const id of HUD_ELEMENTS) {
    const item = normalizeHudElement(id, layout?.[id]);
    if (!isBarElement(id)) {
      delete item.visible;
      for (const toggle of STATS_TOGGLES) delete item[toggle];
    }
    elements[id] = item;
  }
  return { elements };
}

// The renderer toggles of a layout: { showNetGraph, showFPS, showInputLag, showPacketLoss }.
export function hudToggles(layout) {
  const toggles = {};
  for (const toggle of STATS_TOGGLES) toggles[toggle] = !!layout?.stats?.[toggle];
  return toggles;
}

// player.hud with one element changed (e.g. its visibility from Settings > Game view). Entries of
// elements there are no more are left out.
export function updateSavedHudElement(savedHud, id, patch) {
  const hud = isObject(savedHud) ? savedHud : {};
  const saved = isObject(hud.elements) ? hud.elements : {};
  const elements = {};
  for (const known of HUD_ELEMENTS) if (known in saved) elements[known] = saved[known];
  return { ...hud, elements: { ...elements, [id]: { ...(isObject(elements[id]) ? elements[id] : {}), ...patch } } };
}

// The element with its classic place, size and opacity, keeping what it shows.
export function resetHudElement(id, item) {
  const reset = defaultHudElement(id);
  if (!isBarElement(id)) return setStatsToggles(reset, item);
  return { ...reset, visible: item?.visible ?? reset.visible };
}

export function resetHudLayout(layout) {
  const result = {};
  for (const id of HUD_ELEMENTS) result[id] = resetHudElement(id, layout?.[id]);
  return result;
}

export function sameHudElement(a, b) {
  return Object.keys({ ...a, ...b }).every((key) => a?.[key] === b?.[key]);
}

export function anchorFractions(anchor) {
  const [ax, ay] = ANCHOR_FRACTIONS[anchor] ?? ANCHOR_FRACTIONS["top-left"];
  return { ax, ay };
}

// Where the element's anchor point goes on a view of width x height (px, from its top-left
// corner), kept inside the view so a layout made on a bigger screen still shows; ax and ay say
// which point of the element that is (0 = left/top, 0.5 = middle, 1 = right/bottom). The same
// place hudFreeStyle gives with CSS.
export function hudAnchorPoint(item, width, height) {
  const { ax, ay } = anchorFractions(item.anchor);
  return {
    x: clamp(ax * width + item.x, 0, width),
    y: clamp(ay * height + item.y, 0, height),
    ax,
    ay,
  };
}

// The anchor for a box (left, top, width, height) on a view: the third of the view its center is in.
export function anchorForBox(box, width, height) {
  const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
  const column = cx < width / 3 ? 0 : cx > (2 * width) / 3 ? 2 : 1;
  const row = cy < height / 3 ? 0 : cy > (2 * height) / 3 ? 2 : 1;
  return ANCHOR_GRID[row][column];
}

// The element placed so that it covers box on a view of width x height: anchored as given (or by
// where the box is) with the offsets that keep it there. A bar element leaves the bar.
export function placeHudBox(item, box, width, height, anchor = anchorForBox(box, width, height)) {
  const { ax, ay } = anchorFractions(anchor);
  const placed = {
    ...item,
    anchor,
    x: round1(clamp(box.left + ax * box.width - ax * width, -MAX_OFFSET, MAX_OFFSET)),
    y: round1(clamp(box.top + ay * box.height - ay * height, -MAX_OFFSET, MAX_OFFSET)),
  };
  if ("inBar" in item) placed.inBar = false;
  return placed;
}

// Moves a dragged box (left, top, width, height) so that its sides or middle line up with the
// view's sides and center, or with the other boxes, when they are within threshold px.
// Returns { left, top, guideX, guideY }: the lines it snapped to (null if none).
export function snapHudBox(box, width, height, others = [], threshold = 6) {
  const xs = [0, width / 2, width];
  const ys = [0, height / 2, height];
  for (const other of others) {
    xs.push(other.left, other.left + other.width / 2, other.left + other.width);
    ys.push(other.top, other.top + other.height / 2, other.top + other.height);
  }
  const snap = (start, size, lines) => {
    let best = null;
    for (const line of lines) {
      for (const part of [0, 0.5, 1]) {
        const distance = line - (start + part * size);
        if (Math.abs(distance) <= threshold && (!best || Math.abs(distance) < Math.abs(best.distance))) {
          best = { distance, line };
        }
      }
    }
    return best ? { position: start + best.distance, guide: best.line } : { position: start, guide: null };
  };
  const x = snap(box.left, box.width, xs), y = snap(box.top, box.height, ys);
  return { left: x.position, top: y.position, guideX: x.guide, guideY: y.guide };
}

const HIDDEN_STYLE = { display: "none" };
const percent = (fraction) => `${fraction * 100}%`;

// How an element out of the top bar (and the stats box) is placed over the game area, as a React
// style: its anchor point at the anchor plus x, y (kept inside the area), scaled from that point.
export function hudFreeStyle(item) {
  const { ax, ay } = anchorFractions(item.anchor);
  const style = {
    left: `clamp(0px, calc(${percent(ax)} + ${item.x}px), 100%)`,
    top: `clamp(0px, calc(${percent(ay)} + ${item.y}px), 100%)`,
    transform: `translate(${percent(-ax)}, ${percent(-ay)}) scale(${item.scale})`,
    transformOrigin: `${percent(ax)} ${percent(ay)}`,
  };
  if (item.opacity !== 1) style.opacity = item.opacity;
  return style;
}

// How GameStateGUI places the scoreboard and timer (React styles):
// { free, empty, tall, scoreboard: { free, style }, timer: { free, style } }.
// free: some element is out of the bar, placed over the whole game area; empty: none is left in
// the bar; tall: one in the bar is bigger than it. The classic layout gives no styles at all.
export function hudBarPlacement(layout) {
  const inBar = (id) => layout[id].visible && layout[id].inBar;
  const place = (id) => {
    const item = layout[id];
    if (!item.visible) return { free: false, style: HIDDEN_STYLE };
    if (item.inBar) {
      const style = {};
      if (item.scale !== 1) style.zoom = item.scale;
      if (item.opacity !== 1) style.opacity = item.opacity;
      return { free: false, style };
    }
    return { free: true, style: hudFreeStyle(item) };
  };
  const scoreboard = place("scoreboard"), timer = place("timer");
  // The scoreboard keeps its gap to the timer only while the timer is next to it.
  if (inBar("scoreboard") && !inBar("timer")) scoreboard.style = { ...scoreboard.style, marginRight: 0 };
  return {
    free: scoreboard.free || timer.free,
    empty: !inBar("scoreboard") && !inBar("timer"),
    tall: BAR_ELEMENTS.some((id) => inBar(id) && layout[id].scale > 1),
    scoreboard,
    timer,
  };
}
