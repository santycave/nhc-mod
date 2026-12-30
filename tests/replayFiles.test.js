import test from 'node:test';
import assert from 'node:assert/strict';
import { readReplayFile } from '../src/features/replay/replayFiles.js';

test('readReplayFile reads and validates the selected replay bytes', async () => {
  const expected = new Uint8Array([1, 2, 3, 4]);
  let validated = null;
  const file = { arrayBuffer: async () => expected.buffer };
  const replayApi = { readAll: (data) => { validated = data; } };

  const result = await readReplayFile(file, replayApi);

  assert.ok(result instanceof Uint8Array);
  assert.deepEqual([...result], [...expected]);
  assert.equal(validated, result, 'the exact bytes returned are validated before opening');
});

test('readReplayFile rejects files that fail replay validation', async () => {
  const file = { arrayBuffer: async () => new Uint8Array([9]).buffer };
  const replayApi = { readAll: () => { throw new Error('invalid replay'); } };

  await assert.rejects(readReplayFile(file, replayApi), /invalid replay/);
});

test('readReplayFile handles an empty selection and a missing replay API', async () => {
  assert.equal(await readReplayFile(null, null), null);
  await assert.rejects(
    readReplayFile({ arrayBuffer: async () => new ArrayBuffer(0) }, null),
    /replay player is not ready/
  );
});
