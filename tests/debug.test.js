import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import {
  LEVELS, captureConsole, createLogCore, describe, describeErrorEvent, fileStamp, firstSighting, formatEntry, makeEntry,
} from '../debug/logCore.js';
import { SIMULATED_CRASH, describeMinidump, readAnnotation, summarizeMinidump } from '../debug/minidump.js';
import { createDebugSession, crashReportText, hideHome } from '../debug/debugSession.js';

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nhc-debug-'));

// A small but valid minidump: an access violation at nvwgf2umx.dll+0x1234 in a "gpu-process".
function fakeMinidump({ process = 'gpu-process', code = 0xC0000005, module = 'C:\\Windows\\nvwgf2umx.dll', base = 0x7ff800000000n, offset = 0x1234n } = {}) {
  const exceptionAt = 32 + 2 * 12;
  const modulesAt = exceptionAt + 168;
  const nameAt = modulesAt + 4 + 108;
  const name = Buffer.from(module, 'utf16le');
  const annotationsAt = (nameAt + 4 + name.length + 2 + 3) & ~3; // aligned, as Crashpad writes them
  const buf = Buffer.alloc(annotationsAt + 64);
  buf.write('MDMP', 0, 'latin1');
  buf.writeUInt32LE(2, 8);
  buf.writeUInt32LE(32, 12);
  buf.writeUInt32LE(6, 32); // exception stream
  buf.writeUInt32LE(168, 36);
  buf.writeUInt32LE(exceptionAt, 40);
  buf.writeUInt32LE(4, 44); // module list
  buf.writeUInt32LE(112, 48);
  buf.writeUInt32LE(modulesAt, 52);
  buf.writeUInt32LE(code, exceptionAt + 8);
  buf.writeBigUInt64LE(base + offset, exceptionAt + 24);
  buf.writeUInt32LE(1, modulesAt);
  buf.writeBigUInt64LE(base, modulesAt + 4);
  buf.writeUInt32LE(0x100000, modulesAt + 4 + 8);
  buf.writeUInt32LE(nameAt, modulesAt + 4 + 20);
  buf.writeUInt32LE(0xFEEF04BD, modulesAt + 4 + 24);
  buf.writeUInt32LE((31 << 16) | 0, modulesAt + 4 + 32);
  buf.writeUInt32LE((15 << 16) | 5222, modulesAt + 4 + 36);
  buf.writeUInt32LE(name.length, nameAt);
  name.copy(buf, nameAt + 4);
  // Crashpad annotation "ptype" = process.
  buf.writeUInt32LE(5, annotationsAt);
  buf.write('ptype', annotationsAt + 4, 'latin1');
  buf.writeUInt32LE(process.length, annotationsAt + 12);
  buf.write(process, annotationsAt + 16, 'latin1');
  return buf;
}

// Writes a dump into the user data's Crashpad folder, dated `time`.
function writeDump(userDataDir, name, time, options) {
  const dir = path.join(userDataDir, 'Crashpad', 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, fakeMinidump(options));
  fs.utimesSync(file, new Date(time), new Date(time));
  return file;
}

const session = (userDataDir, options = {}) => createDebugSession({ userDataDir, appVersion: '9.9.9', intervals: false, ...options });

test('describe prints what the console would: errors with stacks, objects as JSON, cycles cut', () => {
  const error = new TypeError('x is undefined');
  assert.match(describe(error), /^TypeError: x is undefined\n\s+at /);
  const cyclic = { a: 1, list: [1, 2] };
  cyclic.self = cyclic;
  assert.equal(describe(cyclic), '{"a":1,"list":[1,2],"self":"[circular]"}');
  assert.equal(describe('plain'), 'plain');
  assert.equal(describe(undefined), 'undefined');
  assert.equal(describe(function named() {}), '[function named]');
  assert.match(describe('x'.repeat(5000)), /more characters\)$/);
});

