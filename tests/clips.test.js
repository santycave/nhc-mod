import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createClipRecorder, FPS } from '../src/features/clips/clipRecorder.js';
import { clipFileName, createClipStore, formatFileSize, uniqueFileName } from '../src/features/clips/clipFiles.js';
import {
  CLIP_DEFAULTS, isTypingTarget, legacyPluginActive, needsBuffer, normalizeClipSettings,
} from '../src/features/clips/clipSettings.js';

const require = createRequire(import.meta.url);
const API = require('node-haxball')();
const { Room, Replay } = API;

const discs = (state) => state.gameState.physicsState.discs.map((d) => [d.pos.x, d.pos.y]);

// Plays a replay in a fresh sandbox and returns the final disc positions.
function playReplay(bytes) {
  const data = Replay.readAll(bytes);
  const sb = Room.sandbox({}, {});
  sb.setSimulationSpeed(0);
  sb.useSnapshot(data.roomData);
  let i = 0;
  for (let f = 0; f < data.totalFrames; f++) {
    while (i < data.events.length && data.events[i].frameNo <= f) sb.applyEvent(data.events[i++]);
    sb.runSteps(1);
  }
  const result = { frames: data.totalFrames, discs: discs(sb.state) };
  sb.destroy();
  return result;
}

const maxError = (a, b) => Math.max(...a.flatMap((p, k) => [Math.abs(p[0] - b[k][0]), Math.abs(p[1] - b[k][1])]));

// Runs the sandbox in fast motion, calling onTick(frame) about every 2ms, until it returns true.
function runUntil(sb, onTick) {
  return new Promise((resolve, reject) => {
    const iv = setInterval(() => {
      try {
        if (onTick(sb.currentFrameNo)) {
          clearInterval(iv);
          resolve();
        }
      } catch (e) {
        clearInterval(iv);
        reject(e);
      }
    }, 2);
  });
}

// Runs the sandbox at `speed` for `frames` more frames, calling onTick like game ticks would
// (only less often: about every 2ms, or the system's timer resolution).
async function run(sb, frames, onTick, speed = 30) {
  const until = sb.currentFrameNo + frames;
  sb.setSimulationSpeed(speed);
  await runUntil(sb, (frame) => {
    onTick?.(frame);
    return frame >= until;
  });
  sb.setSimulationSpeed(0);
}

// A sandbox with a running game and `players` players (one per team).
function sandbox(players = 1) {
  const sb = Room.sandbox({}, {});
  sb.playerJoin(1, 'a', 'tr', '', 'c1', 'x');
  sb.setPlayerTeam(1, 1, 0);
  if (players > 1) {
    sb.playerJoin(2, 'b', 'tr', '', 'c2', 'y');
    sb.setPlayerTeam(2, 2, 0);
  }
  sb.startGame(0);
  return sb;
}

