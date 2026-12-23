import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  canonicalJson, checkInstallTarget, checkManifest, generateSigningKeys, isAllowedDownloadUrl,
  isManifestSigned, packageFor, safeExecName, sha256File, signManifest,
} from "../updater/verify.js";
import { signedIfKey, withChecksums } from "../scripts/release-manifest.js";

const SHA = "a".repeat(64);
const manifest = (extra = {}) => ({
  name: "app",
  version: "9.0.0",
  packages: {
    win: { url: "https://github.com/me/app/releases/download/latest/app-win.zip", sha256: SHA, size: 10, execPath: "app.exe" },
  },
  ...extra,
});

test("packages are only downloaded over https from GitHub", () => {
  assert.equal(isAllowedDownloadUrl("https://github.com/me/app/releases/download/latest/a.zip"), true);
  assert.equal(isAllowedDownloadUrl("https://objects.githubusercontent.com/x"), true);
  assert.equal(isAllowedDownloadUrl("https://release-assets.githubusercontent.com/x"), true);
  assert.equal(isAllowedDownloadUrl("http://github.com/me/app/a.zip"), false);
  assert.equal(isAllowedDownloadUrl("https://github.com.evil.example/a.zip"), false);
  assert.equal(isAllowedDownloadUrl("https://evil.example/github.com/a.zip"), false);
  assert.equal(isAllowedDownloadUrl("file:///C:/a.zip"), false);
  assert.equal(isAllowedDownloadUrl("not a url"), false);
});

test("a signed manifest verifies, and any change breaks the signature", () => {
  const { publicKey, privateKey } = generateSigningKeys();
  const signed = signManifest(manifest(), privateKey);
  assert.equal(isManifestSigned(signed, publicKey), true);
  // Key order does not matter: the canonical JSON is signed.
  const reordered = { packages: signed.packages, signature: signed.signature, version: signed.version, name: signed.name };
  assert.equal(isManifestSigned(reordered, publicKey), true);
  assert.equal(isManifestSigned({ ...signed, version: "9.0.1" }, publicKey), false);
  const otherUrl = structuredClone(signed);
  otherUrl.packages.win.url = "https://github.com/evil/app/releases/download/latest/app-win.zip";
  assert.equal(isManifestSigned(otherUrl, publicKey), false);
  assert.equal(isManifestSigned(manifest(), publicKey), false);
  assert.equal(isManifestSigned(signed, generateSigningKeys().publicKey), false);
  assert.equal(isManifestSigned({ ...signed, signature: "garbage" }, publicKey), false);
  assert.equal(canonicalJson({ b: 1, a: [1, { d: 2, c: 3 }] }), '{"a":[1,{"c":3,"d":2}],"b":1}');
});

test("checkManifest requires the signature only when the app has a release key", () => {
  const { publicKey, privateKey } = generateSigningKeys();
  assert.doesNotThrow(() => checkManifest(manifest(), {}));
  assert.throws(() => checkManifest(manifest(), { updateKey: publicKey }), /not signed/);
  assert.doesNotThrow(() => checkManifest(signManifest(manifest(), privateKey), { updateKey: publicKey }));
  assert.throws(() => checkManifest(null, {}));
});

test("packageFor checks the URL, the hash and the executable name", () => {
  assert.deepEqual(packageFor(manifest(), "win"), {
    url: manifest().packages.win.url, sha256: SHA, size: 10, execPath: "app.exe",
  });
  assert.throws(() => packageFor(manifest(), "linux64"));
  const http = manifest();
  http.packages.win.url = "http://github.com/me/app.zip";
  assert.throws(() => packageFor(http, "win"));
  const noHash = manifest();
  delete noHash.packages.win.sha256;
  assert.equal(packageFor(noHash, "win").sha256, null);
  assert.throws(() => packageFor(noHash, "win", { updateKey: "x" }), /checksum/);
  const escape = manifest();
  escape.packages.win.execPath = "../../Windows/System32/cmd.exe";
  assert.equal(packageFor(escape, "win").execPath, null);
  assert.equal(safeExecName("nhcmod"), "nhcmod");
  for (const bad of ["..", ".", "a/b", "a\\b", "C:x.exe", "", null, 5]) assert.equal(safeExecName(bad), null, String(bad));
});

test("an update is only installed into a folder holding the app", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nhc-install-"));
  try {
    assert.throws(() => checkInstallTarget(dir), /No installed app/);
    fs.mkdirSync(path.join(dir, "package.nw"));
    assert.equal(checkInstallTarget(dir), path.resolve(dir));
    assert.throws(() => checkInstallTarget("relative/dir"), /full path/);
    assert.throws(() => checkInstallTarget(""), /full path/);
    assert.throws(() => checkInstallTarget(path.parse(dir).root), /Refusing/);
    assert.throws(() => checkInstallTarget(dir, { home: dir }), /Refusing/);
    assert.throws(() => checkInstallTarget(path.join(dir, "missing")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the release manifest gets each package's sha256 and size, and is signed when there is a key", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nhc-release-"));
  try {
    fs.writeFileSync(path.join(dir, "nhcmod-win.zip"), "abc");
    const base = { name: "app", version: "1.0.0", packages: { win: { url: "https://github.com/x" }, linux64: { url: "https://github.com/y" } } };
    const withSums = await withChecksums(base, dir);
    assert.deepEqual(withSums.packages.win, { url: "https://github.com/x", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" });
    // A package that is not in the release keeps no checksum.
    assert.deepEqual(withSums.packages.linux64, { url: "https://github.com/y" });
    assert.equal(await sha256File(path.join(dir, "nhcmod-win.zip")), withSums.packages.win.sha256);

    const { publicKey, privateKey } = generateSigningKeys();
    assert.equal(isManifestSigned(signedIfKey(withSums, {}, privateKey), publicKey), true);
    assert.equal(signedIfKey(withSums, {}, undefined).signature, undefined);
    assert.throws(() => signedIfKey(withSums, { updateKey: publicKey }, undefined), /UPDATE_SIGNING_KEY/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
