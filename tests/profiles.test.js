import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProfileStore, parseProfileFile, serializeProfile, uniqueProfileName, cleanProfileName,
  PROFILES_KEY, LIVE_KEY,
} from '../src/features/profiles/profileStore.js';
import { isAuthKey, publicAuthOf, maskAuthKey, cleanAuthKey, AUTH_KEY_LENGTH } from '../src/features/profiles/authKey.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

const part = (c) => c.repeat(43);
const KEY_A = `idkey.${part('A')}.${part('B')}.${part('C')}`;
const KEY_B = `idkey.${part('x')}.${part('y')}.${part('z')}`;
const legacy = { name: 'Messi', authKey: KEY_A, language: 'spanish', theme: 'midnight', keys: { kick: ['Space'] }, futureKey: { a: 1 } };

const live = (storage) => JSON.parse(storage.getItem(LIVE_KEY));
let clock = 0;
const newStore = (storage, options) => createProfileStore(storage, { now: () => ++clock, ...options });

test('the first run turns the existing settings into a "Default" profile', () => {
  const storage = memoryStorage({ [LIVE_KEY]: JSON.stringify(legacy) });
  const store = newStore(storage);
  const index = store.init('Default');
  assert.equal(index.list.length, 1);
  assert.equal(index.list[0].name, 'Default');
  assert.equal(index.currentId, index.list[0].id);
  assert.deepEqual(live(storage), legacy, 'the settings in use are untouched');
  assert.deepEqual(store.readData(index.currentId), legacy);
  // Running it again changes nothing.
  assert.deepEqual(store.init('Default'), index);
  assert.equal(storage.map.size, 2, 'only "profiles" and "playerData"');
});

test('a brand new install gets one empty profile', () => {
  const storage = memoryStorage();
  const index = newStore(storage).init('Default');
  assert.equal(index.list.length, 1);
  assert.equal(storage.getItem(LIVE_KEY), null, 'the app writes its defaults itself');
});

test('create, rename, duplicate and switch keep every profile\'s settings apart', () => {
  const storage = memoryStorage({ [LIVE_KEY]: JSON.stringify(legacy) });
  const store = newStore(storage);
  const { currentId: main } = store.init('Default');

  const alt = store.create('Alt', { name: 'Smurf', language: 'english' });
  assert.equal(store.getIndex().currentId, main, 'creating does not switch');
  assert.equal(store.getIndex().list.length, 2);

  assert.equal(store.rename(alt.id, '  My   alt  '), 'My alt');
  assert.equal(store.getIndex().list.find((p) => p.id === alt.id).name, 'My alt');
  assert.throws(() => store.rename(alt.id, '   '), { code: 'emptyName' });

  const copyOfMain = store.duplicate(main);
  assert.equal(copyOfMain.name, 'Default (2)');
  assert.deepEqual(store.readData(copyOfMain.id), legacy);

  // The app changed a setting and has not saved it yet: switching uses the newer settings.
  const changed = { ...legacy, keys: { kick: ['KeyX'] } };
  const loaded = store.switchTo(alt.id, changed);
  assert.deepEqual(loaded, { name: 'Smurf', language: 'english' });
  assert.deepEqual(live(storage), loaded);
  assert.equal(store.getIndex().currentId, alt.id);
  assert.equal(storage.getItem(`${LIVE_KEY}:${alt.id}`), null, 'the profile in use has no copy');
  assert.deepEqual(store.readData(main), changed, 'the profile left keeps its changes');
  assert.deepEqual(store.readData(copyOfMain.id), legacy, 'the duplicate is not affected');

  // Changing the profile in use does not touch the others.
  storage.setItem(LIVE_KEY, JSON.stringify({ name: 'Smurf2', language: 'turkish' }));
  assert.deepEqual(store.readData(main), changed);
  assert.deepEqual(store.switchTo(main), changed);
  assert.deepEqual(store.readData(alt.id), { name: 'Smurf2', language: 'turkish' });

  // Changing a profile that is not in use.
  store.setField(alt.id, 'authKey', KEY_B);
  assert.equal(store.readData(alt.id).authKey, KEY_B);
  assert.equal(live(storage).authKey, KEY_A);
  assert.throws(() => store.setField(main, 'authKey', null), { code: 'inUse' });

  const entries = store.entries();
  assert.deepEqual(entries.map((e) => e.current), [true, false, false]);
  assert.equal(entries[1].data.authKey, KEY_B);
});

