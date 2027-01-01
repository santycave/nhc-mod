import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KIT_PRESETS,
  MAX_SAVED_KITS,
  angleFromGame,
  angleToGame,
  exportKitsJson,
  formatColorsCommand,
  gameRotation,
  importKitsJson,
  isPresetId,
  kitFromTeamColors,
  kitToTeamColorsArgs,
  normalizeAngle,
  normalizeColor,
  normalizeKit,
  normalizeSavedKits,
  parseColorsCommand,
  parseCommandColor,
  sameColors, scoreboardKit,
} from '../src/features/kits/kits.js';

// What node-haxball does with room.setTeamColors(teamId, angle, text, ...stripes) (TeamColors "SD"):
// angle -> 256*angle/360|0, stored as one byte; the first color is the text, the rest the stripes.
function setTeamColorsLikeTheGame(angle, ...colors) {
  if (colors.length < 1) return null;
  return { angle: ((256 * angle / 360) | 0) & 255, text: colors[0], inner: colors.slice(1, 4) };
}

test('parses /colors commands like HaxBall', () => {
  assert.deepEqual(parseColorsCommand('/colors red 60 FFFFFF 000000 FF0000'), {
    ok: true, team: 1, kit: { angle: 60, text: 'FFFFFF', stripes: ['000000', 'FF0000'] },
  });
  assert.deepEqual(parseColorsCommand('  /colors   BLUE 0 ffffff 5689e5  '), {
    ok: true, team: 2, kit: { angle: 0, text: 'FFFFFF', stripes: ['5689E5'] },
  });
  // Shared without "/colors", or without the team.
  assert.deepEqual(parseColorsCommand('red 90 000000 138A36 FFFFFF 138A36').kit, { angle: 90, text: '000000', stripes: ['138A36', 'FFFFFF', '138A36'] });
  assert.equal(parseColorsCommand('red 90 000000 138A36').team, 1);
  assert.deepEqual(parseColorsCommand('45 FFFFFF E56E56'), { ok: true, team: null, kit: { angle: 45, text: 'FFFFFF', stripes: ['E56E56'] } });
  assert.deepEqual(parseColorsCommand('colors blue 45 FFFFFF E56E56').team, 2);
  // Clear.
  assert.deepEqual(parseColorsCommand('/colors blue clear'), { ok: true, team: 2, clear: true });
  // Angles are whole degrees, any number wraps to 0-359; decimals are cut like parseInt.
  assert.equal(parseColorsCommand('/colors red -90 FFFFFF 000000').kit.angle, 270);
  assert.equal(parseColorsCommand('/colors red 360 FFFFFF 000000').kit.angle, 0);
  assert.equal(parseColorsCommand('/colors red 60.9 FFFFFF 000000').kit.angle, 60);
  // Colors are read as parseInt("0x" + token): short ones are not CSS shorthands.
  assert.equal(parseColorsCommand('/colors red 0 FFF 0').kit.text, '000FFF');
  assert.equal(parseColorsCommand('/colors red 0 FFF 0').kit.stripes[0], '000000');
  assert.equal(parseColorsCommand('/colors red 0 #FFFFFF 0x00FF00').kit.stripes[0], '00FF00');
  // More than 3 stripes: the rest is ignored, as in the game.
  assert.deepEqual(parseColorsCommand('/colors red 0 FFFFFF 1 2 3 4 5').kit.stripes, ['000001', '000002', '000003']);
});

test('rejects broken /colors commands', () => {
  for (const [input, error] of [
    ['', 'empty'],
    ['/colors', 'empty'],
    ['/colors red', 'empty'],
    ['/colors red abc FFFFFF 000000', 'angle'],
    ['/colors red 60', 'colors'],
    ['/colors red 60 FFFFFF', 'colors'],
    ['/colors red 60 FFFFFF GGGGGG', 'color'],
    ['/colors red 60 FFFFFF 1234567', 'color'],
    ['/colors green 60 FFFFFF 000000', 'angle'],
  ]) {
    assert.deepEqual(parseColorsCommand(input), { ok: false, error }, input);
  }
  assert.deepEqual(parseColorsCommand(null), { ok: false, error: 'empty' });
});

