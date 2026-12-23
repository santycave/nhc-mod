import test from 'node:test';
import assert from 'node:assert/strict';
import playerDefaultValues from '../src/hooks/PlayerDataDefaultValues.js';
import {
  SOUND_NAMES, announcementSound, chatMessageSound, clampVolume, effectiveVolume, isSoundRef, mentionsPlayer,
  normalizeSoundSettings, soundGains, withMasterChange, withSoundChange,
} from '../src/features/audio/soundSettings.js';
import { MAX_SOUND_BYTES, checkSoundFile, sniffAudioType } from '../src/features/audio/soundStore.js';
import {
  CHEER_END, CROWD_GOAL, CROWD_NEAR, CROWD_SILENT, CUTOFF_MAX, CUTOFF_MIN, GOAL_TICKS, RATE_MAX, ballDanger,
  crowdCutoff, crowdRate, crowdTarget, dangerAt, goalCheer, segmentDistance, stepCrowd,
} from '../src/features/audio/crowd.js';

const REF = 'sound:' + 'ab'.repeat(32);
// The settings an older version saved, merged with today's defaults as useLocalStorageState does.
const legacy = (saved) => ({ ...structuredClone(playerDefaultValues.sound), ...saved });

test('the defaults are complete settings: every sound on, at full volume, with its default file', () => {
  const s = normalizeSoundSettings(playerDefaultValues.sound);
  assert.equal(s.main, true);
  assert.equal(s.gain, 1);
  for (const name of SOUND_NAMES) {
    assert.equal(s[name], true, name);
    assert.equal(s.volumes[name], 1, name);
    assert.equal(s.files[name], null, name);
    assert.ok(name in playerDefaultValues.sound.volumes && name in playerDefaultValues.sound.files, name);
  }
  assert.equal(playerDefaultValues.sound.version, undefined, 'a version in the defaults would hide old settings');
});

test('missing or broken settings are normalized instead of breaking the sounds', () => {
  for (const sound of [undefined, null, 'x', {}]) {
    const s = normalizeSoundSettings(sound);
    assert.equal(s.main, true);
    assert.equal(s.gain, 1);
    assert.deepEqual(Object.keys(s.volumes), SOUND_NAMES);
  }
  const s = normalizeSoundSettings({
    version: 2, main: 'yes', gain: 7, kick: 0, volumes: { goal: -1, kick: '0.25', chat: 'loud', join: null },
    files: { goal: REF, kick: 'avatar:123', chat: 'sound:xyz', crowd: 42 },
  });
  assert.equal(s.main, true);
  assert.equal(s.gain, 1);
  assert.equal(s.kick, true);
  assert.equal(s.volumes.goal, 0);
  assert.equal(s.volumes.kick, 0.25);
  assert.equal(s.volumes.chat, 1);
  assert.equal(s.volumes.join, 1);
  assert.equal(s.files.goal, REF);
  assert.equal(s.files.kick, null);
  assert.equal(s.files.chat, null);
  assert.equal(s.files.crowd, null);
});

test('settings saved by older versions keep their meaning', () => {
  const s = normalizeSoundSettings(legacy({ main: false, gain: 0.4, chat: true, highlight: false, crowd: false }));
  assert.equal(s.main, false);
  assert.equal(s.gain, 0.4);
  assert.equal(s.chat, true);
  assert.equal(s.highlight, false);
  assert.equal(s.crowd, false);
  assert.equal(s.goal, true);
  assert.equal(s.kick, true);
  assert.equal(s.leave, true);
  assert.equal(s.version, 2);
});

test('older versions played the join and highlight sounds with the chat switch, until settings are saved again', () => {
  const old = normalizeSoundSettings(legacy({ chat: false, highlight: true }));
  assert.equal(old.join, false);
  assert.equal(old.highlight, false);
  assert.equal(normalizeSoundSettings(legacy({ chat: true })).join, true);
  // Once changed in the new settings (saved with the version), each switch is its own.
  const saved = withSoundChange(legacy({ chat: false }), 'chat', { enabled: true });
  assert.equal(saved.chat, true);
  assert.equal(saved.join, false);
  const joinOn = normalizeSoundSettings(withSoundChange(saved, 'join', { enabled: true }));
  assert.equal(joinOn.join, true);
  assert.equal(normalizeSoundSettings({ ...joinOn, chat: false }).join, true);
});

