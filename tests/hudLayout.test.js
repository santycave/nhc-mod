import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HUD_ELEMENTS,
  HUD_GROUPS,
  groupHud,
  hudChatPadding,
  hudChatPlacement,
  hudLayoutIds,
  migrateHudElements,
  syncHudLayout,
  ungroupHud,
  MAX_OFFSET,
  MAX_SCALE,
  MIN_OPACITY,
  MIN_SCALE,
  STATS_TOGGLES,
  anchorForBox,
  defaultHudLayout,
  hudAnchorPoint,
  hudBarPlacement,
  hudFreeStyle,
  hudToggles,
  normalizeHudElement,
  placeHudBox,
  resetHudElement,
  resetHudLayout,
  resolveHudLayout,
  savedHudLayout,
  setStatsToggles,
  snapHudBox,
  stackHudBoxes,
  updateSavedHudElement,
} from '../src/features/game/hudLayout.js';

const ALL_ON = { showNetGraph: true, showFPS: true, showInputLag: true, showPacketLoss: true };

test('the default stats box is HaxBall\'s: bottom left, every line on', () => {
  const { stats } = defaultHudLayout();
  assert.deepEqual(stats, { visible: true, grouped: true, anchor: 'bottom-left', x: 0, y: 0, scale: 1, opacity: 1, ...ALL_ON });
  assert.deepEqual(STATS_TOGGLES, ['showNetGraph', 'showFPS', 'showInputLag', 'showPacketLoss']);
  for (const [width, height] of [[1920, 1080], [1280, 720], [800, 600]]) {
    assert.deepEqual(hudAnchorPoint(stats, width, height), { x: 0, y: height, ax: 0, ay: 1 });
  }
  assert.deepEqual(hudFreeStyle(stats), {
    left: 'clamp(0px, calc(0% + 0px), 100%)',
    top: 'clamp(0px, calc(100% + 0px), 100%)',
    transform: 'translate(0%, -100%) scale(1)',
    transformOrigin: '0% 100%',
  });
});

test('the default HUD is the classic one: a grouped scoreboard with no style and a docked chat', () => {
  const layout = defaultHudLayout();
  assert.deepEqual(Object.keys(layout), HUD_ELEMENTS);
  assert.deepEqual(hudLayoutIds(layout), ['scoreboard', 'stats', 'chat']);
  const placement = hudBarPlacement(layout);
  assert.deepEqual([placement.grouped, placement.free, placement.empty], [true, false, false]);
  assert.deepEqual(placement.style, {});
  for (const id of HUD_GROUPS.scoreboard) assert.deepEqual(placement.parts[id], { visible: true, style: {} });
  assert.deepEqual(hudChatPlacement(layout, false, 200), { free: false, hidden: false, style: {}, opacity: 1, scale: 1 });
  assert.equal(hudChatPadding(layout.chat, 200), 200);
});

test('the lines of the stats box follow the renderer toggles, and the box shows while any is on', () => {
  const layout = resolveHudLayout(undefined, { showFPS: false, showInputLag: true, showNetGraph: false, showPacketLoss: false });
  assert.deepEqual(
    [layout.stats.showNetGraph, layout.stats.showFPS, layout.stats.showInputLag, layout.stats.showPacketLoss, layout.stats.visible],
    [false, false, true, false, true],
  );
  const none = resolveHudLayout(undefined, { showFPS: false, showInputLag: false, showNetGraph: false, showPacketLoss: false });
  assert.equal(none.stats.visible, false);
  assert.equal(none.scoreboard.visible, true);
  assert.deepEqual(HUD_GROUPS.stats.map((id) => none[id].visible), [false, false, false, false]);
  // Players from before packet loss had a toggle keep the others; the new one is on.
  const older = resolveHudLayout(undefined, { showFPS: false, showInputLag: false, showNetGraph: false });
  assert.equal(older.stats.showPacketLoss, true);
  assert.equal(older.stats.visible, true);
  // The toggles win over anything saved in the layout itself.
  const saved = { elements: { stats: { visible: true, showFPS: true, x: 50 } } };
  assert.equal(resolveHudLayout(saved, { showFPS: false }).stats.showFPS, false);
  assert.equal(resolveHudLayout(saved, { showFPS: false }).stats.x, 50);
  // Without toggles the defaults apply.
  assert.deepEqual(resolveHudLayout(null, null), defaultHudLayout());
  assert.deepEqual(resolveHudLayout({}, {}), defaultHudLayout());
});