test('formats kits back to /colors and parses them again unchanged', () => {
  const kit = { angle: 135, text: '1E3A8A', stripes: ['F5D90A', '000000', 'F5D90A'] };
  assert.equal(formatColorsCommand(kit, 1), '/colors red 135 1E3A8A F5D90A 000000 F5D90A');
  assert.equal(formatColorsCommand(kit, 2), '/colors blue 135 1E3A8A F5D90A 000000 F5D90A');
  for (const preset of KIT_PRESETS) {
    for (const team of [1, 2]) {
      const parsed = parseColorsCommand(formatColorsCommand(preset, team));
      assert.equal(parsed.team, team);
      assert.ok(sameColors(parsed.kit, preset), preset.id);
    }
  }
});

test('setTeamColors gets the angle in degrees and the colors as numbers', () => {
  const kit = { angle: 60, text: 'FFFFFF', stripes: ['000000', 'FF0000'] };
  assert.deepEqual(kitToTeamColorsArgs(kit), [60, 0xffffff, 0x000000, 0xff0000]);
  // The game stores the angle in 256 steps; reading it back gives the same kit for every
  // value the game can hold, and the renderer's rotation matches.
  for (let raw = 0; raw < 256; raw++) {
    const degrees = angleFromGame(raw);
    assert.ok(degrees >= 0 && degrees < 360);
    assert.equal(angleToGame(degrees), raw, `raw ${raw}`);
    const stored = setTeamColorsLikeTheGame(...kitToTeamColorsArgs({ angle: degrees, text: '000000', stripes: ['FFFFFF'] }));
    assert.equal(stored.angle, raw);
    assert.equal(gameRotation(degrees), Math.PI * raw / 128);
  }
  assert.equal(angleToGame(60), 42);
  assert.equal(angleFromGame(42), 60);
  assert.equal(angleFromGame(-64), 270); // a negative angle set locally
});

test('reads the kit a team wears from the room', () => {
  const stored = setTeamColorsLikeTheGame(...kitToTeamColorsArgs({ angle: 90, text: '000000', stripes: ['138A36', 'FFFFFF', '138A36'] }));
  assert.deepEqual(kitFromTeamColors(stored), { angle: 90, text: '000000', stripes: ['138A36', 'FFFFFF', '138A36'] });
  // A team without custom colors (TeamColors defaults).
  assert.deepEqual(kitFromTeamColors({ angle: 0, text: 16777215, inner: [15035990] }), { angle: 0, text: 'FFFFFF', stripes: ['E56E56'] });
  // Transparent colors (-1) cannot be a kit color.
  assert.deepEqual(kitFromTeamColors({ angle: 0, text: -1, inner: [-1] }), { angle: 0, text: 'FFFFFF', stripes: ['000000'] });
  assert.equal(kitFromTeamColors(null), null);
  assert.equal(kitFromTeamColors({ angle: 0, text: 0, inner: [] }), null);
});

test('validates kits and colors', () => {
  assert.equal(normalizeColor('#e56e56'), 'E56E56');
  assert.equal(normalizeColor('0xE56E56'), 'E56E56');
  assert.equal(normalizeColor(0x5689e5), '5689E5');
  for (const bad of ['#fff', 'E56E5', 'ZZZZZZ', -1, 0x1000000, 1.5, null, undefined, {}]) assert.equal(normalizeColor(bad), null, String(bad));
  assert.equal(parseCommandColor('A'), '00000A');
  assert.equal(parseCommandColor(''), null);
  assert.equal(normalizeAngle('400'), 40);
  assert.equal(normalizeAngle(''), null);
  assert.equal(normalizeAngle('x'), null);

  assert.deepEqual(normalizeKit({ id: 'kit-1', name: '  My   kit ', angle: 365, text: '#ffffff', stripes: ['#000000'] }),
    { id: 'kit-1', name: 'My kit', angle: 5, text: 'FFFFFF', stripes: ['000000'] });
  assert.deepEqual(normalizeKit({ stripes: ['E56E56'] }), { id: null, name: '', angle: 0, text: 'FFFFFF', stripes: ['E56E56'] });
  assert.equal(normalizeKit({ stripes: ['1', '2', '3', '4'].map((n) => n.repeat(6)) }).stripes.length, 3);
  assert.equal(normalizeKit({ name: 'x'.repeat(100), stripes: ['000000'] }).name.length, 40);
  for (const bad of [null, 'kit', [], { stripes: [] }, { stripes: ['nope'] }, { angle: 'x', stripes: ['000000'] }, { text: 'red', stripes: ['000000'] }, { stripes: 'FFFFFF' }])
    assert.equal(normalizeKit(bad), null, JSON.stringify(bad));

  // Saved kits: broken entries, duplicate ids, ids without kits and preset ids are dropped.
  const saved = normalizeSavedKits([
    { id: 'a', name: 'A', stripes: ['000000'] },
    { id: 'a', name: 'A again', stripes: ['000000'] },
    { name: 'no id', stripes: ['000000'] },
    { id: 'preset:white', stripes: ['000000'] },
    { id: 'b', stripes: ['bad'] },
    'junk',
  ]);
  assert.deepEqual(saved.map((kit) => kit.name), ['A']);
  assert.deepEqual(normalizeSavedKits(undefined), []);
  assert.equal(normalizeSavedKits(Array.from({ length: MAX_SAVED_KITS + 5 }, (_, i) => ({ id: `k${i}`, stripes: ['000000'] }))).length, MAX_SAVED_KITS);
});

