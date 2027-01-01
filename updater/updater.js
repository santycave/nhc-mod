import child_process from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import stream from 'node:stream';

import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import semver from 'semver';
import AdmZip from 'adm-zip';
import https from "https";
import { MAX_PACKAGE_BYTES, MAX_REDIRECTS, checkInstallTarget, checkManifest, isAllowedDownloadUrl, packageFor } from './verify.js';

let platform = process.platform;
platform = /^win/.test(platform) ? 'win' : /^darwin/.test(platform) ? 'mac' : 'linux' + (process.arch == 'ia32' ? '32' : '64');

const USER_AGENT = "CVApp-updater";

function fetchManifest(url, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { "User-Agent": USER_AGENT } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error("Too many redirects"));
        return resolve(fetchManifest(new URL(res.headers.location, url).href, redirectsLeft - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP error: ${res.statusCode}`));
      }
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error(`Invalid manifest JSON: ${e.message}`));
        }
      });
    }).on("error", reject);
  });
}

// The response of a package download: https only, from GitHub releases, every redirect checked.
function getPackage(url, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    if (!isAllowedDownloadUrl(url)) return reject(new Error(`Refusing to download the update from ${url}`));
    https.get(url, { headers: { "User-Agent": USER_AGENT } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error("Too many redirects"));
        return resolve(getPackage(new URL(res.headers.location, url).href, redirectsLeft - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP error: ${res.statusCode}`));
      }
      resolve(res);
    }).on("error", reject);
  });
}

/**
 * @typedef {object} Platform
 * @property {string} url - The URL to the package
 * @property {string} execPath - The path to the executable
 */

/**
 * @typedef {object} Packages
 * @property {Platform} win - The Windows package
 * @property {Platform} mac - The macOS package
 * @property {Platform} linux32 - The Linux 32-bit package
 * @property {Platform} linux64 - The Linux 64-bit package
 */

/**
 * @typedef {object} Manifest
 * @property {string} name - The name of the application
 * @property {string} version - The current version of the application
 * @property {string} manifestUrl - The URL to the remote manifest file
 * @property {Packages} packages - The packages for the application
 */

/**
 * @typedef {object} UpdaterOptions
 * @property {string} temporaryDirectory - The path to a directory to download the updates to and unpack them in. Defaults to [`os.tmpdir()`](https://nodejs.org/api/os.html#os_os_tmpdir)
 */

class Updater {