test('the data returned is a copy', () => {
  const storage = memoryStorage({ [LIVE_KEY]: JSON.stringify(legacy) });
  const store = newStore(storage);
  const { currentId } = store.init();
  const other = store.duplicate(currentId);
  const data = store.readData(other.id);
  data.keys.kick.push('KeyZ');
  assert.deepEqual(store.readData(other.id).keys.kick, ['Space']);
  const inUse = store.readData(currentId, legacy);
  inUse.keys.kick.push('KeyZ');
  assert.deepEqual(legacy.keys.kick, ['Space']);
});

test('deleting: never the last profile, and deleting the one in use switches to another', () => {
  const storage = memoryStorage({ [LIVE_KEY]: JSON.stringify(legacy) });
  const store = newStore(storage);
  const { currentId: main } = store.init();
  assert.throws(() => store.remove(main), { code: 'lastProfile' });

  const alt = store.create('Alt', { name: 'Smurf' });
  const third = store.create('Third', { name: 'Third' });
  assert.equal(store.remove(third.id), null);
  assert.equal(storage.getItem(`${LIVE_KEY}:${third.id}`), null, 'its settings are gone');
  assert.deepEqual(store.getIndex().list.map((p) => p.id), [main, alt.id]);

  const switched = store.remove(main);
  assert.deepEqual(switched, { id: alt.id, data: { name: 'Smurf' } });
  assert.equal(store.getIndex().currentId, alt.id);
  assert.deepEqual(store.getIndex().list.map((p) => p.id), [alt.id]);
  assert.deepEqual(live(storage), { name: 'Smurf' });
  assert.equal(storage.getItem(`${LIVE_KEY}:${main}`), null);
  assert.equal(storage.getItem(`${LIVE_KEY}:${alt.id}`), null);
  assert.throws(() => store.remove(alt.id), { code: 'lastProfile' });
  assert.throws(() => store.switchTo('missing'), { code: 'notFound' });
});

test('export and import round trip, as a new profile', () => {
  const storage = memoryStorage({ [LIVE_KEY]: JSON.stringify(legacy) });
  const store = newStore(storage);
  const { currentId } = store.init('Main');
  const text = serializeProfile(store.getIndex().list[0], store.readData(currentId));
  const file = parseProfileFile(text);
  assert.equal(file.name, 'Main');
  assert.deepEqual(file.data, legacy);

  const imported = store.importProfile(file);
  assert.equal(imported.name, 'Main (2)', 'never replaces a profile');
  assert.notEqual(imported.id, currentId);
  assert.deepEqual(store.readData(imported.id), legacy);
  assert.equal(store.getIndex().currentId, currentId);

  // Into another installation.
  const other = newStore(memoryStorage());
  other.init('Default');
  const there = other.importProfile(parseProfileFile(text));
  assert.equal(there.name, 'Main');
  assert.deepEqual(other.readData(there.id), legacy);
});

test('bad profile files are refused', () => {
  assert.throws(() => parseProfileFile('{ not json'), { code: 'badJson' });
  assert.throws(() => parseProfileFile(''), { code: 'badJson' });
  assert.throws(() => parseProfileFile('null'), { code: 'notProfile' });
  assert.throws(() => parseProfileFile('[1, 2]'), { code: 'notProfile' });
  assert.throws(() => parseProfileFile(JSON.stringify({ name: 'x', data: {} })), { code: 'notProfile' });
  assert.throws(() => parseProfileFile(JSON.stringify({ type: 'nhc-profile', data: [] })), { code: 'notProfile' });
  assert.throws(() => parseProfileFile(JSON.stringify({ type: 'theme', data: {} })), { code: 'notProfile' });

  // A broken auth key is dropped; a good one is kept.
  const broken = parseProfileFile(serializeProfile({ name: 'X', createdAt: 1 }, { authKey: 'idkey.short' }));
  assert.equal(broken.data.authKey, null);
  const good = parseProfileFile(serializeProfile({ name: 'X', createdAt: 1 }, { authKey: KEY_A }));
  assert.equal(good.data.authKey, KEY_A);

  // A clips folder on a network share is dropped (Windows would send it the player's login); a
  // local one is kept.
  for (const folder of ['\\\\attacker.example\\share', '//attacker.example/share', ' \\\\?\\UNC\\x\\y']) {
    const shared = parseProfileFile(serializeProfile({ name: 'X', createdAt: 1 }, { clips: { enabled: true, folder } }));
    assert.deepEqual(shared.data.clips, { enabled: true, folder: '' }, folder);
  }
  const local = parseProfileFile(serializeProfile({ name: 'X', createdAt: 1 }, { clips: { folder: 'D:\\Clips' } }));
  assert.equal(local.data.clips.folder, 'D:\\Clips');
  assert.equal(good.createdAt, 1);
  assert.equal(parseProfileFile(JSON.stringify({ type: 'nhc-profile', name: 5, data: {} })).name, '');
});

