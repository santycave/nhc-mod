// The in-game HUD and where each part of it goes. The player arranges it in HudLayoutEditor;
// GameStateGUI draws the scoreboard, the renderer the stats box (statsView.js: ping, FPS, input
// lag, packet loss and the network graph, in HaxBall's look) and ChatBox the chat, all from the
// layout resolveHudLayout() gives.
//
// The scoreboard and the stats box are groups (HUD_GROUPS). Grouped, a group is one element with
// its classic design (the top bar, the box). Ungrouped, each of its parts is an element of its own,
// floating over the game with no background.
//
// Saved in player.hud.elements as { [id]: { visible, anchor, x, y, scale, opacity } }:
// - anchor: the corner, side or center of the game view the element sticks to; the same point of
//   the element sits there (a "bottom-right" element keeps its bottom-right corner there), so a
//   layout fits any screen size.
// - x, y: px from that point (right, down); scale: size multiplier; opacity: 0.1-1.
// - grouped (scoreboard, stats): the group is shown as one, placed by its own entry; otherwise its
//   parts are, each placed by theirs.
// - docked (chat): in its classic place under the field, which leaves room for it; anchor, x and y
//   do not apply. Out of it the chat floats, anchored to the bottom (it grows upwards).
// - visible: of the parts of the scoreboard and of the chat. The scoreboard shows while any of its
//   parts does.
// - the stats box keeps no visible here: player.renderer.showNetGraph (the ping line and the
//   graph), showFPS, showInputLag and showPacketLoss (the renderer's variables) show its lines, see
//   STATS_TOGGLES. In a resolved layout the stats element carries those four switches, and it and
//   its parts have visible following them.
// Anything missing or invalid falls back to the default, which is the classic layout. HUDs saved
// before the groups (a scoreboard and a timer, in or out of the bar) are converted, see
// migrateHudElements(). Entries of elements there are no more are ignored, and dropped the next
// time the layout is saved.

export const HUD_GROUPS = {
  scoreboard: ["score", "overtime", "timer"],
  stats: ["ping", "fps", "inputLag", "packetLoss"],
};
export const HUD_ELEMENTS = ["scoreboard", ...HUD_GROUPS.scoreboard, "stats", ...HUD_GROUPS.stats, "chat"];
export const ANCHORS = ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"];

// The chat floats anchored to the bottom only.
export const CHAT_ANCHORS = ["bottom-left", "bottom", "bottom-right"];

// The renderer variables (and player.renderer settings) that show the lines of the stats box, in
// the order of the lines: ping (with the graph), FPS, input lag, packet loss.
export const STATS_TOGGLES = ["showNetGraph", "showFPS", "showInputLag", "showPacketLoss"];
// The switch of each part of the stats box.
export const STATS_PART_TOGGLES = Object.fromEntries(HUD_GROUPS.stats.map((id, i) => [id, STATS_TOGGLES[i]]));

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 3;
export const MIN_OPACITY = 0.1;
export const MAX_OFFSET = 4000;

const element = (anchor, x, y, more) => ({ visible: true, anchor, x, y, scale: 1, opacity: 1, ...more });