function random(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

test('clips and the Rec button replay exactly what happened, then the room gets its recorder back', async () => {
  const rnd = random(3);
  const sb = sandbox(2);
  try {
    const originalStart = sb.startRecording;
    const recorder = createClipRecorder(sb, Replay, { seconds: 5 }); // 300 frames
    assert.equal(recorder.start(), true);
    assert.equal(recorder.isActive(), true);
    assert.equal(sb.isRecording(), false, 'the background buffer is not a manual recording');

    sb.setSimulationSpeed(30);
    let manualStart = null;
    await runUntil(sb, (frame) => {
      if (rnd() < 0.5) sb.playerInput((rnd() * 32) | 0, 1 + ((rnd() * 2) | 0));
      recorder.tick();
      if (manualStart == null && frame >= 200) {
        assert.equal(sb.startRecording(), true);
        assert.equal(sb.startRecording(), false, 'only one manual recording at a time');
        manualStart = sb.currentFrameNo;
      }
      return frame >= 1300;
    });
    sb.setSimulationSpeed(0);
    const live = discs(sb.state);
    const endFrame = sb.currentFrameNo;

    assert.equal(sb.isRecording(), true);
    const manual = playReplay(sb.stopRecording());
    assert.equal(sb.isRecording(), false);
    assert.equal(manual.frames, endFrame - manualStart);
    assert.equal(maxError(manual.discs, live), 0, 'the manual recording ends in the live state');

    const clip = playReplay(recorder.buildClip());
    assert.equal(clip.frames, 300);
    assert.equal(maxError(clip.discs, live), 0, 'the clip ends in the live state');

    assert.equal(recorder.stop(), true);
    assert.equal(sb.startRecording, originalStart, 'the original recorder is restored');
    assert.equal(sb.isRecording(), false);
    assert.equal(recorder.isActive(), false);
    assert.equal(recorder.buildClip(), null);
    assert.equal(sb.startRecording(), true, 'the room records on its own again');
    assert.ok(sb.stopRecording());
  } finally {
    sb.destroy();
  }
});

test('the buffer keeps only what the clip length needs, and follows a new length', async () => {
  const sb = sandbox();
  try {
    const recorder = createClipRecorder(sb, Replay, { seconds: 5 });
    recorder.start();
    sb.setSimulationSpeed(30);
    let maxSegments = 0;
    await runUntil(sb, (frame) => {
      recorder.tick();
      maxSegments = Math.max(maxSegments, recorder.bufferInfo().segments);
      return frame >= 2000;
    });
    sb.setSimulationSpeed(0);
    assert.ok(maxSegments <= 2, `${maxSegments} segments kept`);
    const kept = sb.currentFrameNo - recorder.bufferInfo().fromFrame;
    assert.ok(kept >= 5 * FPS && kept <= 2 * 5 * FPS + 60, `${kept} frames kept`);

    recorder.configure({ seconds: 2 });
    assert.equal(Replay.readAll(recorder.buildClip()).totalFrames, 2 * FPS);
    await run(sb, 3 * FPS, () => recorder.tick());
    const keptNow = sb.currentFrameNo - recorder.bufferInfo().fromFrame;
    assert.ok(keptNow <= 2 * 2 * FPS + 40, `a shorter length frees memory (${keptNow} frames kept)`);
    assert.equal(Replay.readAll(recorder.buildClip(1)).totalFrames, FPS, 'a length can be asked per clip');
    recorder.destroy();
  } finally {
    sb.destroy();
  }
});

test('a recording started before the buffer is kept as the start of the manual recording', async () => {
  const sb = sandbox();
  try {
    sb.setSimulationSpeed(30);
    await runUntil(sb, (frame) => frame >= 20);
    sb.startRecording();
    const startedAt = sb.currentFrameNo;
    await runUntil(sb, (frame) => frame >= 150);

    const recorder = createClipRecorder(sb, Replay);
    recorder.start();
    assert.equal(sb.isRecording(), true);
    await runUntil(sb, (frame) => frame >= 300);
    sb.setSimulationSpeed(0);
    const live = discs(sb.state);
    const result = playReplay(sb.stopRecording());
    assert.ok(Math.abs(result.frames - (sb.currentFrameNo - startedAt)) <= 1, `${result.frames} frames`);
    assert.equal(maxError(result.discs, live), 0);
    recorder.destroy();
  } finally {
    sb.destroy();
  }
});

test('clips taken during a Rec recording do not damage the recording', async () => {
  const rnd = random(11);
  const sb = sandbox(2);
  try {
    const recorder = createClipRecorder(sb, Replay, { seconds: 5 }); // rotates many times during the recording
    recorder.start();

    sb.setSimulationSpeed(30);
    let recStart = null;
    const clipFrames = [];
    await runUntil(sb, (frame) => {
      if (rnd() < 0.5) sb.playerInput((rnd() * 32) | 0, 1 + ((rnd() * 2) | 0));
      recorder.tick();
      if (recStart == null && frame >= 100) {
        sb.startRecording();
        recStart = sb.currentFrameNo;
      }
      // The hotkey several times while recording, including twice in a row and right after starting
      const at = [recStart + 1, 400, 401, 900, 1500].find((f) => recStart != null && frame >= f && !clipFrames.includes(f));
      if (at != null) {
        clipFrames.push(at);
        const clip = Replay.readAll(recorder.buildClip());
        assert.ok(clip.totalFrames > 0 && clip.totalFrames <= 300, `clip at ${frame}: ${clip.totalFrames} frames`);
        assert.equal(sb.isRecording(), true, 'Rec is still on after a clip');
      }
      return frame >= 1800;
    });
    sb.setSimulationSpeed(0);
    const live = discs(sb.state);
    assert.equal(clipFrames.length, 5);

    const lastClip = playReplay(recorder.buildClip());
    assert.equal(maxError(lastClip.discs, live), 0);

    const recording = playReplay(sb.stopRecording());
    assert.equal(recording.frames, sb.currentFrameNo - recStart, 'the whole recording is there');
    assert.equal(maxError(recording.discs, live), 0, 'and it replays exactly');
    recorder.destroy();
  } finally {
    sb.destroy();
  }
});

test('goal clips are due goalDelay seconds after the goal and end there', async () => {
  const sb = sandbox();
  try {
    const due = [];
    let clip = null;
    const recorder = createClipRecorder(sb, Replay, {
      seconds: 3,
      goalDelay: 1,
      autoGoal: true,
      onGoalClip: (goalFrame) => {
        due.push({ goalFrame, at: sb.currentFrameNo });
        clip = Replay.readAll(recorder.buildClip());
      },
    });
    recorder.start();
    // Slow enough that ticks come every few frames, to measure when the clip is due.
    await run(sb, 250, () => recorder.tick(), 5);
    const goalFrame = sb.currentFrameNo;
    recorder.onGoal();
    await run(sb, 200, () => recorder.tick(), 5);
    assert.equal(due.length, 1, 'one clip per goal');
    assert.equal(due[0].goalFrame, goalFrame);
    assert.ok(due[0].at >= goalFrame + FPS && due[0].at <= goalFrame + FPS + 20, `due at ${due[0].at}, goal at ${goalFrame}`);
    assert.equal(clip.totalFrames, 3 * FPS, 'the clip has the configured length, ending after the delay');

    // Turned off: goals are ignored, and one pending is dropped.
    recorder.onGoal();
    recorder.configure({ autoGoal: false });
    recorder.onGoal();
    await run(sb, 2 * FPS, () => recorder.tick());
    assert.equal(due.length, 1);
    recorder.configure({ autoGoal: true, goalDelay: 0 });
    recorder.onGoal();
    recorder.tick();
    assert.equal(due.length, 2, 'without a delay it is due on the next tick');
    recorder.destroy();
  } finally {
    sb.destroy();
  }
});

test('a goal clip still waiting when the game stops is saved then, with the goal in it', async () => {
  const sb = sandbox();
  try {
    const due = [];
    const recorder = createClipRecorder(sb, Replay, {
      seconds: 3,
      goalDelay: 10,
      autoGoal: true,
      onGoalClip: (goalFrame) => due.push({ goalFrame, at: sb.currentFrameNo, clip: Replay.readAll(recorder.buildClip()) }),
    });
    recorder.start();
    await run(sb, 250, () => recorder.tick());
    const goalFrame = sb.currentFrameNo;
    recorder.onGoal();
    await run(sb, 60, () => recorder.tick());
    assert.equal(due.length, 0, 'not due yet');
    const stopFrame = sb.currentFrameNo;
    recorder.flushGoal();
    assert.equal(due.length, 1);
    assert.equal(due[0].goalFrame, goalFrame);
    assert.equal(due[0].at, stopFrame, 'saved right away');
    assert.ok(stopFrame - goalFrame < due[0].clip.totalFrames, 'the clip reaches back to the goal');
    recorder.flushGoal();
    recorder.tick();
    assert.equal(due.length, 1, 'only once');
    recorder.destroy();
  } finally {
    sb.destroy();
  }
});

test('stopping while Rec is on waits for the recording, which stays complete', async () => {
  const sb = sandbox();
  try {
    const originalStop = sb.stopRecording;
    const recorder = createClipRecorder(sb, Replay, { seconds: 5, autoGoal: true });
    recorder.start();
    sb.setSimulationSpeed(30);
    await runUntil(sb, (frame) => frame >= 60);
    sb.startRecording();
    const recStart = sb.currentFrameNo;
    assert.equal(recorder.stop(), false, 'the recorder is kept until Rec stops');
    assert.equal(recorder.isActive(), false, 'no more clips meanwhile');
    assert.equal(recorder.isHolding(), true);
    await runUntil(sb, (frame) => {
      recorder.tick();
      return frame >= 500;
    });
    sb.setSimulationSpeed(0);
    const recording = playReplay(sb.stopRecording());
    assert.equal(recording.frames, sb.currentFrameNo - recStart);
    assert.equal(recorder.isHolding(), false, 'then it is given back');
    assert.equal(sb.stopRecording, originalStop);

    // Asking for clips again before Rec stops cancels giving it back.
    recorder.start();
    sb.startRecording();
    recorder.stop();
    assert.equal(recorder.start(), true);
    assert.equal(recorder.isActive(), true);
    const from = sb.currentFrameNo;
    await run(sb, 30, () => recorder.tick());
    assert.equal(Replay.readAll(sb.stopRecording()).totalFrames, sb.currentFrameNo - from);
    assert.equal(recorder.isActive(), true);
    recorder.destroy();
    assert.equal(sb.stopRecording, originalStop);
  } finally {
    sb.destroy();
  }
});

test('a method wrapped by someone else after the buffer started is not taken from them', async () => {
  const sb = sandbox();
  try {
    const recorder = createClipRecorder(sb, Replay);
    recorder.start();
    // e.g. an old plugin that also wraps the recorder
    const below = sb.startRecording;
    const theirs = function () {
      return below.call(sb);
    };
    sb.startRecording = theirs;
    recorder.destroy();
    assert.equal(sb.startRecording, theirs);
    assert.equal(sb.startRecording(), true, 'the buffer\'s method now calls the room\'s own one');
    assert.equal(sb.isRecording(), true);
    assert.ok(sb.stopRecording());
  } finally {
    sb.destroy();
  }
});

test('the buffer refuses a room without a usable recorder', () => {
  const room = { currentFrameNo: 0, startRecording: () => false, stopRecording: () => null, isRecording: () => false };
  const start = room.startRecording;
  const recorder = createClipRecorder(room, Replay);
  const error = console.error;
  console.error = () => {};
  try {
    assert.equal(recorder.start(), false);
  } finally {
    console.error = error;
  }
  assert.equal(recorder.isHolding(), false);
  assert.equal(room.startRecording, start, 'the room is left as it was');
  assert.equal(createClipRecorder({ currentFrameNo: 0 }, Replay).start(), false);
});

test('clip files are named by date, never overwrite each other, and sizes read well', () => {
  const date = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(clipFileName('Clip', date), 'Clip-2026-01-02-03h04m05s.hbr2');
  assert.equal(clipFileName('Goal', date), 'Goal-2026-01-02-03h04m05s.hbr2');
  const taken = new Set(['a.hbr2', 'a (2).hbr2']);
  assert.equal(uniqueFileName('a.hbr2', (n) => taken.has(n)), 'a (3).hbr2');
  assert.equal(uniqueFileName('b.hbr2', (n) => taken.has(n)), 'b.hbr2');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2 KB');
  assert.equal(formatFileSize(3 * 1024 * 1024), '3.0 MB');
});

test('the clip store saves, lists newest first, reads and deletes clips in its folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  try {
    const store = createClipStore({ fs, path, os: { homedir: () => home } });
    assert.equal(store.hasFolder, true);
    assert.equal(store.folderOf(''), path.join(home, 'Documents', 'NHCmod Clips'));
    assert.equal(store.folderOf('  '), path.join(home, 'Documents', 'NHCmod Clips'));
    assert.equal(store.folderOf(dir), dir);
    assert.deepEqual(store.list(''), [], 'no folder yet: no clips');

    const sb = sandbox();
    let first, second;
    try {
      const recorder = createClipRecorder(sb, Replay);
      recorder.start();
      sb.setSimulationSpeed(30);
      await runUntil(sb, (frame) => frame >= 120);
      sb.setSimulationSpeed(0);
      first = store.save(recorder.buildClip(), 'Clip', dir);
      second = store.save(recorder.buildClip(), 'Clip', dir);
      recorder.destroy();
    } finally {
      sb.destroy();
    }
    assert.match(first.name, /^Clip-\d{4}-\d{2}-\d{2}-\d{2}h\d{2}m\d{2}s( \(\d\))?\.hbr2$/);
    assert.notEqual(first.name, second.name);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a clip');
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(first.path, old, old);

    const listed = store.list(dir);
    assert.deepEqual(listed.map((c) => c.name), [second.name, first.name]);
    assert.ok(listed[0].size > 0);
    assert.ok(Replay.readAll(store.read(listed[1].path)).totalFrames > 0, 'a readable replay');
    assert.ok(store.read(listed[1].path) instanceof Uint8Array);

    store.remove(first.path);
    assert.deepEqual(store.list(dir).map((c) => c.name), [second.name]);

    store.save(new Uint8Array([1, 2, 3]), 'Goal', '');
    assert.equal(store.list('').length, 1, 'an empty folder setting uses Documents/NHCmod Clips');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('clip settings are always complete and within range', () => {
  assert.deepEqual(normalizeClipSettings(undefined), { ...CLIP_DEFAULTS, hotkey: ['F8'] });
  assert.deepEqual(normalizeClipSettings({ enabled: 1, seconds: 500, goalDelay: -3, hotkey: 'KeyC', folder: '  C:\\x  ' }), {
    enabled: true, autoGoal: false, seconds: 120, goalDelay: 0, hotkey: ['KeyC'], folder: 'C:\\x',
  });
  assert.equal(normalizeClipSettings({ seconds: 'abc' }).seconds, CLIP_DEFAULTS.seconds);
  assert.equal(normalizeClipSettings({ seconds: 1 }).seconds, 5);
  assert.deepEqual(normalizeClipSettings({ hotkey: [] }).hotkey, [], 'no hotkey is a valid choice');
  assert.deepEqual(normalizeClipSettings({ hotkey: 5 }).hotkey, ['F8']);
  assert.equal(needsBuffer({ enabled: false, autoGoal: false }), false);
  assert.equal(needsBuffer({ enabled: false, autoGoal: true }), true, 'goal clips need the buffer too');
  assert.equal(needsBuffer({ enabled: true, autoGoal: false }), true);
});

test('typing targets and the old clips plugin are recognized', () => {
  assert.equal(isTypingTarget({ tagName: 'INPUT' }), true);
  assert.equal(isTypingTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: 'CANVAS' }), false);
  assert.equal(isTypingTarget(null), false);
  assert.equal(legacyPluginActive({ pluginsMap: { clips: { active: true } } }), true);
  assert.equal(legacyPluginActive({ pluginsMap: { clips: { active: false } } }), false);
  assert.equal(legacyPluginActive({}), false);
  assert.equal(legacyPluginActive(null), false);
});