test('HUDs saved before the stats box keep working: the old renderer texts are ignored', () => {
  const old = {
    elements: {
      scoreboard: { inBar: false, anchor: 'top-left', x: 12, y: 8 },
      fps: { visible: true, anchor: 'top-right', x: -20, y: 20, scale: 2, opacity: 0.5, color: '#00ff00' },
      netGraph: { visible: true, anchor: 'center', x: 0, y: 0, scale: 1, opacity: 1, color: null },
    },
  };
  const layout = resolveHudLayout(old, ALL_ON);
  assert.deepEqual(Object.keys(layout), HUD_ELEMENTS);
  assert.deepEqual(layout.stats, defaultHudLayout().stats);
  // A scoreboard out of the bar is now the ungrouped one, its goals where they were.
  assert.equal(layout.scoreboard.grouped, false);
  assert.deepEqual([layout.score.anchor, layout.score.x, layout.score.y], ['top-left', 12, 8]);
  // Saving again drops the old entries; so does changing one element from the settings.
  assert.deepEqual(Object.keys(savedHudLayout(layout).elements), HUD_ELEMENTS);
  const updated = updateSavedHudElement(old, 'timer', { visible: false });
  assert.equal('netGraph' in updated.elements, false);
  assert.equal(updated.elements.timer.visible, false);
  assert.equal(updated.elements.score.x, 12);
});

test('a scoreboard and timer in the bar become the grouped scoreboard', () => {
  const inBar = (more) => ({ visible: true, inBar: true, anchor: 'top', x: -150, y: 0, scale: 1, opacity: 1, ...more });
  const layout = resolveHudLayout({ elements: { scoreboard: inBar({ scale: 1.5, opacity: 0.5 }), timer: inBar({ visible: false }) } }, ALL_ON);
  assert.equal(layout.scoreboard.grouped, true);
  // The group does not take the offsets the old element kept for leaving the bar.
  assert.deepEqual([layout.scoreboard.anchor, layout.scoreboard.x, layout.scoreboard.scale, layout.scoreboard.opacity], ['top', 0, 1.5, 0.5]);
  assert.deepEqual(HUD_GROUPS.scoreboard.map((id) => layout[id].visible), [true, false, false]);
  // Converting is stable: what is saved now resolves to the same.
  assert.deepEqual(resolveHudLayout(savedHudLayout(layout), ALL_ON), layout);
});

test('a timer out of the bar ungroups, with its "OVERTIME!" next to it on the side with room', () => {
  const timer = { inBar: false, anchor: 'bottom-right', x: -10, y: -20, scale: 2 };
  const layout = resolveHudLayout({ elements: { timer } }, ALL_ON);
  assert.equal(layout.scoreboard.grouped, false);
  assert.deepEqual([layout.timer.anchor, layout.timer.x, layout.timer.y, layout.timer.scale], ['bottom-right', -10, -20, 2]);
  assert.deepEqual([layout.overtime.anchor, layout.overtime.x, layout.overtime.y], ['bottom-right', -10, -55]);
  assert.equal(migrateHudElements({ timer: { ...timer, anchor: 'top' } }).overtime.y, 15);
  // Older partial entries (Settings > Game view hid one) count too.
  assert.equal(resolveHudLayout({ elements: { timer: { visible: false } } }, ALL_ON).overtime.visible, false);
  // A HUD of today is left as it is.
  const today = updateSavedHudElement(undefined, 'timer', { visible: false });
  assert.equal(resolveHudLayout(today, ALL_ON).overtime.visible, true);
});

test('saved data is normalized: bad values fall back to defaults, numbers are clamped', () => {
  const defaults = defaultHudLayout();
  const stats = normalizeHudElement('stats', { anchor: 'middle', x: 'a', y: 1e9, scale: 99, opacity: -1, visible: 1, showFPS: 'no' });
  assert.deepEqual(stats, { ...defaults.stats, y: MAX_OFFSET, scale: MAX_SCALE, opacity: MIN_OPACITY });
  assert.equal(normalizeHudElement('stats', { scale: 0.01 }).scale, MIN_SCALE);
  assert.equal(normalizeHudElement('stats', { x: NaN }).x, defaults.stats.x);
  assert.equal(normalizeHudElement('scoreboard', { grouped: 'no' }).grouped, true);
  assert.equal(normalizeHudElement('chat', { docked: 0 }).docked, true);
  assert.equal(normalizeHudElement('chat', { anchor: 'top-right' }).anchor, 'bottom-right');
  assert.equal('color' in normalizeHudElement('scoreboard', { color: '#fff' }), false);
  assert.equal('color' in normalizeHudElement('stats', { color: '#fff' }), false);
  assert.equal('grouped' in normalizeHudElement('timer', { grouped: false }), false);
  assert.equal('showFPS' in normalizeHudElement('timer', { showFPS: true }), false);
  assert.deepEqual(normalizeHudElement('timer', 'nonsense'), defaults.timer);
  const layout = resolveHudLayout({ elements: [1, 2] }, {});
  assert.deepEqual(layout, defaults);
  assert.deepEqual(Object.keys(resolveHudLayout({ elements: { foo: {} } }, {})), HUD_ELEMENTS);
});