test('an entry keeps its first line as the message and the rest as the detail', () => {
  const entry = makeEntry('error', 'room', 'Oops\n  at a\n  at b', 'more', 1000);
  assert.equal(entry.message, 'Oops');
  assert.equal(entry.detail, '  at a\n  at b\nmore');
  assert.match(formatEntry(entry), /ERROR \[room\] Oops\n {4} {2}at a\n {4} {2}at b\n {4}more$/);
  assert.equal(makeEntry('nonsense', '', 'x').level, 'info');
});

test('the log counts a repeated line instead of writing it again, and skips levels below its minimum', () => {
  let time = 0;
  const written = [];
  let min = LEVELS.info;
  const core = createLogCore({ now: () => time, minLevel: () => min, write: (text) => written.push(text) });
  assert.equal(core.log('debug', 'a', 'hidden'), null);
  core.log('warn', 'gpu', 'same');
  time = 100;
  core.log('warn', 'gpu', 'same');
  core.log('warn', 'gpu', 'same');
  core.log('info', 'gpu', 'other');
  assert.equal(core.entries().length, 2);
  assert.equal(core.entries()[0].repeats, 2);
  assert.deepEqual(written.map((line) => line.replace(/^\S+ \S+ /, '')), ['WARN  [gpu] same', '    (the line above repeated 2 more times)', 'INFO  [gpu] other']);
  // Long after, the same line is written again.
  time = 60000;
  core.log('info', 'gpu', 'other');
  assert.equal(core.entries().length, 3);
  min = LEVELS.debug;
  assert.ok(core.log('debug', 'a', 'shown'));
});

test('the console goes to the log and keeps printing', () => {
  const printed = [];
  const fakeConsole = { log: (...a) => printed.push(['log', ...a]), error: (...a) => printed.push(['error', ...a]) };
  const core = createLogCore();
  captureConsole(fakeConsole, core.log, () => LEVELS.info);
  captureConsole(fakeConsole, core.log, () => LEVELS.info); // a second time changes nothing
  fakeConsole.log('quiet');
  fakeConsole.error('Failed:', new Error('boom'));
  assert.deepEqual(printed.map((p) => p[0]), ['log', 'error']);
  const entries = core.entries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'error');
  assert.match(entries[0].message, /^Failed: Error: boom$/);
  assert.match(entries[0].detail, /at /);
});

test('stacks show the app files as app:/ and an error reported twice is logged once', () => {
  const entry = makeEntry('error', 'window', 'x', 'at Foo (chrome-extension://abflfpjgieknlicohhokcapmiabamimo/dist/assets/Root-1.js:1:2)');
  assert.equal(entry.detail, 'at Foo (app:/dist/assets/Root-1.js:1:2)');
  const seen = new WeakSet();
  const error = new Error('twice');
  assert.equal(firstSighting(seen, error), true);
  assert.equal(firstSighting(seen, error), false);
  assert.equal(firstSighting(seen, 'a string reason'), true);
  assert.equal(firstSighting(seen, 'a string reason'), true);
});

test('window errors and rejections are described with where they happened', () => {
  const [message, detail] = describeErrorEvent({ type: 'error', message: 'Uncaught ReferenceError: y', filename: 'app.js', lineno: 3, colno: 7 });
  assert.equal(message, 'Uncaught ReferenceError: y');
  assert.equal(detail, 'at app.js:3:7');
  const [rejected] = describeErrorEvent({ type: 'unhandledrejection', reason: new Error('nope') });
  assert.equal(rejected, 'Unhandled promise rejection: Error: nope');
});