test('changing a sound or the master keeps everything else', () => {
  const base = withSoundChange(null, 'kick', { volume: 0.3 });
  const s = withSoundChange(base, 'goal', { enabled: false, file: REF });
  assert.equal(s.goal, false);
  assert.equal(s.files.goal, REF);
  assert.equal(s.volumes.kick, 0.3);
  assert.equal(withSoundChange(s, 'goal', { file: null }).files.goal, null);
  assert.equal(withSoundChange(s, 'goal', { volume: 2 }).volumes.goal, 1);
  assert.equal(withSoundChange(s, 'nope', { volume: 0 }).volumes.kick, 0.3);
  const m = withMasterChange(s, { gain: 0.5 });
  assert.equal(m.gain, 0.5);
  assert.equal(m.main, true);
  assert.equal(m.files.goal, REF);
  assert.equal(withMasterChange(m, { main: false }).gain, 0.5);
  // The input is not changed.
  assert.equal(base.goal, true);
});

test('a sound is heard at master switch × master volume × its switch × its volume', () => {
  let s = withMasterChange(null, { gain: 0.5 });
  s = withSoundChange(s, 'kick', { volume: 0.4 });
  assert.equal(effectiveVolume(s, 'kick'), 0.2);
  assert.equal(effectiveVolume(s, 'goal'), 0.5);
  assert.equal(effectiveVolume(withSoundChange(s, 'kick', { enabled: false }), 'kick'), 0);
  assert.equal(effectiveVolume(withMasterChange(s, { main: false }), 'goal'), 0);
  assert.equal(effectiveVolume(s, 'unknown'), 0);
  const gains = soundGains(withSoundChange(s, 'chat', { enabled: false }));
  assert.equal(gains.master, 0.5);
  assert.equal(gains.sounds.chat, 0);
  assert.equal(gains.sounds.kick, 0.4);
  assert.equal(soundGains(withMasterChange(s, { main: false })).master, 0);
});

test('volumes are clamped to 0-1', () => {
  assert.equal(clampVolume(0.7), 0.7);
  assert.equal(clampVolume(-3), 0);
  assert.equal(clampVolume(3), 1);
  assert.equal(clampVolume('0.5'), 0.5);
  assert.equal(clampVolume('', 0.8), 0.8);
  assert.equal(clampVolume(NaN, 0.8), 0.8);
  assert.equal(clampVolume(undefined, 0.8), 0.8);
});

test('sound file references are sha256 hashes', () => {
  assert.equal(isSoundRef(REF), true);
  assert.equal(isSoundRef('sound:abc'), false);
  assert.equal(isSoundRef('avatar:' + 'ab'.repeat(32)), false);
  assert.equal(isSoundRef(null), false);
});

const bytes = (...head) => Uint8Array.from([...head, ...new Array(16).fill(0)]);
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));

