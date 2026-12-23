import test from "node:test";
import assert from "node:assert/strict";
import { FALLBACK_HZ, cleanHz, effectiveFpsLimit, parseXrandr, pickDisplay } from "../src/utils/refreshRate.js";

test("refresh rates are rounded and checked", () => {
  assert.equal(cleanHz(59.94), 60);
  assert.equal(cleanHz("143.98"), 144);
  assert.equal(cleanHz(239.76), 240);
  assert.equal(cleanHz(0), null); // EnumDisplaySettings: hardware default
  assert.equal(cleanHz(1), null);
  assert.equal(cleanHz("x"), null);
});

const XRANDR = `Screen 0: minimum 320 x 200, current 4480 x 1440, maximum 16384 x 16384
DP-1 connected primary 2560x1440+1920+0 (normal left inverted right x axis y axis) 597mm x 336mm
   2560x1440    143.97*+ 119.88    59.95
   1920x1080     60.00
HDMI-1 connected 1920x1080+0+180 (normal left inverted right x axis y axis) 527mm x 296mm
   1920x1080     60.00 +  74.97*   50.00    59.94
   1280x720      60.00
DP-2 disconnected (normal left inverted right x axis y axis)
   1024x768      60.00
VGA-1 connected (normal left inverted right x axis y axis)
   1024x768      60.00 +
`;

test("xrandr: the connected outputs in use, with their current rate", () => {
  assert.deepEqual(parseXrandr(XRANDR), [
    { primary: true, width: 2560, height: 1440, x: 1920, y: 0, hz: 144 },
    { primary: false, width: 1920, height: 1080, x: 0, y: 180, hz: 75 },
  ]);
  assert.deepEqual(parseXrandr("Can't open display"), []);
});

test("the display under the middle of the window is the one used", () => {
  const displays = parseXrandr(XRANDR);
  assert.equal(pickDisplay(displays, { x: 100, y: 300, width: 800, height: 600 }).hz, 75);
  assert.equal(pickDisplay(displays, { x: 2000, y: 100, width: 800, height: 600 }).hz, 144);
  // Middle outside every display (between them, above HDMI-1): the one it overlaps most.
  assert.equal(pickDisplay(displays, { x: 1500, y: 0, width: 900, height: 200 }).hz, 144);
  // Unknown window or far away: the primary one.
  assert.equal(pickDisplay(displays, null).hz, 144);
  assert.equal(pickDisplay(displays, { x: -9000, y: -9000, width: 10, height: 10 }).hz, 144);
  assert.equal(pickDisplay([], null), null);
});

test("the FPS limit is the monitor's rate unless the player chose a number", () => {
  assert.equal(effectiveFpsLimit({ fpsLimit: "monitor", targetFPS: 30 }, 144), 144);
  assert.equal(effectiveFpsLimit({}, 240), 240);
  assert.equal(effectiveFpsLimit({}, null), FALLBACK_HZ);
  assert.equal(effectiveFpsLimit({ fpsLimit: "custom", targetFPS: 0 }, 144), 0);
  assert.equal(effectiveFpsLimit({ fpsLimit: "custom", targetFPS: 300 }, 144), 300);
  assert.equal(effectiveFpsLimit({ fpsLimit: "custom", targetFPS: -5 }, 144), 0);
  assert.equal(effectiveFpsLimit({ fpsLimit: "unlimited", targetFPS: 300 }, 144), 0);
});
