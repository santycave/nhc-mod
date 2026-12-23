import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HUD_ELEMENTS,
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
  updateSavedHudElement,
} from '../src/features/game/hudLayout.js';

const ALL_ON = { showNetGraph: true, showFPS: true, showInputLag: true, showPacketLoss: true };

test('the default stats box is HaxBall\'s: bottom left, every line on', () => {
  const { stats } = defaultHudLayout();
  assert.deepEqual(stats, { visible: true, anchor: 'bottom-left', x: 0, y: 0, scale: 1, opacity: 1, ...ALL_ON });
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

test('the default scoreboard and timer stay in the classic bar without any style', () => {
  const layout = defaultHudLayout();
  assert.equal(layout.scoreboard.inBar, true);
  assert.equal(layout.timer.inBar, true);
  const placement = hudBarPlacement(layout);
  assert.equal(placement.free, false);
  assert.equal(placement.empty, false);
  assert.equal(placement.tall, false);
  assert.deepEqual(placement.scoreboard, { free: false, style: {} });
  assert.deepEqual(placement.timer, { free: false, style: {} });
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
      inputLag: { visible: true, anchor: 'top-left', x: 20, y: 40, scale: 1, opacity: 1, color: '#ffff00' },
      netGraph: { visible: true, anchor: 'center', x: 0, y: 0, scale: 1, opacity: 1, color: null },
      packetLoss: { visible: false, anchor: 'top-left', x: 20, y: 124, scale: 1, opacity: 1, color: null },
    },
  };
  const layout = resolveHudLayout(old, ALL_ON);
  assert.deepEqual(Object.keys(layout), HUD_ELEMENTS);
  assert.deepEqual(layout.stats, defaultHudLayout().stats);
  assert.deepEqual([layout.scoreboard.anchor, layout.scoreboard.x, layout.scoreboard.inBar], ['top-left', 12, false]);
  // Saving again drops them; so does changing one element from the settings.
  assert.deepEqual(Object.keys(savedHudLayout(layout).elements), HUD_ELEMENTS);
  const updated = updateSavedHudElement(old, 'timer', { visible: false });
  assert.deepEqual(Object.keys(updated.elements), ['scoreboard', 'timer']);
  assert.equal(updated.elements.scoreboard.x, 12);
});

test('saved data is normalized: bad values fall back to defaults, numbers are clamped', () => {
  const defaults = defaultHudLayout();
  const stats = normalizeHudElement('stats', { anchor: 'middle', x: 'a', y: 1e9, scale: 99, opacity: -1, visible: 1, showFPS: 'no' });
  assert.deepEqual(stats, { ...defaults.stats, y: MAX_OFFSET, scale: MAX_SCALE, opacity: MIN_OPACITY });
  assert.equal(normalizeHudElement('stats', { scale: 0.01 }).scale, MIN_SCALE);
  assert.equal(normalizeHudElement('stats', { x: NaN }).x, defaults.stats.x);
  assert.equal(normalizeHudElement('scoreboard', { inBar: 'yes' }).inBar, true);
  assert.equal('color' in normalizeHudElement('scoreboard', { color: '#fff' }), false);
  assert.equal('color' in normalizeHudElement('stats', { color: '#fff' }), false);
  assert.equal('inBar' in normalizeHudElement('stats', { inBar: true }), false);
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
  assert.equal('inBar' in placed, false);
  // Its anchor point is the box's bottom-right corner.
  const point = hudAnchorPoint(placed, 1920, 1080);
  assert.deepEqual([point.x, point.y], [box.left + box.width, box.top + box.height]);
  // On another screen size it keeps the same distance to that corner.
  assert.deepEqual([hudAnchorPoint(placed, 1280, 720).x, hudAnchorPoint(placed, 1280, 720).y], [1260, 680]);
  // A forced anchor still keeps the box where it is; a bar element leaves the bar.
  const centered = placeHudBox(defaultHudLayout().scoreboard, { left: 100, top: 50, width: 200, height: 35 }, 1000, 600, 'center');
  assert.deepEqual([centered.anchor, centered.x, centered.y, centered.inBar], ['center', -300, -232.5, false]);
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

test('moved scoreboard and timer get anchored styles over the game area', () => {
  const layout = defaultHudLayout();
  layout.timer = { ...layout.timer, inBar: false, anchor: 'bottom-right', x: -10, y: -20, scale: 1.5, opacity: 0.5 };
  const placement = hudBarPlacement(layout);
  assert.equal(placement.free, true);
  assert.equal(placement.empty, false);
  const style = {
    left: 'clamp(0px, calc(100% + -10px), 100%)',
    top: 'clamp(0px, calc(100% + -20px), 100%)',
    transform: 'translate(-100%, -100%) scale(1.5)',
    transformOrigin: '100% 100%',
    opacity: 0.5,
  };
  assert.deepEqual(placement.timer, { free: true, style });
  // The stats box is placed the same way.
  assert.deepEqual(hudFreeStyle({ ...defaultHudLayout().stats, anchor: 'bottom-right', x: -10, y: -20, scale: 1.5, opacity: 0.5 }), style);
  // Alone in the bar, the scoreboard drops its gap to the timer.
  assert.deepEqual(placement.scoreboard.style, { marginRight: 0 });

  layout.scoreboard = { ...layout.scoreboard, visible: false };
  const empty = hudBarPlacement(layout);
  assert.equal(empty.empty, true);
  assert.deepEqual(empty.scoreboard.style, { display: 'none' });

  const zoomed = hudBarPlacement({ ...defaultHudLayout(), scoreboard: { ...defaultHudLayout().scoreboard, scale: 2 } });
  assert.equal(zoomed.tall, true);
  assert.deepEqual(zoomed.scoreboard.style, { zoom: 2 });
});

test('the saved HUD leaves the lines of the stats box to the renderer settings', () => {
  const toggles = { showFPS: true, showInputLag: false, showNetGraph: true, showPacketLoss: false };
  const layout = resolveHudLayout(undefined, toggles);
  layout.timer = { ...layout.timer, visible: false };
  const saved = savedHudLayout(layout);
  assert.deepEqual(Object.keys(saved.elements.stats).sort(), ['anchor', 'opacity', 'scale', 'x', 'y']);
  assert.equal(saved.elements.timer.visible, false);
  assert.deepEqual(hudToggles(layout), toggles);
  assert.deepEqual(resolveHudLayout(saved, hudToggles(layout)), layout);

  const updated = updateSavedHudElement(saved, 'timer', { visible: true });
  assert.equal(updated.elements.timer.visible, true);
  assert.equal(updated.elements.timer.anchor, saved.elements.timer.anchor);
  assert.deepEqual(updateSavedHudElement(undefined, 'scoreboard', { visible: false }), { elements: { scoreboard: { visible: false } } });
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
  const layout = defaultHudLayout();
  layout.scoreboard = { ...layout.scoreboard, visible: false, anchor: 'center', scale: 2 };
  layout.timer = { ...layout.timer, inBar: false };
  layout.stats = setStatsToggles({ ...layout.stats, anchor: 'top-right', x: -4, scale: 1.5 }, { showInputLag: false });
  const reset = resetHudLayout(layout);
  assert.deepEqual(reset, {
    ...defaultHudLayout(),
    scoreboard: { ...defaultHudLayout().scoreboard, visible: false },
    stats: { ...defaultHudLayout().stats, showInputLag: false },
  });
  const allOff = setStatsToggles(layout.stats, { showNetGraph: false, showFPS: false, showPacketLoss: false });
  assert.equal(resetHudElement('stats', allOff).visible, false);
});