const DEFAULTS = {
  // The classic top bar.
  scoreboard: element("top", 0, 0, { grouped: true }),
  // Where the parts go when there is nothing to take their place from (ungrouping in the editor
  // leaves each one where it was in the group).
  score: element("top", -150, 0),
  overtime: element("top", 0, 40),
  timer: element("top", 115, 0),
  // HaxBall's place: the bottom-left corner (the box keeps its 4 px margin inside its element).
  stats: element("bottom-left", 0, 0, {
    grouped: true, showNetGraph: true, showFPS: true, showInputLag: true, showPacketLoss: true,
  }),
  ping: element("bottom-left", 4, -84),
  fps: element("bottom-left", 4, -56),
  inputLag: element("bottom-left", 4, -30),
  packetLoss: element("bottom-left", 4, -4),
  chat: element("bottom", 0, 0, { docked: true }),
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

export const isHudGroup = (id) => Object.hasOwn(HUD_GROUPS, id);
// The group a part belongs to, or null.
export const hudGroupOf = (id) => Object.keys(HUD_GROUPS).find((group) => HUD_GROUPS[group].includes(id)) ?? null;

// The elements a layout puts on screen: each group or its parts, and the chat.
export function hudLayoutIds(layout) {
  const ids = [];
  for (const [group, parts] of Object.entries(HUD_GROUPS)) ids.push(...(layout[group].grouped ? [group] : parts));
  ids.push("chat");
  return ids;
}

export function defaultHudElement(id) {
  return { ...DEFAULTS[id] };
}

// A layout with what follows from other elements brought up to date: the visibility of the groups
// and of the parts of the stats box.
export function syncHudLayout(layout) {
  const result = { ...layout };
  for (const id of HUD_GROUPS.stats) {
    result[id] = { ...result[id], visible: !!result.stats[STATS_PART_TOGGLES[id]] };
  }
  for (const [group, parts] of Object.entries(HUD_GROUPS)) {
    result[group] = { ...result[group], visible: parts.some((id) => result[id].visible) };
  }
  return result;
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

const bottomAnchor = (anchor) => {
  const { ax } = anchorFractions(anchor);
  return CHAT_ANCHORS[ax * 2];
};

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
  if (isHudGroup(id)) result.grouped = typeof item.grouped === "boolean" ? item.grouped : defaults.grouped;
  if (id === "chat") {
    result.docked = typeof item.docked === "boolean" ? item.docked : defaults.docked;
    result.anchor = bottomAnchor(result.anchor);
  }
  if (id !== "stats") return result;
  for (const toggle of STATS_TOGGLES) result[toggle] = defaults[toggle];
  return setStatsToggles(result, item);
}

// HUDs saved before the groups had a scoreboard and a timer (with its "OVERTIME!"), each in the top
// bar or out of it (inBar). With both in the bar they are the grouped scoreboard; with one out of
// it, the parts, each where it was. A HUD of today always says whether the scoreboard is grouped.
export function migrateHudElements(saved) {
  const elements = isObject(saved) ? saved : {};
  const board = isObject(elements.scoreboard) ? elements.scoreboard : null;
  const clock = isObject(elements.timer) ? elements.timer : null;
  if (typeof board?.grouped === "boolean" || (!board && !clock)) return elements;

  const size = (item) => ({ scale: item?.scale, opacity: item?.opacity });
  const placed = (item) => (item?.inBar === false ? { anchor: item.anchor, x: item.x, y: item.y, ...size(item) } : size(item));
  const split = board?.inBar === false || clock?.inBar === false;
  const result = {
    ...elements,
    scoreboard: split ? { grouped: false } : { grouped: true, ...size(board?.visible === false ? clock : board) },
    score: { ...(split ? placed(board) : {}), visible: board?.visible },
    timer: { ...(split ? placed(clock) : {}), visible: clock?.visible },
    overtime: { visible: clock?.visible },
  };
  if (split) {
    // "OVERTIME!" was part of the timer: next to it, on the side that has room.
    const timer = normalizeHudElement("timer", result.timer);
    const step = anchorFractions(timer.anchor).ay > 0.5 ? -35 : 35;
    result.overtime = { ...result.timer, anchor: timer.anchor, x: timer.x, y: timer.y + step };
  }
  return result;
}

// The layout to draw: player.hud, with the lines of the stats box shown as the renderer settings
// say (player.renderer, or anything with showNetGraph/showFPS/showInputLag/showPacketLoss). This
// is also what migrates players from before the HUD layout: they keep the classic spots and toggles.
export function resolveHudLayout(savedHud, toggles) {
  const elements = migrateHudElements(savedHud?.elements);
  const layout = {};
  for (const id of HUD_ELEMENTS) layout[id] = normalizeHudElement(id, elements[id]);
  layout.stats = setStatsToggles(layout.stats, toggles);
  return syncHudLayout(layout);
}

// What player.hud keeps of a layout: everything but the switches of the stats box, which the
// renderer settings hold, and what follows from other elements.
export function savedHudLayout(layout) {
  const elements = {};
  for (const id of HUD_ELEMENTS) {
    const item = normalizeHudElement(id, layout?.[id]);
    if (isHudGroup(id) || hudGroupOf(id) === "stats") delete item.visible;
    for (const toggle of STATS_TOGGLES) delete item[toggle];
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
  const saved = migrateHudElements(hud.elements);
  const elements = {};
  for (const known of HUD_ELEMENTS) if (known in saved) elements[known] = saved[known];
  // It always says whether the scoreboard is grouped, so it is not taken for an older HUD.
  elements.scoreboard = { grouped: DEFAULTS.scoreboard.grouped, ...elements.scoreboard };
  return { ...hud, elements: { ...elements, [id]: { ...(isObject(elements[id]) ? elements[id] : {}), ...patch } } };
}

// The element with its classic place, size and opacity, keeping what it shows.
export function resetHudElement(id, item) {
  const reset = defaultHudElement(id);
  if (id === "stats") return setStatsToggles(reset, item);
  return { ...reset, visible: item?.visible ?? reset.visible };
}

export function resetHudLayout(layout) {
  const result = {};
  for (const id of HUD_ELEMENTS) result[id] = resetHudElement(id, layout?.[id]);
  return syncHudLayout(result);
}

export function sameHudElement(a, b) {
  return Object.keys({ ...a, ...b }).every((key) => a?.[key] === b?.[key]);
}

// Boxes one under the other, from the top left of the first: { [id]: { width, height } } in order.
// The stats box's graph is under all its lines, but goes with the ping once apart: stacked, the
// parts take the room of the box without covering each other.
export function stackHudBoxes(sizes, left, top) {
  const boxes = {};
  for (const [id, { width, height }] of Object.entries(sizes)) {
    boxes[id] = { left, top, width, height };
    top += height;
  }
  return boxes;
}

// The group split into its parts: each one where its box is on a view of width x height (boxes:
// { [part]: { left, top, width, height } }; a part with no box keeps its own place), with the size
// and opacity of the group.
export function ungroupHud(layout, group, boxes, width, height) {
  const { scale, opacity } = layout[group];
  const result = { ...layout, [group]: { ...layout[group], grouped: false } };
  for (const id of HUD_GROUPS[group]) {
    const item = { ...result[id], scale, opacity };
    result[id] = boxes?.[id] ? placeHudBox(item, boxes[id], width, height) : item;
  }
  return result;
}

// The group as one again, where it was before.
export function groupHud(layout, group) {
  return { ...layout, [group]: { ...layout[group], grouped: true } };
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
// where the box is) with the offsets that keep it there. The chat leaves its dock, and stays
// anchored to the bottom.
export function placeHudBox(item, box, width, height, wanted = anchorForBox(box, width, height)) {
  const isChat = "docked" in item;
  const anchor = isChat ? bottomAnchor(wanted) : wanted;
  const { ax, ay } = anchorFractions(anchor);
  const placed = {
    ...item,
    anchor,
    x: round1(clamp(box.left + ax * box.width - ax * width, -MAX_OFFSET, MAX_OFFSET)),
    y: round1(clamp(box.top + ay * box.height - ay * height, -MAX_OFFSET, MAX_OFFSET)),
  };
  if (isChat) placed.docked = false;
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

// How an element floating over the game area is placed, as a React style: its anchor point at the
// anchor plus x, y (kept inside the area), scaled from that point.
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

// How GameStateGUI places the scoreboard (React styles):
// { grouped, free, empty, style, parts: { score, overtime, timer: { visible, style } } }.
// grouped: the top bar, placed by style (parts: only what hides); otherwise each part by its own.
// free: something is placed over the whole game area; empty: the grouped bar shows nothing.
// The classic layout gives no styles at all.
export function hudBarPlacement(layout) {
  const group = layout.scoreboard;
  const parts = {};
  for (const id of HUD_GROUPS.scoreboard) {
    const item = layout[id];
    const style = !item.visible ? HIDDEN_STYLE : group.grouped ? {} : hudFreeStyle(item);
    parts[id] = { visible: item.visible, style };
  }
  if (!group.grouped) return { grouped: false, free: true, empty: false, style: {}, parts };

  const classic = group.anchor === "top" && group.x === 0 && group.y === 0 && group.scale === 1;
  const style = classic ? {} : hudFreeStyle(group);
  if (classic && group.opacity !== 1) style.opacity = group.opacity;
  // The scoreboard keeps its gap to the timer only while the timer is there.
  if (!parts.timer.visible) parts.score.style = { ...parts.score.style, marginRight: 0 };
  return { grouped: true, free: !classic, empty: !group.visible, style, parts };
}

// How the chat goes: { free, hidden, style, opacity, scale }. style: of the chat box; opacity: of
// its contents (the box's own is the "toggle chat" key's). With the room view open (inRoomView) it
// is the classic chat: the HUD layout is the game's. height: the chat's, in px.
export function hudChatPlacement(layout, inRoomView, height) {
  const item = layout.chat;
  if (inRoomView) return { free: false, hidden: false, style: {}, opacity: 1, scale: 1 };
  let style = {};
  if (!item.docked) {
    style = hudFreeStyle(item);
    delete style.opacity;
    // Its bottom stays low enough for the whole chat to be on screen.
    style.top = style.top.replace("clamp(0px,", `clamp(${round1((Number(height) || 0) * item.scale)}px,`);
  } else if (item.scale !== 1) {
    style = { transform: `scale(${item.scale})`, transformOrigin: "50% 100%" };
  }
  return { free: !item.docked, hidden: !item.visible, style, opacity: item.opacity, scale: item.scale };
}

// The room the field leaves under it for the chat (px), for a chat box of that height.
export function hudChatPadding(item, height) {
  return item.visible && item.docked ? height * item.scale : 0;
}