test('presets are valid, unique and generic', () => {
  const ids = new Set();
  for (const preset of KIT_PRESETS) {
    assert.ok(isPresetId(preset.id), preset.id);
    assert.ok(!ids.has(preset.id), preset.id);
    ids.add(preset.id);
    assert.deepEqual(normalizeKit(preset), preset);
  }
  assert.ok(KIT_PRESETS.length >= 6);
  // The classic ones are the game's default team colors.
  assert.deepEqual(KIT_PRESETS[0].stripes, [(15035990).toString(16).toUpperCase()]);
  assert.deepEqual(KIT_PRESETS[1].stripes, [(5671397).toString(16).toUpperCase()]);
});

test('kits files round trip and bad files are refused', () => {
  const kits = [
    { id: 'a', name: 'Home', angle: 0, text: 'FFFFFF', stripes: ['E56E56'] },
    { id: 'b', name: 'Away', angle: 90, text: '000000', stripes: ['FFFFFF', '138A36'] },
  ];
  let n = 0;
  const makeId = () => `new-${n++}`;
  const file = exportKitsJson(kits);
  assert.equal(JSON.parse(file).format, 'nhc-kits');
  assert.ok(!file.includes('"id"'), 'ids are not exported');
  const result = importKitsJson(file, makeId);
  assert.equal(result.ok, true);
  assert.equal(result.skipped, 0);
  assert.deepEqual(result.kits, [
    { id: 'new-0', name: 'Home', angle: 0, text: 'FFFFFF', stripes: ['E56E56'] },
    { id: 'new-1', name: 'Away', angle: 90, text: '000000', stripes: ['FFFFFF', '138A36'] },
  ]);
  // A plain array, or one kit; invalid entries are skipped.
  const mixed = importKitsJson(JSON.stringify([{ name: 'ok', stripes: ['000000'] }, { name: 'bad', stripes: [] }]), makeId);
  assert.equal(mixed.kits.length, 1);
  assert.equal(mixed.skipped, 1);
  assert.equal(importKitsJson(JSON.stringify({ name: 'one', text: '000000', stripes: ['FFFFFF'] })).kits[0].name, 'one');
  // Fresh ids every time.
  assert.notEqual(importKitsJson(file).kits[0].id, importKitsJson(file).kits[0].id);

  assert.deepEqual(importKitsJson('not json'), { ok: false, error: 'json' });
  assert.deepEqual(importKitsJson('42'), { ok: false, error: 'format' });
  assert.deepEqual(importKitsJson('{"theme": true}'), { ok: false, error: 'format' });
  assert.deepEqual(importKitsJson('{"kits": [{"stripes": []}]}'), { ok: false, error: 'empty' });
});

test('scoreboardKit: the default colors are left to the theme', () => {
  assert.equal(scoreboardKit({ angle: 0, text: 0xffffff, inner: [0xe56e56] }, 1), null);
  assert.equal(scoreboardKit({ angle: 0, text: 0xffffff, inner: [0x5689e5] }, 2), null);
  assert.equal(scoreboardKit(undefined, 1), null);
  assert.equal(scoreboardKit({ angle: 0, inner: [] }, 1), null);
  // The other team's default is a kit like any other.
  assert.equal(scoreboardKit({ angle: 0, inner: [0x5689e5] }, 1).color, '#5689E5');
});

test('scoreboardKit: stripes, their angle and dark kits', () => {
  assert.deepEqual(scoreboardKit({ angle: 64, inner: [0xffffff, 0x000000, 0xffffff] }, 1), {
    color: '#FFFFFF',
    image: 'linear-gradient(180deg, #FFFFFF 0% 33.33%, #000000 33.33% 66.67%, #FFFFFF 66.67% 100%)',
    dark: false,
  });
  const black = scoreboardKit({ angle: 0, inner: [0x000000] }, 2);
  assert.equal(black.dark, true);
});
