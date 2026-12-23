// Release helpers for .github/workflows/release.yml (they also work locally).
//
//   node scripts/release-manifest.js set-repo <owner/repo>
//     Points package.json's manifestUrl and package URLs to that repository's "latest" release,
//     so the builds check for updates where they are published (e.g. a fork).
//   node scripts/release-manifest.js manifest <output file>
//     Writes the manifest.json the updaters read, from package.json (name, version, packages), with
//     the sha256 and size of each package found next to it, signed with the UPDATE_SIGNING_KEY
//     environment variable (required once package.json has "updateKey", see updater/verify.js).
//   node scripts/release-manifest.js keygen [private key file]
//     Makes the release signing key: the public half goes into package.json ("updateKey"), the
//     private half into the file (default ../nhcmod-update-signing-key.txt, outside the repository),
//     to be stored as the UPDATE_SIGNING_KEY secret of the repository and nowhere else.
//   node scripts/release-manifest.js check-tag <tag>
//     Fails unless the tag is "v" + package.json's version.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { generateSigningKeys, sha256File, signManifest } from "../updater/verify.js";

// Installed apps read RELEASE_TAG/manifest.json (manifestUrl in their package.json, fixed in every
// install: the tag and that file name must never change) and download the files the manifest
// names. So the package names can change, as they did from node-haxball-client-*.zip to
// nhcmod-*.zip; apps of the old repository name are redirected here by GitHub.
export const RELEASE_TAG = "latest";
export const ASSETS = {
  win: "nhcmod-win.zip",
  linux64: "nhcmod-linux.zip",
  android: "nhcmod-android.apk",
};
// The executable in each package. Apps up to 2.2.1 started "<manifest name>.exe" when the
// manifest had none (updater/updater.js), so it is always given.
export const EXEC_PATHS = { win: "nhcmod.exe", linux64: "nhcmod" };

const releaseUrl = (repo, file) => `https://github.com/${repo}/releases/download/${RELEASE_TAG}/${file}`;

export function withRepo(pkg, repo) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`Invalid repository: ${repo}`);
  const packages = Object.fromEntries(Object.entries(ASSETS).map(([platform, file]) => [
    platform,
    { url: releaseUrl(repo, file), ...(EXEC_PATHS[platform] ? { execPath: EXEC_PATHS[platform] } : {}) },
  ]));
  return { ...pkg, manifestUrl: releaseUrl(repo, "manifest.json"), packages };
}

export function makeManifest(pkg) {
  for (const platform of Object.keys(ASSETS)) {
    if (!pkg.packages?.[platform]?.url) throw new Error(`package.json has no packages.${platform}.url`);
  }
  return { name: pkg.name, version: pkg.version, packages: pkg.packages };
}

// The manifest with the sha256 and size of each package that is in `dir` (the release files).
export async function withChecksums(manifest, dir) {
  const packages = { ...manifest.packages };
  for (const [platform, file] of Object.entries(ASSETS)) {
    const full = path.join(dir, file);
    if (!packages[platform] || !fs.existsSync(full)) continue;
    packages[platform] = { ...packages[platform], sha256: await sha256File(full), size: fs.statSync(full).size };
  }
  return { ...manifest, packages };
}

export function signedIfKey(manifest, pkg, signingKey) {
  if (signingKey) return signManifest(manifest, signingKey);
  if (pkg.updateKey) throw new Error("package.json has an updateKey: set the UPDATE_SIGNING_KEY secret to sign the release");
  return manifest;
}

async function main([command, arg]) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const pkgPath = path.join(root, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (command === "set-repo") {
    fs.writeFileSync(pkgPath, JSON.stringify(withRepo(pkg, arg), null, 2) + "\n");
    console.log(`Updates point to ${arg}`);
  } else if (command === "manifest") {
    const manifest = signedIfKey(await withChecksums(makeManifest(pkg), path.dirname(path.resolve(arg))), pkg, process.env.UPDATE_SIGNING_KEY);
    fs.writeFileSync(arg, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`Wrote ${arg} (version ${pkg.version}${manifest.signature ? ", signed" : ", NOT signed"})`);
  } else if (command === "keygen") {
    const keyFile = path.resolve(arg ?? path.join(root, "..", "nhcmod-update-signing-key.txt"));
    if (fs.existsSync(keyFile)) throw new Error(`${keyFile} already exists`);
    const { publicKey, privateKey } = generateSigningKeys();
    fs.writeFileSync(keyFile, privateKey + "\n", { mode: 0o600 });
    fs.writeFileSync(pkgPath, JSON.stringify({ ...pkg, updateKey: publicKey }, null, 2) + "\n");
    console.log(`package.json now has the public key. The private key is in ${keyFile}:`);
    console.log("store it as the UPDATE_SIGNING_KEY secret of the repository (Settings > Secrets > Actions), keep a copy offline and delete that file.");
  } else if (command === "check-tag") {
    if (arg !== `v${pkg.version}`) throw new Error(`Tag ${arg} does not match package.json version ${pkg.version}`);
    console.log(`Releasing ${pkg.version}`);
  } else {
    throw new Error("Usage: release-manifest.js set-repo <owner/repo> | manifest <file> | keygen [key file] | check-tag <tag>");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
