import test from 'node:test';
import assert from 'node:assert/strict';
import { createScriptTrust, scriptHash, TRUSTED_SCRIPTS_KEY } from '../src/features/rooms/create/scriptTrust.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
  };
}

test('a script is trusted only once confirmed, and only while it is unchanged', async () => {
  const storage = memoryStorage();
  const trust = createScriptTrust(storage);
  const code = 'var room = HBInit({ roomName: "x" });';
  assert.equal(await trust.isTrusted(code), false);
  await trust.trust(code);
  assert.equal(await trust.isTrusted(code), true);
  assert.equal(await trust.isTrusted(code + ' require("child_process");'), false);
  // Only hashes are kept, never the code.
  assert.ok(!storage.map.get(TRUSTED_SCRIPTS_KEY).includes('HBInit'));
});

test('scriptHash is the SHA-256 of the text', async () => {
  assert.equal(await scriptHash(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(await scriptHash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('the list keeps the newest confirmations and survives a broken value', async () => {
  const storage = memoryStorage({ [TRUSTED_SCRIPTS_KEY]: '{ broken' });
  const trust = createScriptTrust(storage);
  assert.equal(await trust.isTrusted('a'), false);
  for (let i = 0; i < 55; i++) await trust.trust(`script ${i}`);
  assert.equal(JSON.parse(storage.map.get(TRUSTED_SCRIPTS_KEY)).length, 50);
  assert.equal(await trust.isTrusted('script 54'), true);
  assert.equal(await trust.isTrusted('script 0'), false);
  // Confirming again moves it to the front instead of adding it twice.
  await trust.trust('script 10');
  const list = JSON.parse(storage.map.get(TRUSTED_SCRIPTS_KEY));
  assert.equal(list[0], await scriptHash('script 10'));
  assert.equal(new Set(list).size, list.length);
});