test('anchors place elements from their corner, side or center on any canvas size', () => {
  const item = (anchor, x = 0, y = 0) => ({ anchor, x, y });
  for (const [width, height] of [[1920, 1080], [1280, 720], [360, 640]]) {
    assert.deepEqual(hudAnchorPoint(item('top-left', 20, 20), width, height), { x: 20, y: 20, ax: 0, ay: 0 });
    assert.deepEqual(hudAnchorPoint(item('top-right', -20, 20), width, height), { x: width - 20, y: 20, ax: 1, ay: 0 });
    assert.deepEqual(hudAnchorPoint(item('bottom', 0, -10), width, height), { x: width / 2, y: height - 10, ax: 0.5, ay: 1 });
    assert.deepEqual(hudAnchorPoint(item('center', 5, -5), width, height), { x: width / 2 + 5, y: height / 2 - 5, ax: 0.5, ay: 0.5 });
    assert.deepEqual(hudAnchorPoint(item('right'), width, height), { x: width, y: height / 2, ax: 1, ay: 0.5 });
  }
  // A layout made on a bigger screen stays on a smaller one.
  assert.deepEqual(hudAnchorPoint(item('top-left', 1500, -30), 1280, 720), { x: 1280, y: 0, ax: 0, ay: 0 });
});

test('placing a dragged box picks the anchor of its third of the view and keeps it in place', () => {
  const box = { left: 1800, top: 1000, width: 100, height: 40 };
  assert.equal(anchorForBox(box, 1920, 1080), 'bottom-right');
  assert.equal(anchorForBox({ left: 900, top: 10, width: 120, height: 30 }, 1920, 1080), 'top');
  const placed = placeHudBox(defaultHudLayout().stats, box, 1920, 1080);
  assert.equal(placed.anchor, 'bottom-right');
  assert.deepEqual([placed.x, placed.y], [-20, -40]);
  assert.equal('docked' in placed, false);
  // Its anchor point is the box's bottom-right corner.
  const point = hudAnchorPoint(placed, 1920, 1080);
  assert.deepEqual([point.x, point.y], [box.left + box.width, box.top + box.height]);
  // On another screen size it keeps the same distance to that corner.
  assert.deepEqual([hudAnchorPoint(placed, 1280, 720).x, hudAnchorPoint(placed, 1280, 720).y], [1260, 680]);
  // A forced anchor still keeps the box where it is.
  const centered = placeHudBox(defaultHudLayout().scoreboard, { left: 100, top: 50, width: 200, height: 35 }, 1000, 600, 'center');
  assert.deepEqual([centered.anchor, centered.x, centered.y], ['center', -300, -232.5]);
  // The chat leaves its dock and stays anchored to the bottom.
  const chat = placeHudBox(defaultHudLayout().chat, { left: 10, top: 20, width: 400, height: 200 }, 1000, 600);
  assert.deepEqual([chat.docked, chat.anchor, chat.x, chat.y], [false, 'bottom-left', 10, -380]);
});

test('snapping lines a box up with the view and the other boxes', () => {
  const box = { left: 4, top: 293, width: 100, height: 20 };
  assert.deepEqual(snapHudBox(box, 1000, 600), { left: 0, top: 290, guideX: 0, guideY: 300 });
  const centered = snapHudBox({ left: 447, top: 100, width: 100, height: 20 }, 1000, 600);
  assert.deepEqual([centered.left, centered.guideX], [450, 500]);
  const other = { left: 200, top: 50, width: 80, height: 20 };
  const aligned = snapHudBox({ left: 203, top: 180, width: 60, height: 20 }, 1000, 600, [other]);
  assert.deepEqual([aligned.left, aligned.guideX, aligned.guideY], [200, 200, null]);
  assert.deepEqual(snapHudBox({ left: 120, top: 120, width: 10, height: 10 }, 1000, 600), { left: 120, top: 120, guideX: null, guideY: null });
});