test('a minidump says which process crashed, how and in which module', () => {
  const summary = summarizeMinidump(fakeMinidump());
  assert.equal(summary.process, 'gpu-process');
  assert.equal(summary.exception.code, '0xC0000005');
  assert.equal(summary.exception.module, 'nvwgf2umx.dll');
  assert.equal(summary.exception.moduleVersion, '31.0.15.5222');
  assert.equal(summary.exception.offset, '0x1234');
  assert.equal(describeMinidump(summary), 'gpu-process process: access violation (0xC0000005) in nvwgf2umx.dll 31.0.15.5222 +0x1234');
  assert.equal(readAnnotation(fakeMinidump({ process: 'renderer' }), 'ptype'), 'renderer');
  const simulated = summarizeMinidump(fakeMinidump({ code: SIMULATED_CRASH }));
  assert.equal(simulated.simulated, true);
  assert.match(describeMinidump(simulated), /no crash, a diagnostic report Chromium saved while running \(0x0517A7ED\)$/);
  assert.equal(summary.simulated, false);
  assert.equal(summarizeMinidump(Buffer.from('not a dump at all, just some text here')), null);
  // An address outside every module.
  const outside = summarizeMinidump(fakeMinidump({ offset: 0x200000n }));
  assert.equal(outside.exception.module, null);
  assert.match(describeMinidump(outside), / at 0x7FF800200000$/);
});

test('each run writes its own log; debug mode is saved and --debug forces it', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s1 = session(dir);
  s1.debug('test', 'not written');
  s1.info('test', 'written');
  s1.setDebugMode(true);
  s1.debug('test', 'now written');
  s1.markClean();
  s1.dispose();
  const text = fs.readFileSync(s1.paths.logFile, 'utf8');
  assert.match(text, /^=== NHCmod 9\.9\.9: run started /);
  assert.doesNotMatch(text, /not written/);
  assert.match(text, /INFO {2}\[test\] written/);
  assert.match(text, /DEBUG \[test\] now written/);
  assert.match(text, /Run ended normally/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'Debug', 'settings.json'), 'utf8')), { debugMode: true });

  const s2 = session(dir);
  assert.equal(s2.debugMode, true);
  assert.equal(s2.previousCrash, null);
  s2.setDebugMode(false);
  s2.markClean();
  s2.dispose();
  const s3 = session(dir, { argv: ['--debug'] });
  assert.equal(s3.debugMode, true);
  assert.equal(s3.debugModeForced, true);
  s3.markClean();
  s3.dispose();
});

test('a run that did not end cleanly is reported at the next start, with its log, state and dumps', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let time = Date.parse('2026-12-22T20:00:00Z');
  const now = () => time;
  const crashed = session(dir, { now });
  crashed.info('room', 'Joined "Futsal"');
  crashed.setInfo('page', '/Game');
  crashed.setInfo('gpu', 'ANGLE (Test GPU)');
  time += 60000;
  crashed.tick();
  crashed.dispose(); // no markClean: the process died
  const dump = writeDump(dir, 'a.dmp', time + 1000, { process: 'renderer' });
  writeDump(dir, 'old.dmp', time - 3600000); // before that run: not its dump

  time += 120000;
  const next = session(dir, { now });
  t.after(() => next.dispose());
  const crash = next.previousCrash;
  assert.ok(crash);
  assert.equal(crash.kind, 'closed');
  assert.match(crash.title, /^The client closed without finishing normally\. It crashed \(renderer process: access violation/);
  assert.deepEqual(fs.readdirSync(crash.dir).sort(), ['a.dmp', 'log.txt', 'meta.json', 'report.txt']);
  assert.ok(fs.statSync(path.join(crash.dir, 'a.dmp')).size === fs.statSync(dump).size);
  const report = fs.readFileSync(crash.file, 'utf8');
  assert.match(report, /Page: \/Game/);
  assert.match(report, /GPU: ANGLE \(Test GPU\)/);
  assert.match(report, /a\.dmp: renderer process: access violation \(0xC0000005\) in nvwgf2umx\.dll/);
  assert.match(report, /INFO {2}\[room\] Joined "Futsal"/);
  assert.match(report, /last sign of life/);
  assert.equal(next.listCrashes().length, 1);
  // The next start does not report it again.
  next.markClean();
  next.dispose();
  const third = session(dir, { now });
  assert.equal(third.previousCrash, null);
  third.dispose();
});

