import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import vm from "node:vm";
import {
  LEGACY_NAMES, copyFolderIfMissing, decodeValue, encodeValue, isLegacyAppRunning, legacyPaths,
} from "../updater/legacyData.js";

test("the old data folder is the same path with the old app name", () => {
  assert.deepEqual(legacyPaths("C:\\Users\\Ana\\AppData\\Local\\cvapp\\User Data\\Default", "cvapp", "\\", "node-haxball-client"), {
    userData: "C:\\Users\\Ana\\AppData\\Local\\node-haxball-client\\User Data",
    dataPath: "C:\\Users\\Ana\\AppData\\Local\\node-haxball-client\\User Data\\Default",
  });
  assert.deepEqual(legacyPaths("/home/ana/.config/cvapp/Default", "cvapp", "/", "node-haxball-client"), {
    userData: "/home/ana/.config/node-haxball-client",
    dataPath: "/home/ana/.config/node-haxball-client/Default",
  });
  // A folder given with --user-data-dir (dev mode) has no app name in it: nothing to bring.
  assert.equal(legacyPaths("/repo/.nw-local-data/Default", "cvapp", "/", "node-haxball-client"), null);
  assert.equal(legacyPaths("/home/ana/.config/node-haxball-client/Default", "node-haxball-client", "/"), null);
});

test("stored values survive the trip through JSON, binary data included", async () => {
  const blob = new Blob([new Uint8Array([1, 2, 250])], { type: "audio/ogg" });
  const value = {
    name: "kit", n: 3, ok: true, none: null, list: [1, "a", { deep: new Date(5) }],
    blob, buffer: new Uint8Array([9, 8]).buffer, view: new Uint16Array([500, 600]),
    map: new Map([["k", 1]]), set: new Set(["x"]),
  };
  const json = JSON.parse(JSON.stringify(await encodeValue(value)));
  const back = decodeValue(json);
  assert.equal(back.name, "kit");
  assert.deepEqual(back.list[2].deep, new Date(5));
  assert.ok(back.blob instanceof Blob);
  assert.equal(back.blob.type, "audio/ogg");
  assert.deepEqual([...new Uint8Array(await back.blob.arrayBuffer())], [1, 2, 250]);
  assert.deepEqual([...new Uint8Array(back.buffer)], [9, 8]);
  assert.ok(back.view instanceof Uint16Array);
  assert.deepEqual([...back.view], [500, 600]);
  assert.deepEqual(back.map, new Map([["k", 1]]));
  assert.deepEqual(back.set, new Set(["x"]));
  assert.equal(await encodeValue("text"), "text");
  assert.equal(decodeValue(7), 7);
});

test("values made in another window (realm) are recognized too", async () => {
  // The export reads them in a hidden window: instanceof against this realm's classes fails there.
  const other = vm.runInNewContext("({ date: new Date(7), map: new Map([[1, 2]]), buffer: new Uint8Array([4, 5]).buffer, view: new Int8Array([-1]) })");
  assert.equal(other.date instanceof Date, false);
  const back = decodeValue(JSON.parse(JSON.stringify(await encodeValue(other))));
  assert.deepEqual(back.date, new Date(7));
  assert.deepEqual(back.map, new Map([[1, 2]]));
  assert.deepEqual([...new Uint8Array(back.buffer)], [4, 5]);
  assert.deepEqual([...back.view], [-1]);
  // A Blob-like object of another window (what the hidden page's IndexedDB gives).
  const foreignBlob = { type: "image/png", arrayBuffer: async () => new Uint8Array([1, 2]).buffer, [Symbol.toStringTag]: "Blob" };
  const decoded = decodeValue(JSON.parse(JSON.stringify(await encodeValue(foreignBlob))));
  assert.deepEqual([...new Uint8Array(await decoded.arrayBuffer())], [1, 2]);
  assert.equal(decoded.type, "image/png");
});

test("the old app counts as running while its lock is held", () => {
  const fake = (error) => ({
    openSync: () => { if (error) throw Object.assign(new Error(error), { code: error }); return 3; },
    closeSync: () => {},
  });
  assert.equal(isLegacyAppRunning("C:\\x", { platform: "win32", fsModule: fake("EBUSY") }), true);
  assert.equal(isLegacyAppRunning("C:\\x", { platform: "win32", fsModule: fake("ENOENT") }), false);
  assert.equal(isLegacyAppRunning("C:\\x", { platform: "win32", fsModule: fake(null) }), false);
  const link = (target) => ({ readlinkSync: () => target });
  // Linux: SingletonLock -> "<host>-<pid>"; this process is surely alive.
  assert.equal(isLegacyAppRunning("/x", { platform: "linux", fsModule: link(`box-${process.pid}`), hostname: "box" }), true);
  assert.equal(isLegacyAppRunning("/x", { platform: "linux", fsModule: link(`other-${process.pid}`), hostname: "box" }), false);
  assert.equal(isLegacyAppRunning("/x", { platform: "linux", fsModule: { readlinkSync: () => { throw new Error("ENOENT"); } }, hostname: "box" }), false);
});

test("folders are copied only where nothing is yet, and the originals stay", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nhc-legacy-"));
  try {
    const from = path.join(dir, "old", "addons");
    fs.mkdirSync(path.join(from, "plugins"), { recursive: true });
    fs.writeFileSync(path.join(from, "plugins", "a.js"), "old");
    const to = path.join(dir, "new", "addons");
    assert.equal(copyFolderIfMissing(from, to), true);
    assert.equal(fs.readFileSync(path.join(to, "plugins", "a.js"), "utf8"), "old");
    assert.equal(fs.readFileSync(path.join(from, "plugins", "a.js"), "utf8"), "old");
    // Not again over a folder that has something.
    fs.writeFileSync(path.join(to, "plugins", "a.js"), "new");
    assert.equal(copyFolderIfMissing(from, to), false);
    assert.equal(fs.readFileSync(path.join(to, "plugins", "a.js"), "utf8"), "new");
    assert.equal(copyFolderIfMissing(path.join(dir, "missing"), path.join(dir, "x")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