test('a moved or ungrouped scoreboard gets anchored styles over the game area', () => {
  const moved = { anchor: 'bottom-right', x: -10, y: -20, scale: 1.5, opacity: 0.5 };
  const style = {
    left: 'clamp(0px, calc(100% + -10px), 100%)',
    top: 'clamp(0px, calc(100% + -20px), 100%)',
    transform: 'translate(-100%, -100%) scale(1.5)',
    transformOrigin: '100% 100%',
    opacity: 0.5,
  };
  const layout = defaultHudLayout();
  layout.scoreboard = { ...layout.scoreboard, ...moved };
  const grouped = hudBarPlacement(layout);
  assert.deepEqual([grouped.grouped, grouped.free, grouped.style], [true, true, style]);
  // The stats box is placed the same way.
  assert.deepEqual(hudFreeStyle({ ...layout.stats, ...moved }), style);
  // In its place with less opacity, the bar is not moved.
  const faded = hudBarPlacement({ ...defaultHudLayout(), scoreboard: { ...defaultHudLayout().scoreboard, opacity: 0.4 } });
  assert.deepEqual([faded.free, faded.style], [false, { opacity: 0.4 }]);

  layout.scoreboard = { ...layout.scoreboard, grouped: false };
  layout.timer = { ...layout.timer, ...moved };
  layout.score = { ...layout.score, visible: false };
  const split = hudBarPlacement(syncHudLayout(layout));
  assert.deepEqual([split.grouped, split.free], [false, true]);
  assert.deepEqual(split.parts.timer, { visible: true, style });
  assert.deepEqual(split.parts.score.style, { display: 'none' });
});

test('hiding parts of the grouped bar', () => {
  const hide = (...ids) => {
    const layout = defaultHudLayout();
    for (const id of ids) layout[id] = { ...layout[id], visible: false };
    return hudBarPlacement(syncHudLayout(layout));
  };
  // Without the timer the goals drop their gap to it.
  assert.deepEqual(hide('timer').parts.score.style, { marginRight: 0 });
  assert.deepEqual(hide('overtime').parts.score.style, {});
  assert.equal(hide('score', 'timer').empty, false);
  assert.equal(hide('score', 'overtime', 'timer').empty, true);
});

test('ungrouping leaves each part where it was, with the size of the group; grouping brings it back', () => {
  const layout = defaultHudLayout();
  layout.scoreboard = { ...layout.scoreboard, anchor: 'bottom', y: -40, scale: 2, opacity: 0.5 };
  const boxes = {
    score: { left: 100, top: 10, width: 130, height: 25 },
    timer: { left: 600, top: 10, width: 70, height: 25 },
  };
  const split = syncHudLayout(ungroupHud(layout, 'scoreboard', boxes, 1000, 600));
  assert.deepEqual(hudLayoutIds(split), [...HUD_GROUPS.scoreboard, 'stats', 'chat']);
  for (const id of ['score', 'timer']) {
    const point = hudAnchorPoint(split[id], 1000, 600);
    assert.equal(point.x - point.ax * boxes[id].width, boxes[id].left);
    assert.equal(point.y - point.ay * boxes[id].height, boxes[id].top);
  }
  // A part with no box keeps its place.
  assert.equal(split.overtime.y, defaultHudLayout().overtime.y);
  for (const id of HUD_GROUPS.scoreboard) assert.deepEqual([split[id].scale, split[id].opacity], [2, 0.5]);
  assert.deepEqual(groupHud(split, 'scoreboard').scoreboard, layout.scoreboard);

  const stats = ungroupHud(defaultHudLayout(), 'stats', {}, 1000, 600);
  assert.deepEqual(hudLayoutIds(stats), ['scoreboard', ...HUD_GROUPS.stats, 'chat']);
  assert.deepEqual(resolveHudLayout(savedHudLayout(stats), ALL_ON), stats);
});