test('without a dump, an unclean end is still reported (killed, froze or shut down)', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  session(dir).dispose();
  const next = session(dir);
  assert.match(next.previousCrash.title, /without a crash dump, froze and was closed, or its process was ended/);
  assert.deepEqual(next.previousCrash.dumps, []);
  next.dispose();
});

test('a dump written while the client keeps running is reported once it is complete, then not again', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let time = Date.parse('2026-12-22T20:00:00Z');
  const now = () => time;
  writeDump(dir, 'older.dmp', time - 86400000);
  const run = session(dir, { now });
  const events = [];
  run.subscribe((event) => events.push(event.type));
  assert.equal(run.scanDumps(), null); // the older one belongs to another run
  writeDump(dir, 'gpu.dmp', time + 1000);
  time += 2000;
  assert.equal(run.scanDumps(), null); // too recent: Crashpad may still be writing it
  time += 10000;
  const crash = run.scanDumps();
  assert.equal(crash.kind, 'process');
  assert.match(crash.dumps[0], /^gpu\.dmp: gpu-process process/);
  assert.equal(run.scanDumps(), null);
  assert.ok(events.includes('crash'));
  // A dump Chromium saves without crashing is only a warning.
  writeDump(dir, 'diagnostic.dmp', time + 1000, { code: SIMULATED_CRASH });
  time += 10000;
  assert.equal(run.scanDumps(), null);
  assert.ok(run.entries().some((e) => e.level === 'warn' && /diagnostic report, nothing crashed/.test(e.message)));
  assert.equal(run.listCrashes().length, 1);
  run.markClean();
  run.dispose();
  const next = session(dir, { now });
  assert.equal(next.previousCrash, null);
  next.dispose();
});

test('a diagnostic dump does not make a clean run look crashed, nor an unclean one crashed with a dump', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let time = Date.parse('2026-12-22T20:00:00Z');
  const now = () => time;
  const clean = session(dir, { now });
  writeDump(dir, 'diagnostic.dmp', time + 1000, { code: SIMULATED_CRASH });
  time += 60000;
  clean.markClean();
  clean.dispose();
  time += 1000;
  const second = session(dir, { now });
  assert.equal(second.previousCrash, null);
  writeDump(dir, 'diagnostic2.dmp', time + 1000, { code: SIMULATED_CRASH });
  second.dispose(); // not clean
  time += 60000;
  const third = session(dir, { now });
  assert.match(third.previousCrash.title, /without a crash dump/);
  assert.deepEqual(third.previousCrash.dumps, []);
  third.dispose();
});

test('a flood of errors is limited too, and says how many lines it left out', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let time = Date.parse('2026-12-22T20:00:00Z');
  const run = session(dir, { now: () => time });
  for (let i = 0; i < 1000; i++) run.error('plugin', `failure number ${i}`);
  time += 1500;
  run.info('app', 'after the flood');
  run.markClean();
  run.dispose();
  const text = fs.readFileSync(run.paths.logFile, 'utf8');
  const errors = text.split('\n').filter((line) => line.includes('ERROR [plugin]')).length;
  assert.ok(errors > 300 && errors <= 400, `${errors} errors written`);
  assert.match(text, /\(\d+ lines not written: too many in one second\)/);
  assert.match(text, /after the flood/);
});

test('an interface crash saves a report with the error, where it happened and the last lines', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = session(dir);
  t.after(() => run.dispose());
  run.warn('gpu', 'before the crash');
  const crash = run.saveCrash({ error: 'TypeError: boom\n    at Thing (x.js:1:1)', componentStack: '\n    at Thing\n    at App' });
  assert.equal(crash.kind, 'interface');
  assert.match(path.basename(crash.dir), /-interface$/);
  const report = fs.readFileSync(crash.file, 'utf8');
  assert.match(report, /What happened: The interface crashed/);
  assert.match(report, /Error\n {4}TypeError: boom\n {8}at Thing/);
  assert.match(report, /Where in the interface\n {4}at Thing\n {4}at App/);
  assert.match(report, /WARN {2}\[gpu\] before the crash/);
  assert.equal(run.listCrashes()[0].error, 'TypeError: boom');
  run.deleteCrashes();
  assert.equal(run.listCrashes().length, 0);
});