test('sound files are recognized by their first bytes', () => {
  assert.equal(sniffAudioType(bytes(...ascii('OggS'))), 'audio/ogg');
  assert.equal(sniffAudioType(bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE'))), 'audio/wav');
  assert.equal(sniffAudioType(bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('AVI '))), '');
  assert.equal(sniffAudioType(bytes(...ascii('ID3'), 4)), 'audio/mpeg');
  assert.equal(sniffAudioType(bytes(0xff, 0xfb, 0x90)), 'audio/mpeg');
  assert.equal(sniffAudioType(bytes(0xff, 0xf1, 0x50)), '', 'AAC is not supported');
  assert.equal(sniffAudioType(bytes(0x1a, 0x45, 0xdf, 0xa3)), 'audio/webm');
  assert.equal(sniffAudioType(bytes(0x89, 0x50, 0x4e, 0x47)), '', 'a PNG');
  assert.equal(sniffAudioType(Uint8Array.from(ascii('OggS'))), '', 'too short');
  assert.equal(sniffAudioType(null), '');
});

test('picked files are checked for size and type before decoding them', () => {
  const ogg = bytes(...ascii('OggS'));
  assert.equal(checkSoundFile(5000, ogg), null);
  assert.equal(checkSoundFile(MAX_SOUND_BYTES, ogg), null);
  assert.equal(checkSoundFile(MAX_SOUND_BYTES + 1, ogg), 'tooBig');
  assert.equal(checkSoundFile(0, ogg), 'notSound');
  assert.equal(checkSoundFile(5000, bytes(1, 2, 3)), 'notSound');
  assert.equal(MAX_SOUND_BYTES, 2 * 1024 * 1024);
});

test('a chat message mentioning the player plays the nick highlight sound', () => {
  assert.equal(mentionsPlayer('hi @Big_Boss!', 'Big Boss'), true);
  assert.equal(mentionsPlayer('@big_boss', 'Big Boss'), true);
  assert.equal(mentionsPlayer('hi @Big_Bossy', 'Big Boss'), false);
  assert.equal(mentionsPlayer('hi Big Boss', 'Big Boss'), false);
  assert.equal(mentionsPlayer('@x @Al pass', 'Al'), true);
  assert.equal(mentionsPlayer('@Alex', 'Al'), false);
  assert.equal(mentionsPlayer('hi', ''), false);
  assert.equal(chatMessageSound('@Al pass', 'Al'), 'highlight');
  assert.equal(chatMessageSound('@Al pass', 'Al', true), 'chat', 'not for your own messages');
  assert.equal(chatMessageSound('gg', 'Al'), 'chat');
  assert.equal(chatMessageSound(undefined, undefined), 'chat');
});

test('room announcements ask for the chat or the highlight sound', () => {
  assert.equal(announcementSound(0), null);
  assert.equal(announcementSound(1), 'chat');
  assert.equal(announcementSound(2), 'highlight');
  assert.equal(announcementSound(undefined), null);
});

const classic = {
  width: 420,
  goals: [
    { p0: { x: -370, y: 64 }, p1: { x: -370, y: -64 }, team: 1 },
    { p0: { x: 370, y: 64 }, p1: { x: 370, y: -64 }, team: 2 },
  ],
};
// A game being played (state 1) with the ball at `pos` (moving `speed` map units per tick).
const game = (pos, extra = {}, speed = { x: 0, y: 0 }) => ({
  state: 1, goalTickCounter: 0, pauseGameTickCounter: 0, stadium: classic,
  physicsState: { discs: pos ? [{ pos, speed }] : [] }, ...extra,
});

test('distance from a point to a goal line', () => {
  assert.equal(segmentDistance(5, 0, 0, -10, 0, 10), 5);
  assert.equal(segmentDistance(0, 13, 0, -10, 0, 10), 3);
  assert.equal(segmentDistance(3, 4, 0, 0, 0, 0), 5);
});

test('the crowd is silent without a game, at the kick-off, paused, at the end and in midfield', () => {
  assert.equal(crowdTarget(null), 0);
  for (const x of [0, 100, -100, 160, -160]) assert.equal(crowdTarget(game({ x, y: 0 })), 0, `x = ${x}`);
  assert.equal(crowdTarget(game({ x: 0, y: 170 })), 0, 'on a wing in midfield');
  assert.equal(crowdTarget(game({ x: 360, y: 0 }, { state: 0 })), 0, 'before the kick-off');
  assert.equal(crowdTarget(game({ x: 360, y: 0 }, { pauseGameTickCounter: 120 })), 0, 'paused');
  assert.equal(crowdTarget(game({ x: 360, y: 0 }, { state: 3, goalTickCounter: 200 })), 0, 'the game is ending');
  assert.equal(crowdTarget(game(null)), 0, 'no ball');
  assert.equal(crowdTarget(game({ x: 360, y: 0 }, { stadium: { width: 420, goals: [] } })), 0, 'no goals');
  assert.equal(crowdTarget(game({ x: 360, y: 0 }, { stadium: null })), 0, 'no stadium');
  assert.equal(crowdTarget(game({ x: 360, y: 0 }, { stadium: { goals: [{ team: 1 }] } })), 0, 'a broken goal');
});

test('the crowd grows smoothly as the ball gets near either goal', () => {
  let previous = 0;
  for (let x = 0; x <= 370; x += 10) {
    const level = crowdTarget(game({ x, y: 0 }));
    assert.equal(crowdTarget(game({ x: -x, y: 0 })), level, `both goals, x = ${x}`);
    if (x >= 200) assert.ok(level > previous, `rising at x = ${x}`);
    else assert.ok(level >= previous, `x = ${x}`);
    assert.ok(level - previous < 0.05, `no jump at x = ${x}`);
    previous = level;
  }
  assert.equal(previous, CROWD_NEAR, 'on the goal line');
  assert.ok(crowdTarget(game({ x: 300, y: 170 })) > 0, 'a corner');
  assert.ok(crowdTarget(game({ x: 300, y: 170 })) < crowdTarget(game({ x: 300, y: 0 })), 'in front of the goal');
  // Relative to the stadium's goals: the middle of a big map, a map played from top to bottom.
  const big = { goals: [{ p0: { x: -700, y: 90 }, p1: { x: -700, y: -90 } }, { p0: { x: 700, y: 90 }, p1: { x: 700, y: -90 } }] };
  assert.equal(crowdTarget(game({ x: 300, y: 0 }, { stadium: big })), 0);
  assert.ok(crowdTarget(game({ x: 650, y: 0 }, { stadium: big })) > 0.4);
  const vertical = { goals: [{ p0: { x: -60, y: -300 }, p1: { x: 60, y: -300 } }, { p0: { x: -60, y: 300 }, p1: { x: 60, y: 300 } }] };
  assert.equal(dangerAt(0, 0, vertical.goals), 0);
  assert.ok(dangerAt(0, 280, vertical.goals) > dangerAt(0, 220, vertical.goals));
  assert.equal(dangerAt(0, -300, vertical.goals), 1);
});

test('a ball moving fast toward a goal makes the crowd react before it gets there', () => {
  const still = ballDanger({ pos: { x: 200, y: 0 }, speed: { x: 0, y: 0 } }, classic.goals);
  const shot = ballDanger({ pos: { x: 200, y: 0 }, speed: { x: 9, y: 0 } }, classic.goals);
  assert.ok(shot > still + 0.3, `${still} ${shot}`);
  assert.equal(ballDanger({ pos: { x: 200, y: 0 }, speed: { x: -9, y: 0 } }, classic.goals), still, 'moving away');
  assert.equal(ballDanger({ pos: { x: 0, y: 0 }, speed: { x: 9, y: 0 } }, classic.goals), 0, 'a shot from midfield');
  assert.equal(ballDanger({ pos: { x: 200, y: 0 } }, classic.goals), still, 'no speed');
  assert.equal(ballDanger(null, classic.goals), 0);
});

test('a goal brings a cheer that is louder and brighter than any attack, calming down by the kick-off', () => {
  assert.equal(crowdTarget(game({ x: 380, y: 0 }, { state: 2, goalTickCounter: GOAL_TICKS })), CROWD_GOAL);
  assert.ok(CROWD_GOAL >= 2 * CROWD_NEAR);
  assert.equal(goalCheer(100), CROWD_GOAL, 'still cheering after 50 ticks');
  let previous = CROWD_GOAL;
  for (let ticks = GOAL_TICKS; ticks >= 0; ticks--) {
    const level = goalCheer(ticks);
    assert.ok(level <= previous && previous - level < 0.05, `${ticks} ticks left`);
    previous = level;
  }
  assert.equal(previous, CHEER_END);
  // Brighter (the filter opens) and a little higher as it gets louder.
  assert.equal(crowdCutoff(0), CUTOFF_MIN);
  assert.equal(crowdCutoff(CROWD_GOAL), CUTOFF_MAX);
  assert.ok(crowdCutoff(CROWD_NEAR) < CUTOFF_MAX / 4);
  assert.equal(crowdRate(0), 1);
  assert.equal(crowdRate(CROWD_GOAL), RATE_MAX);
  assert.ok(crowdRate(0.3) > 1 && crowdRate(0.3) < crowdRate(0.6));
  assert.equal(crowdCutoff(-1), CUTOFF_MIN);
  assert.equal(crowdRate(2), RATE_MAX);
});

test('the crowd level moves smoothly to its target: quick to cheer a goal, slower to rise and to calm down', () => {
  assert.equal(stepCrowd(0.5, 0.5, 1), 0.5);
  const cheer = stepCrowd(0, CROWD_GOAL, 0.1);
  const rise = stepCrowd(0, CROWD_NEAR, 0.1) / CROWD_NEAR;
  const fall = 1 - stepCrowd(1, 0, 0.1);
  assert.ok(cheer < 0.5 && cheer > rise && rise > fall && fall > 0, `${cheer} ${rise} ${fall}`);
  assert.ok(Math.abs(stepCrowd(0, 1, 60) - 1) < 1e-9);
  assert.equal(stepCrowd(0.3, 1, -5), 0.3, 'no time passed');
});

test('an attack and a goal, updated 10 times a second: no jumps, a clear cheer, silent soon after the reset', () => {
  // 2 s of the ball going from the center into a goal, 2.5 s with the ball in the net, then the
  // kick-off.
  const states = [];
  for (let i = 0; i < 20; i++) states.push(game({ x: 370 * i / 20, y: 0 }, {}, { x: 3, y: 0 }));
  for (let i = 0; i < 25; i++) states.push(game({ x: 380, y: 0 }, { state: 2, goalTickCounter: GOAL_TICKS - 6 * i }));
  for (let i = 0; i < 40; i++) states.push(game({ x: 0, y: 0 }, { state: 0 }));
  let level = 0;
  const levels = states.map((state) => {
    const target = crowdTarget(state);
    const next = stepCrowd(level, target, 0.1);
    // Each update goes less than halfway to its target (and a quarter of it with the danger).
    assert.ok(Math.abs(next - level) <= Math.abs(target - level) * (state.state === 2 ? 0.5 : 0.25) + 1e-12);
    level = next;
    return level;
  });
  assert.equal(levels[7], 0, 'silent in midfield');
  const beforeGoal = levels[19];
  assert.ok(beforeGoal > 0.3 && beforeGoal < CROWD_NEAR, `${beforeGoal}`);
  assert.ok(levels[24] > 0.9 && levels[24] - beforeGoal > 0.5, `cheer ${levels[24]}`);
  assert.ok(levels[44] < 0.6, 'calming down by the reset');
  assert.ok(levels[44 + 25] < 10 * CROWD_SILENT, `${levels[44 + 25]} 2.5 s after the reset`);
  assert.ok(levels[44 + 40] < CROWD_SILENT, `${levels[44 + 40]} 4 s after the reset`);
});
