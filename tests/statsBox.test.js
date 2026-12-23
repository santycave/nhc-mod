import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GRAPH,
  NET_SAMPLES,
  createFpsCounter,
  createInputLagMeter,
  createSampleWindow,
  formatInputLag,
  graphColumns,
  lossPercent,
  pingValues,
} from '../src/features/game/statsBox.js';

test('the ping line shows the room median and max in whole ms, as HaxBall does', () => {
  assert.deepEqual(pingValues(35.8, 48.2), { average: 35, max: 48 });
  assert.deepEqual(pingValues(0.4, 5), { average: 0, max: 5 });
  assert.deepEqual(pingValues(NaN, undefined), { average: 0, max: 0 });
});

test('packet loss is the share of pings with no answer, in whole percents', () => {
  assert.equal(lossPercent([]), 0);
  assert.equal(lossPercent([30, 31, 29]), 0);
  assert.equal(lossPercent([30, -1, 29, 31]), 25);
  assert.equal(lossPercent([-1, -1]), 100);
  // One lost in the graph's 32: 3.1% -> 3.
  const samples = Array.from({ length: NET_SAMPLES }, (_, i) => (i === 7 ? -1 : 40));
  assert.equal(lossPercent(samples), 3);
});

test('the sample window keeps the last ones, oldest first', () => {
  const window = createSampleWindow(3);
  for (const value of [1, 2, 3, 4, 5]) window.push(value);
  assert.deepEqual(window.values, [3, 4, 5]);
  window.clear();
  assert.deepEqual(window.values, []);
});

test('the graph puts the newest ping at the right, scaled as HaxBall does', () => {
  assert.deepEqual(GRAPH, { columns: 32, height: 64, maxMs: 400, lostMs: 150 });
  const columns = graphColumns([100, -1, 400, 900, 0, 5]);
  assert.deepEqual(columns.map((c) => c.x), [26, 27, 28, 29, 30, 31]);
  assert.deepEqual(columns.map((c) => c.height), [16, 24, 64, 64, 0, 0.8]); // 900 ms: full height
  assert.deepEqual(columns.map((c) => c.lost), [false, true, false, false, false, false]);
  // More pings than columns: only the last 32, from the left edge.
  const many = graphColumns(Array.from({ length: 40 }, (_, i) => i));
  assert.equal(many.length, 32);
  assert.deepEqual([many[0].x, many[0].height], [0, (8 * 64) / 400]);
  assert.deepEqual(many.at(-1).x, 31);
  assert.deepEqual(graphColumns([]), []);
});

test('input lag shows one decimal under 10 ms and whole ms above', () => {
  assert.equal(formatInputLag(4.24), '4.2');
  assert.equal(formatInputLag(0), '0.0');
  assert.equal(formatInputLag(9.94), '9.9');
  assert.equal(formatInputLag(9.96), '10');
  assert.equal(formatInputLag(12.6), '13');
  assert.equal(formatInputLag(-3), '0.0');
});

test('the input lag is the average of the last 10 inputs, given once per new input batch', () => {
  const meter = createInputLagMeter();
  assert.equal(meter.take(), null);
  meter.add(4);
  meter.add(6);
  assert.equal(meter.take(), 5);
  assert.equal(meter.take(), null); // nothing new since
  for (let i = 0; i < 10; i++) meter.add(10);
  meter.add(21); // the oldest of 11 drops out
  assert.equal(meter.take(), 11.1);
  meter.reset();
  assert.equal(meter.take(), null);
});

test('frames are counted over a second', () => {
  const counter = createFpsCounter();
  assert.equal(counter.frame(0), null);
  let fps = null;
  for (let t = 1000 / 60, i = 0; fps === null && i < 200; t += 1000 / 60, i++) fps = counter.frame(t);
  assert.equal(fps, 60);
  // A second without frames (no game, hidden window) starts again instead of reading low.
  assert.equal(counter.frame(5000), null);
  let next = null;
  for (let t = 5000 + 1000 / 144; next === null; t += 1000 / 144) next = counter.frame(t);
  assert.equal(next, 144);
});