  #manifest = {
    name: '',
    version: '',
    manifestUrl: '',
    packages: {}
  };

  /**
   * Creates new instance of Updater.
   * 
   * @constructor
   * @param {Manifest} manifest - See the [manifest schema](https://github.com/nwutils/updater?tab=readme-ov-file#manifest-schema).
   * @param {UpdaterOptions} options - Optional
   */
  constructor(manifest, options) {
    this.#manifest = manifest;
    this.options = {
      temporaryDirectory: options && options.temporaryDirectory || os.tmpdir()
    };
  }

  /**
  * Check the latest available version of the application by requesting the manifest specified in `manifestUrl`.
  *
  * @async
  * @method
  * @param {(error: Error|null, newerVersionExists: boolean, remoteManifest: object|null) => void} cb
  * @returns {void}
  */
  checkNewVersion(cb) {
    const currentVersion = this.#manifest.version;
    
    fetchManifest(this.#manifest.manifestUrl)
    .then((data) => {
      // Signed by the release key when package.json has "updateKey" (see verify.js).
      checkManifest(data, this.#manifest);
      const latestVersion = data.version;
      cb(null, semver.gt(latestVersion, currentVersion), data);
    })
    .catch((error) => {
      cb(error, false, null);
    });
    /*fetch(this.#manifest.manifestUrl)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`HTTP error: ${response.status}`);
        }
        return response.json();
      })
      .then((data) => {
        const latestVersion = data.version;

        cb(null, semver.gt(latestVersion, currentVersion), data);
      })
      .catch((error) => {
        cb(error, false, null);
      });*/
  }

  /**
   * Downloads the new app to a temorary folder.
   * 
   * @async
   * @method
   * @param {Manifest} newManifest - see [manifest schema](https://github.com/nwutils/updater?tab=readme-ov-file#manifest-schema) below
   * @returns {Promise.<string>}
   */
  async download(newManifest, onProgress) {
    const manifest = newManifest ?? this.#manifest;
    const pkg = packageFor(manifest, platform, this.#manifest);
    // A folder of its own each time: a fixed name in a shared temp folder could be prepared by
    // someone else (Linux) or left half-written by an earlier try.
    const dir = fs.mkdtempSync(path.join(this.options.temporaryDirectory, 'nhc-update-'));
    const destinationPath = path.join(dir, 'package.zip');

    const response = await getPackage(pkg.url);
    const totalBytes = parseInt(response.headers['content-length'], 10) || 0;
    if (totalBytes > MAX_PACKAGE_BYTES || (pkg.size && totalBytes && totalBytes !== pkg.size)) {
      response.destroy();
      throw new Error(`Unexpected update size: ${totalBytes} bytes`);
    }
    const hash = crypto.createHash('sha256');
    let receivedBytes = 0;
    response.on('data', (chunk) => {
      receivedBytes += chunk.length;
      hash.update(chunk);
      if (receivedBytes > MAX_PACKAGE_BYTES) response.destroy(new Error('The update is too big'));
      if (onProgress && totalBytes > 0) onProgress(Math.round((receivedBytes * 100) / totalBytes));
    });

    await stream.promises.pipeline(response, fs.createWriteStream(destinationPath));

    if (pkg.size && receivedBytes !== pkg.size) throw new Error('The update download is incomplete');
    if (pkg.sha256 && hash.digest('hex') !== pkg.sha256) throw new Error('The update download does not match the released package');
    return destinationPath;
  }

  /**
   * Returns executed application path.
   * 
   * @returns {string}
   */
  getAppPath() {
    let appPath = {
      mac: path.join(process.cwd(), '../../..'),
      win: path.dirname(process.execPath)
    };
    appPath.linux32 = appPath.win;
    appPath.linux64 = appPath.win;
    return appPath[platform];
  }

  /**
   * Returns current application executable.
   * 
   * @returns {string}
   */
  getAppExec() {
    return this.getAppExecAt(this.getAppPath());
  }

  /**
   * Returns the application executable path, assuming the app lives at `basePath`.
   * Useful after an install/copy, when the running process's own execPath
   * still points at the old (temp) location.
   *
   * @param {string} basePath
   * @returns {string}
   */
  getAppExecAt(basePath) {
    let exec = {
      mac: '',
      win: path.basename(process.execPath),
      linux32: path.basename(process.execPath),
      linux64: path.basename(process.execPath)
    };
    return path.join(basePath, exec[platform]);
  }

  /**
     * Will unpack the `filename` in temporary folder.
     * For Windows, [unzip](https://www.mkssoftware.com/docs/man1/unzip.1.asp) is used (which is [not signed](https://github.com/nwutils/updater/issues/68)).
     *
     * @param {string} filename
     * @param {function} cb - Callback arguments: error, unpacked directory
     * @param {object} manifest
     */
  unpack(filename, cb, manifest) {
    pUnpack[platform](filename, cb, manifest, this.options.temporaryDirectory);
  }
  /**
     * Runs installer
     * @param {string} appPath
     * @param {array} args - Arguments which will be passed when running the new app
     * @param {object} options - Optional
     * @returns {function}
     */
  runInstaller(appPath, args, options) {
    return pRun[platform].apply(this, arguments);
  }
  /**
     * Installs the app (copies current application to `copyPath`)
     * @param {string} copyPath
     * @param {function} cb - Callback arguments: error
     */
  install(copyPath, cb) {
    pInstall[platform].apply(this, arguments);
  }
  /**
     * Runs the app from original app executable path.
     * @param {string} execPath
     * @param {array} args - Arguments passed to the app being ran.
     * @param {object} options - Optional. See `spawn` from nodejs docs.
     *
     * Note: if this doesn't work, try `gui.Shell.openItem(execPath)` (see [node-webkit Shell](https://github.com/rogerwang/node-webkit/wiki/Shell)).
     */
  run(execPath, args, options) {
    pRun[platform].apply(this, arguments);
  }
}

/**
 * @private
 * @param {string} zipPath
 * @param {string} temporaryDirectory
 * @return {string}
 */
var getZipDestinationDirectory = function (zipPath) {
  // Next to the zip, in the download's own temp folder.
  return path.join(path.dirname(zipPath), 'app');
},

  /**
   * @private
   * @param {object} manifest
   * @return {string}
   */
  getExecPathRelativeToPackage = function (manifest) {
    // A plain file name (verify.js): the manifest can't point outside the package.
    var execPath = packageFor(manifest, platform).execPath;

    if (execPath) {
      return execPath;
    }
    else {
      var suffix = {
        win: '.exe',
        mac: '.app'
      };
      return manifest.name + (suffix[platform] || '');
    }
  };

  function chmodRecursive(dir, mode) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        chmodRecursive(fullPath, mode);
      } else if (entry.isFile()) {
        try { fs.chmodSync(fullPath, mode); } catch(e) {}
      }
    }
  }