test('the parts of the stats box are stacked so the graph of the ping covers none', () => {
  const boxes = stackHudBoxes({ ping: { width: 110, height: 85 }, fps: { width: 110, height: 21 }, packetLoss: { width: 110, height: 21 } }, 8, 500);
  assert.deepEqual(Object.values(boxes).map((box) => [box.left, box.top]), [[8, 500], [8, 585], [8, 606]]);
  assert.deepEqual(stackHudBoxes({}, 0, 0), {});
});

test('the chat: scaled in its dock, floating out of it, classic while the room view is open', () => {
  const chat = (patch) => ({ ...defaultHudLayout(), chat: { ...defaultHudLayout().chat, ...patch } });
  const docked = hudChatPlacement(chat({ scale: 1.5 }), false, 200);
  assert.deepEqual([docked.free, docked.style.transform], [false, 'scale(1.5)']);
  assert.equal(hudChatPadding(chat({ scale: 1.5 }).chat, 200), 300);

  const layout = chat({ docked: false, anchor: 'bottom-left', x: 8, y: -300, scale: 2, opacity: 0.5 });
  const free = hudChatPlacement(layout, false, 150);
  assert.deepEqual([free.free, free.opacity, free.scale, 'opacity' in free.style], [true, 0.5, 2, false]);
  // Its bottom never goes higher than its own height, so it stays on a smaller screen.
  assert.equal(free.style.top, 'clamp(300px, calc(100% + -300px), 100%)');
  assert.equal(hudChatPadding(layout.chat, 150), 0);
  assert.equal(hudChatPadding(chat({ visible: false }).chat, 150), 0);
  assert.equal(hudChatPlacement(chat({ visible: false }), false, 150).hidden, true);
  assert.deepEqual(hudChatPlacement(layout, true, 150), { free: false, hidden: false, style: {}, opacity: 1, scale: 1 });
});

test('the saved HUD leaves the lines of the stats box to the renderer settings', () => {
  const toggles = { showFPS: true, showInputLag: false, showNetGraph: true, showPacketLoss: false };
  const layout = resolveHudLayout(undefined, toggles);
  layout.timer = { ...layout.timer, visible: false };
  const saved = savedHudLayout(layout);
  assert.deepEqual(Object.keys(saved.elements.stats).sort(), ['anchor', 'grouped', 'opacity', 'scale', 'x', 'y']);
  assert.equal('visible' in saved.elements.fps, false);
  assert.equal('visible' in saved.elements.scoreboard, false);
  assert.equal(saved.elements.timer.visible, false);
  assert.deepEqual(hudToggles(layout), toggles);
  assert.deepEqual(resolveHudLayout(saved, hudToggles(layout)), layout);

  const updated = updateSavedHudElement(saved, 'timer', { visible: true });
  assert.equal(updated.elements.timer.visible, true);
  assert.equal(updated.elements.timer.anchor, saved.elements.timer.anchor);
  assert.deepEqual(updateSavedHudElement(undefined, 'score', { visible: false }), { elements: { scoreboard: { grouped: true }, score: { visible: false } } });
});

test('switching the lines of the stats box shows or hides the box', () => {
  const { stats } = defaultHudLayout();
  const fpsOnly = setStatsToggles(stats, { showNetGraph: false, showInputLag: false, showPacketLoss: false });
  assert.deepEqual([fpsOnly.showFPS, fpsOnly.visible], [true, true]);
  const none = setStatsToggles(fpsOnly, { showFPS: false, showNetGraph: 'yes' });
  assert.deepEqual([none.showFPS, none.showNetGraph, none.visible], [false, false, false]);
  assert.equal(setStatsToggles(none, { showPacketLoss: true }).visible, true);
});

test('reset all restores the classic layout but keeps what is shown', () => {
  let layout = defaultHudLayout();
  layout.scoreboard = { ...layout.scoreboard, grouped: false, anchor: 'center', scale: 2 };
  layout.score = { ...layout.score, visible: false };
  layout.chat = { ...layout.chat, docked: false, x: 40 };
  layout.stats = setStatsToggles({ ...layout.stats, grouped: false, anchor: 'top-right', x: -4, scale: 1.5 }, { showInputLag: false });
  layout = syncHudLayout(layout);
  const expected = defaultHudLayout();
  expected.score = { ...expected.score, visible: false };
  expected.stats = { ...expected.stats, showInputLag: false };
  assert.deepEqual(resetHudLayout(layout), syncHudLayout(expected));
  const allOff = setStatsToggles(layout.stats, { showNetGraph: false, showFPS: false, showPacketLoss: false });
  assert.equal(resetHudElement('stats', allOff).visible, false);
});