test('the debug report zips the system, the last logs and the crash reports', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = session(dir);
  t.after(() => run.dispose());
  run.setInfo('settings', 'WebGPU on');
  run.saveCrash({ error: 'Error: x' });
  // A long log goes in with its start and end.
  fs.writeFileSync(path.join(run.paths.logs, '2026-01-01_00-00-00.log'), `START${'x'.repeat(5 * 1024 * 1024)}END`);
  const file = run.exportReport('User agent: test');
  const zip = new AdmZip(file);
  const names = zip.getEntries().map((e) => e.entryName.replace(/\\/g, '/')).sort();
  assert.ok(names.includes('system.txt'));
  assert.ok(names.some((n) => /^logs\/.+\.log$/.test(n)));
  assert.ok(names.some((n) => /^crashes\/.+-interface\/report\.txt$/.test(n)));
  const long = zip.readAsText('logs/2026-01-01_00-00-00.log');
  assert.ok(long.length < 3.2 * 1024 * 1024);
  assert.ok(long.startsWith('START') && long.endsWith('END') && long.includes('cut here to keep the report small'));
  const system = zip.readAsText('system.txt');
  assert.match(system, /Settings: WebGPU on/);
  assert.match(system, /User agent: test/);
});

test('old logs are deleted, the newest are kept', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const logs = path.join(dir, 'Debug', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(logs, `${fileStamp(Date.UTC(2020, 0, 1, 0, i))}.log`), 'old');
  const run = session(dir);
  run.markClean();
  run.dispose();
  const left = fs.readdirSync(logs).sort();
  assert.equal(left.length, 15);
  assert.ok(left.includes(path.basename(run.paths.logFile)));
});

test('the crash report text reads in sections', () => {
  const text = crashReportText({
    title: 'The interface crashed', time: Date.UTC(2026, 0, 1), error: 'Error: x', dumps: [{ name: 'd.dmp', description: 'renderer process: ...' }],
    system: { app: '1.0', os: 'Windows 11', cpu: 'CPU x4', ram: '8.0 GB' }, info: { page: '/' }, tail: ['line 1'], debugMode: false,
  });
  for (const section of ['What happened: The interface crashed', 'Debug mode: off', 'Error\n    Error: x', 'Crash dumps', 'System and state', 'App: 1.0', 'Page: /', 'Last log lines (1, the newest last)\n    line 1']) {
    assert.ok(text.includes(section), section);
  }
});

test('the home folder (with the user name) is written as ~ in the files players may send', () => {
  const home = 'C:\\Users\\Ana';
  const text = [
    'Log: C:\\Users\\Ana\\AppData\\Local\\nhcmod\\User Data\\Debug\\logs\\a.log',
    'ENOENT: c:\\users\\ana\\Documents\\x',
    'url C:/Users/Ana/Documents/y',
    '{"dir": "C:\\\\Users\\\\Ana\\\\Documents"}',
    'C:\\Users\\Anabel stays',
  ].join('\n');
  assert.equal(hideHome(text, home, true), [
    'Log: ~\\AppData\\Local\\nhcmod\\User Data\\Debug\\logs\\a.log',
    'ENOENT: ~\\Documents\\x',
    'url ~/Documents/y',
    '{"dir": "~\\\\Documents"}',
    // Another user whose name starts the same is left alone.
    'C:\\Users\\Anabel stays',
  ].join('\n'));
  assert.equal(hideHome('/home/ana/.config/nhcmod and /home/ANA/x', '/home/ana', false), '~/.config/nhcmod and /home/ANA/x');
  assert.equal(hideHome('nothing here', '', false), 'nothing here');
  assert.equal(hideHome(null, home, true), null);
});