var pUnpack = {
  /**
   * @private
   */
  mac: function (filename, cb, manifest, temporaryDirectory) {
    var args = arguments,
      extension = path.extname(filename),
      destination = path.join(temporaryDirectory, path.basename(filename, extension));

    if (!fs.existsSync(destination)) {
      fs.mkdirSync(destination);
    }

    if (extension === ".zip") {
      child_process.exec('unzip -xo "' + filename + '" >/dev/null', { cwd: destination }, function (err) {
        if (err) {
          console.log(err);
          return cb(err);
        }
        var appPath = path.join(destination, getExecPathRelativeToPackage(manifest));
        cb(null, appPath);
      })

    }
    else if (extension === ".dmg") {
      // just in case if something was wrong during previous mount
      child_process.exec('hdiutil unmount /Volumes/' + path.basename(filename, '.dmg'), function (err) {
        // create a CDR from the DMG to bypass any steps which require user interaction
        var cdrPath = filename.replace(/.dmg$/, '.cdr');
        child_process.exec('hdiutil convert "' + filename + '" -format UDTO -o "' + cdrPath + '"', function (err) {
          child_process.exec('hdiutil attach "' + cdrPath + '" -nobrowse', function (err) {
            if (err) {
              if (err.code == 1) {
                pUnpack.mac.apply(this, args);
              }
              return cb(err);
            }
            findMountPoint(path.basename(filename, '.dmg'), cb);
          });
        });
      });

      function findMountPoint(dmg_name, callback) {
        child_process.exec('hdiutil info', function (err, stdout) {
          if (err) return callback(err);
          var results = stdout.split("\n");
          var dmgExp = new RegExp(dmg_name + '$');
          for (var i = 0, l = results.length; i < l; i++) {
            if (results[i].match(dmgExp)) {
              var mountPoint = results[i].split("\t").pop();
              var fileToRun = path.join(mountPoint, dmg_name + ".app");
              return callback(null, fileToRun);
            }
          }
          callback(Error("Mount point not found"));
        })
      }
    }
  },
  /**
   * @private
   */
  win: function (filename, cb, manifest) {
    var destinationDirectory = getZipDestinationDirectory(filename)
    try {
      fs.rmSync(destinationDirectory, { recursive: true, force: true });

      const zip = new AdmZip(filename);
      zip.extractAllTo(destinationDirectory, true);

      const execPath = path.join(destinationDirectory, getExecPathRelativeToPackage(manifest));
      if (!fs.existsSync(execPath)) throw new Error(`The update has no ${path.basename(execPath)}`);
      cb(null, execPath);
    } catch (err) {
      cb(err);
    }
  },
  /**
   * @private
   */
  linux32: function (filename, cb, manifest) {
    var destinationDirectory = getZipDestinationDirectory(filename)
    try {
      fs.rmSync(destinationDirectory, { recursive: true, force: true });

      const zip = new AdmZip(filename);
      zip.extractAllTo(destinationDirectory, true);

      chmodRecursive(destinationDirectory, '755');

      const execPath = path.join(destinationDirectory, getExecPathRelativeToPackage(manifest));
      if (!fs.existsSync(execPath)) throw new Error(`The update has no ${path.basename(execPath)}`);
      cb(null, execPath);
    } catch (err) {
      cb(err);
    }
  }
};
pUnpack.linux64 = pUnpack.linux32;



var pRun = {
  /**
   * @private
   */
  mac: function (appPath, args, options, cb) {
    //spawn
    if (args && args.length) {
      args = [appPath].concat('--args', args);
    } else {
      args = [appPath];
    }
    return run('open', args, options, cb);
  },
  /**
   * @private
   */
  win: function (appPath, args, options, cb) {
    // Windows-specific: retry on EBUSY, since this is commonly called
    // right after the exe was freshly copied by install().
    return runWithRetry(appPath, args, options, cb);
  },
  /**
   * @private
   */
  linux32: function (execPath, args, options, cb) {
    // The executable it is given: the new version's may have another name than the running one.
    try {
      fs.chmodSync(execPath, '755');
    } catch (err) {
      if (cb) cb(err);
      return null;
    }
    options = { ...options, cwd: path.dirname(execPath) };
    return run(execPath, args, options, cb);
  }
};

pRun.linux64 = pRun.linux32;

/**
 * @private
 */
function run(path, args, options, cb) {
  var opts = {
    detached: true
  };
  for (var key in options) {
    opts[key] = options[key];
  }

  // On Windows, spawn() can throw *synchronously* (instead of emitting
  // 'error') for errors like EBUSY/EACCES, e.g. right after a file was
  // just copied and is briefly locked by the OS/AV. Catch that too.
  var sp;
  try {
    sp = child_process.spawn(path, args, opts);
  } catch (err) {
    if (cb) cb(err);
    return null;
  }

  if (cb) {
    var called = false;
    sp.once('error', function (err) {
      if (called) return;
      called = true;
      cb(err);
    });
    // 'spawn' fires once the child process has actually started.
    sp.once('spawn', function () {
      if (called) return;
      called = true;
      cb(null, sp);
    });
  }

  sp.unref();
  return sp;
}