test('ids are unique even when the generator repeats itself', () => {
  const storage = memoryStorage();
  const store = newStore(storage, { makeId: () => 'Same!' });
  store.init();
  const ids = [store.getIndex().currentId];
  for (let i = 0; i < 5; i++) ids.push(store.create('P').id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => /^[a-z0-9-]+$/.test(id)));
  assert.deepEqual(store.getIndex().list.map((p) => p.name), ['Default', 'P', 'P (2)', 'P (3)', 'P (4)', 'P (5)']);
});

test('a switch interrupted half way is finished on the next start', () => {
  const storage = memoryStorage({ [LIVE_KEY]: JSON.stringify(legacy) });
  const store = newStore(storage);
  const { currentId: main } = store.init();
  const alt = store.create('Alt', { name: 'Smurf' });
  // The app closed after saving the profile it left and changing the index, but before loading
  // the new profile's settings.
  storage.setItem(`${LIVE_KEY}:${main}`, JSON.stringify(legacy));
  storage.setItem(PROFILES_KEY, JSON.stringify({ ...store.getIndex(), currentId: alt.id }));
  const index = newStore(storage).init();
  assert.equal(index.currentId, alt.id);
  assert.deepEqual(live(storage), { name: 'Smurf' });
  assert.equal(storage.getItem(`${LIVE_KEY}:${alt.id}`), null);
  assert.deepEqual(store.readData(main), legacy);
});

test('a failed switch changes nothing', () => {
  const storage = memoryStorage({ [LIVE_KEY]: JSON.stringify(legacy) });
  const store = newStore(storage);
  const { currentId: main } = store.init();
  const alt = store.create('Alt', { name: 'Smurf' });
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === LIVE_KEY) throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  assert.throws(() => store.switchTo(alt.id), /Quota/);
  storage.setItem = setItem;
  assert.equal(store.getIndex().currentId, main);
  assert.deepEqual(live(storage), legacy);
  assert.equal(storage.getItem(`${LIVE_KEY}:${main}`), null);
  assert.deepEqual(store.readData(alt.id), { name: 'Smurf' });
});

test('a damaged index never loses the settings in use', () => {
  const storage = memoryStorage({
    [LIVE_KEY]: JSON.stringify(legacy),
    [PROFILES_KEY]: JSON.stringify({ currentId: 'gone', list: [{ id: 'other', name: 'Other' }, { id: 'BAD ID' }, 'x'] }),
    [`${LIVE_KEY}:other`]: JSON.stringify({ name: 'Other' }),
  });
  const index = newStore(storage).init('Default');
  assert.deepEqual(index.list.map((p) => p.id), ['gone', 'other']);
  assert.equal(index.currentId, 'gone');
  assert.deepEqual(live(storage), legacy);

  const corrupt = memoryStorage({ [LIVE_KEY]: JSON.stringify(legacy), [PROFILES_KEY]: '{oops' });
  const fixed = newStore(corrupt).init('Default');
  assert.equal(fixed.list.length, 1);
  assert.deepEqual(live(corrupt), legacy);
});

test('profile names', () => {
  assert.equal(cleanProfileName('  a   b '), 'a b');
  assert.equal(cleanProfileName('x'.repeat(50)).length, 32);
  assert.equal(cleanProfileName(null), '');
  assert.equal(uniqueProfileName('Main', []), 'Main');
  assert.equal(uniqueProfileName('main', ['Main']), 'main (2)');
  assert.equal(uniqueProfileName('Main (2)', ['Main (2)', 'Main (3)']), 'Main (4)');
  assert.equal(uniqueProfileName('', []), 'Profile');
  assert.ok(uniqueProfileName('y'.repeat(32), ['y'.repeat(32)]).length <= 32);
});

test('auth keys', () => {
  assert.equal(KEY_A.length, AUTH_KEY_LENGTH);
  assert.ok(isAuthKey(KEY_A));
  assert.ok(!isAuthKey(KEY_A.slice(1)));
  assert.ok(!isAuthKey(`idkey.${part('A')}.${part('B')}.${part('+')}`));
  assert.ok(!isAuthKey(null));
  assert.equal(publicAuthOf(KEY_B), part('x'));
  assert.equal(publicAuthOf('nope'), null);
  // The hidden key shows nothing of the key itself.
  const masked = maskAuthKey(KEY_B);
  assert.ok(masked.startsWith('idkey.'));
  assert.ok(!masked.includes('x'));
  assert.equal(maskAuthKey(null), '');
  assert.equal(cleanAuthKey(` ${KEY_A.slice(0, 60)}\n${KEY_A.slice(60)} `), KEY_A);
});
