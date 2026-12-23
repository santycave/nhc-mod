// What makes an update safe to install (used by updater.js and scripts/release-manifest.js).
//
// The release workflow signs manifest.json with an Ed25519 key kept as a GitHub secret
// (UPDATE_SIGNING_KEY); the app has the public half in package.json ("updateKey"). A signed
// manifest gives each package's sha256 and size, so a zip is only unpacked when it is exactly the
// one that was released, wherever it was downloaded from. Without "updateKey" (until the key is
// made: `node scripts/release-manifest.js keygen`), the manifest is not checked, but the download
// still must match the sha256 the manifest gives.
import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Where packages may be downloaded from: GitHub releases and the hosts they redirect to.
const DOWNLOAD_HOSTS = [/^github\.com$/, /^[\w-]+\.githubusercontent\.com$/];
export const MAX_REDIRECTS = 5;
// Bigger than any build (the Windows zip is ~150 MB), small enough to stop an endless download.
export const MAX_PACKAGE_BYTES = 1024 * 1024 * 1024;

export function isAllowedDownloadUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" && DOWNLOAD_HOSTS.some((host) => host.test(parsed.hostname));
}

// The same JSON for the same data, whatever the order of its keys: what is signed.
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const signedPart = (manifest) => {
  const { signature: _signature, ...rest } = manifest;
  return Buffer.from(canonicalJson(rest), "utf8");
};

// Keys are base64 DER: SPKI for the public key, PKCS#8 for the private one.
export function generateSigningKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKey: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  };
}

export function signManifest(manifest, privateKeyBase64) {
  const key = crypto.createPrivateKey({ key: Buffer.from(privateKeyBase64.trim(), "base64"), format: "der", type: "pkcs8" });
  return { ...manifest, signature: crypto.sign(null, signedPart(manifest), key).toString("base64") };
}

export function isManifestSigned(manifest, publicKeyBase64) {
  if (typeof manifest?.signature !== "string") return false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKeyBase64, "base64"), format: "der", type: "spki" });
    return crypto.verify(null, signedPart(manifest), key, Buffer.from(manifest.signature, "base64"));
  } catch {
    return false;
  }
}

// Throws unless the remote manifest can be trusted by an app whose package.json is `local`.
export function checkManifest(remote, local) {
  if (!remote || typeof remote.version !== "string") throw new Error("The update information is broken");
  if (local.updateKey && !isManifestSigned(remote, local.updateKey)) {
    throw new Error("The update information is not signed by NHCmod's release key");
  }
}

// The package of this platform in a manifest, checked: { url, sha256, size, execPath }.
export function packageFor(manifest, platform, local = {}) {
  const pkg = manifest?.packages?.[platform];
  if (!pkg || !isAllowedDownloadUrl(pkg.url)) throw new Error(`No valid ${platform} package in the update information`);
  const sha256 = typeof pkg.sha256 === "string" && /^[0-9a-f]{64}$/i.test(pkg.sha256) ? pkg.sha256.toLowerCase() : null;
  // With a release key the hash is required (the manifest is signed, so it is the released one).
  if (local.updateKey && !sha256) throw new Error("The update information has no checksum for this package");
  const size = Number.isSafeInteger(pkg.size) && pkg.size > 0 ? pkg.size : null;
  return { url: pkg.url, sha256, size, execPath: safeExecName(pkg.execPath) };
}

// An executable name from the manifest: a plain file name, never a path.
export function safeExecName(name) {
  if (typeof name !== "string" || !name || name !== path.basename(name) || name === "." || name === ".." || /[\\/:]/.test(name)) return null;
  return name;
}

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

// The folder an update is installed into (--update-install=<dir>, from the app that started it):
// the folder of an installed copy of the app, never a drive root or the home folder.
export function checkInstallTarget(dir, { fsModule = fs, home = os.homedir() } = {}) {
  if (typeof dir !== "string" || !path.isAbsolute(dir)) throw new Error(`Not a full path: ${dir}`);
  const resolved = path.resolve(dir);
  if (path.parse(resolved).root === resolved || resolved === path.resolve(home)) throw new Error(`Refusing to install into ${resolved}`);
  if (!fsModule.statSync(resolved).isDirectory()) throw new Error(`Not a folder: ${resolved}`);
  // A build keeps the app in package.nw next to the executable.
  if (!["package.nw", "package.json"].some((name) => fsModule.existsSync(path.join(resolved, name)))) {
    throw new Error(`No installed app in ${resolved}`);
  }
  return resolved;
}