/**
 * Same as `run`, but retries on transient "file is busy" errors
 * (EBUSY/ETXTBSY), which commonly happen on Windows right after a
 * freshly-copied executable is spawned — the OS or an antivirus's
 * real-time scan of the new, unsigned binary can hold a lock on it
 * for several seconds before releasing it.
 *
 * Uses exponential backoff so it resolves quickly on fast machines
 * but still tolerates slow ones: starts at ~250ms between attempts,
 * grows up to a 2s cap, and keeps trying for up to `maxWaitMs`
 * (default 20s) of total elapsed wait time before giving up.
 *
 * @private
 */
function runWithRetry(path, args, options, cb, retryOpts) {
  retryOpts = retryOpts || {};
  var maxWaitMs = retryOpts.maxWaitMs !== undefined ? retryOpts.maxWaitMs : 20000;
  var delayMs = retryOpts.delayMs !== undefined ? retryOpts.delayMs : 250;
  var maxDelayMs = retryOpts.maxDelayMs !== undefined ? retryOpts.maxDelayMs : 2000;
  var elapsedMs = retryOpts.elapsedMs !== undefined ? retryOpts.elapsedMs : 0;

  run(path, args, options, function (err, sp) {
    if (err) {
      if ((err.code === 'EBUSY' || err.code === 'ETXTBSY') && elapsedMs < maxWaitMs) {
        setTimeout(function () {
          runWithRetry(path, args, options, cb, {
            maxWaitMs: maxWaitMs,
            delayMs: Math.min(Math.round(delayMs * 1.4), maxDelayMs),
            maxDelayMs: maxDelayMs,
            elapsedMs: elapsedMs + delayMs
          });
        }, delayMs);
        return;
      }
      if (cb) cb(err);
      return;
    }
    if (cb) cb(null, sp);
  });
}

/**
 * @private
 * Recursively copies `from` into `to`, resolving only once every file has
 * actually finished being written to disk (unlike the old `ncp`-based
 * implementation, which could invoke its callback before all copies
 * completed on directories with many files).
 *
 * @param {string} from
 * @param {string} to
 * @param {function} cb - Callback arguments: error
 */
function copyAppDir(from, to, cb) {
  fsp.cp(from, to, { recursive: true, force: true, errorOnExist: false })
    .then(() => cb())
    .catch((err) => cb(err));
}

// Windows: the executable of the app's old name (node-haxball-client.exe), left in the folder by
// the first update to CVApp, is replaced by a copy of the new one, so shortcuts and pinned
// taskbar icons made for it keep starting the app (an NW.js executable must match its nw.dll).
// Linux ships a launcher script with the old name instead (scripts/legacy-launcher.sh).
const LEGACY_EXECUTABLES = ['nhcmod.exe', 'node-haxball-client.exe'];
function refreshLegacyExecutables(dir, execName) {
  for (const name of LEGACY_EXECUTABLES) {
    const legacy = path.join(dir, name);
    if (name === execName || !fs.existsSync(legacy)) continue;
    try {
      fs.copyFileSync(path.join(dir, execName), legacy);
    } catch (err) {
      console.error(`Could not update ${name}:`, err.message);
    }
  }
}

// The new version is copied over the installed one, without deleting anything first: the install
// folder may hold the player's own files (themes, resolutions.json), or other files when the zip
// was unpacked into a folder like Downloads. checkInstallTarget refuses folders that are not an
// installed copy of the app.
var pInstall = {
  /**
   * @private
   */
  mac: function (to, cb) {
    copyAppDir(this.getAppPath(), to, cb);
  },
  /**
   * @private
   */
  win: function (to, cb) {
    var self = this;
    try {
      to = checkInstallTarget(to);
    } catch (err) {
      return cb(err);
    }
    // The old version may still be closing and holding its files: try for a few seconds.
    var triesLeft = 50;
    (function tryCopy() {
      copyAppDir(self.getAppPath(), to, function (err) {
        if (err && --triesLeft > 0) return setTimeout(tryCopy, 200);
        if (!err) refreshLegacyExecutables(to, path.basename(process.execPath));
        cb(err);
      });
    })();
  },
  /**
   * @private
   */
  linux32: function (to, cb) {
    try {
      to = checkInstallTarget(to);
    } catch (err) {
      return cb(err);
    }
    copyAppDir(this.getAppPath(), to, cb);
  }
};
pInstall.linux64 = pInstall.linux32;

export default Updater;