import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFolderBrowser } from '../src/features/clips/folderBrowser.js';
import { createClipStore } from '../src/features/clips/clipFiles.js';

function tempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'folders-'));
  fs.mkdirSync(path.join(home, 'Documents'));
  fs.mkdirSync(path.join(home, 'Videos'));
  fs.mkdirSync(path.join(home, 'b folder'));
  fs.mkdirSync(path.join(home, 'A folder'));
  fs.mkdirSync(path.join(home, '.hidden'));
  fs.writeFileSync(path.join(home, 'file.txt'), 'x');
  return home;
}

const node = (home) => ({ fs, path, os: { homedir: () => home } });

test('the folder browser lists folders (not files nor hidden ones), sorted, with the parent', () => {
  const home = tempHome();
  try {
    const browser = createFolderBrowser(node(home));
    const listing = browser.list(home);
    assert.equal(listing.error, null);
    assert.deepEqual(listing.folders.map((f) => f.name), ['A folder', 'b folder', 'Documents', 'Videos']);
    assert.equal(listing.folders[0].path, path.join(home, 'A folder'));
    assert.equal(listing.parent, path.dirname(home));
    // Problems are codes, never exceptions.
    assert.equal(browser.list(path.join(home, 'missing')).error, 'notFound');
    assert.equal(browser.list(path.join(home, 'file.txt')).error, 'notFolder');
    assert.equal(browser.list('relative/path').error, 'notAbsolute');
    assert.equal(browser.list(null).error, 'notAbsolute');
    // The top has no parent.
    assert.equal(browser.list(path.parse(home).root).parent, null);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('places are the existing usual folders', () => {
  const home = tempHome();
  try {
    const places = createFolderBrowser(node(home)).places();
    const ids = places.map((p) => p.id);
    assert.deepEqual(ids.filter((id) => id !== 'drive' && id !== 'root'), ['home', 'documents', 'videos']);
    assert.equal(places.find((p) => p.id === 'videos').path, path.join(home, 'Videos'));
    assert.ok(ids.includes(os.platform() === 'win32' ? 'drive' : 'root'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a clips folder must be a full path to a writable folder, or one that can be made', () => {
  const home = tempHome();
  try {
    const browser = createFolderBrowser(node(home));
    assert.deepEqual(browser.check(home), { ok: true, path: home, exists: true });
    const later = path.join(home, 'new', 'deeper');
    assert.deepEqual(browser.check(`  ${later}  `), { ok: true, path: later, exists: false });
    assert.deepEqual(browser.check('clips'), { ok: false, error: 'notAbsolute' });
    assert.deepEqual(browser.check(''), { ok: false, error: 'notAbsolute' });
    assert.deepEqual(browser.check(path.join(home, 'file.txt')), { ok: false, error: 'notFolder' });
    assert.deepEqual(browser.check(path.join(home, 'file.txt', 'x')), { ok: false, error: 'notFolder' });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('new folders', () => {
  const home = tempHome();
  try {
    const browser = createFolderBrowser(node(home));
    const made = browser.create(home, ' Clips ');
    assert.deepEqual(made, { ok: true, path: path.join(home, 'Clips') });
    assert.ok(fs.statSync(made.path).isDirectory());
    assert.deepEqual(browser.create(home, 'Clips'), { ok: false, error: 'exists' });
    for (const bad of ['', '  ', '..', 'a/b', 'a\\b', 'what?', null]) {
      assert.deepEqual(browser.create(home, bad), { ok: false, error: 'badName' }, String(bad));
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the clip store ignores a folder setting that is not a full path', () => {
  const home = tempHome();
  try {
    const store = createClipStore(node(home));
    const fallback = path.join(home, 'Documents', 'NHCmod Clips');
    assert.equal(store.defaultFolder(), fallback);
    assert.equal(store.folderOf('fakepath/clips'), fallback);
    assert.equal(store.folderOf(home), home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
