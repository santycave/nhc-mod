import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { MAX_FRAME_BYTES, OP, createFrameDecoder, encodeFrame, ipcPaths } from '../src/features/discord/ipc.js';
import {
  buildActivity, describeRoom, isValidImageUrl, normalizeDiscordSettings, presenceScreen, roomIdFromLink,
} from '../src/features/discord/activity.js';
import { DISCORD_CLIENT_ID, MIN_UPDATE_MS, createDiscordClient } from '../src/features/discord/discordClient.js';

const LOGO = { large_image: 'logo', large_text: 'NHCmod' };

test('frames: little endian opcode and length, then the JSON body', () => {
  const frame = encodeFrame(OP.HANDSHAKE, { v: 1, client_id: '123' });
  const view = new DataView(frame.buffer);
  const body = '{"v":1,"client_id":"123"}';
  assert.equal(view.getInt32(0, true), 0);
  assert.equal(view.getInt32(4, true), body.length);
  assert.equal(new TextDecoder().decode(frame.subarray(8)), body);
});

test('the decoder joins split chunks and splits joined frames', () => {
  const frames = [];
  const push = createFrameDecoder((frame) => frames.push(frame));
  const a = encodeFrame(OP.FRAME, { evt: 'READY', text: 'ñandú' });
  const b = encodeFrame(OP.PING, { n: 1 });
  const all = new Uint8Array(a.length + b.length);
  all.set(a, 0);
  all.set(b, a.length);
  push(all.subarray(0, 5));
  assert.equal(frames.length, 0);
  push(all.subarray(5, a.length + 3));
  assert.deepEqual(frames, [{ op: OP.FRAME, data: { evt: 'READY', text: 'ñandú' } }]);
  push(all.subarray(a.length + 3));
  assert.deepEqual(frames[1], { op: OP.PING, data: { n: 1 } });
});

test('IPC paths: named pipes on Windows, runtime/Flatpak/Snap sockets elsewhere', () => {
  const windows = ipcPaths('win32', {});
  assert.equal(windows.length, 10);
  assert.equal(windows[0], '\\\\?\\pipe\\discord-ipc-0');
  const linux = ipcPaths('linux', { XDG_RUNTIME_DIR: '/run/user/1000/' });
  assert.equal(linux[0], '/run/user/1000/discord-ipc-0');
  assert.ok(linux.includes('/run/user/1000/app/com.discordapp.Discord/discord-ipc-0'));
  assert.ok(linux.includes('/run/user/1000/snap.discord/discord-ipc-9'));
  assert.ok(linux.includes('/tmp/discord-ipc-0'));
  assert.equal(ipcPaths('darwin', {})[0], '/tmp/discord-ipc-0');
});

test('screens, links and settings', () => {
  assert.equal(presenceScreen('/RoomList', false), 'menu');
  assert.equal(presenceScreen('/JoinRoom/abc', false), 'joining');
  assert.equal(presenceScreen('/JoinRoom/abc', true), 'room');
  assert.equal(presenceScreen('/CreateRoom', false), 'creating');
  assert.equal(presenceScreen('/Replay', false), 'replay');
  assert.equal(roomIdFromLink('https://www.haxball.com/play?c=Ab_3x&p=1'), 'Ab_3x');
  assert.equal(roomIdFromLink(null), null);
  const settings = normalizeDiscordSettings({ showScore: 'yes' });
  assert.equal(settings.showScore, true, 'a broken value gets the default');
  assert.equal(settings.enabled, true, 'on by default');
  assert.equal(settings.largeImage, '');
  assert.equal(normalizeDiscordSettings(null).enabled, true);
  assert.equal(normalizeDiscordSettings({ enabled: false }).enabled, false, 'a saved choice is kept');
});

test('image links: https only, no spaces, at most 256 characters', () => {
  assert.equal(isValidImageUrl('https://i.imgur.com/abc.png'), true);
  assert.equal(isValidImageUrl('HTTPS://example.com/a.gif?x=1'), true);
  assert.equal(isValidImageUrl(`https://example.com/${'a'.repeat(256 - 20)}`), true);
  assert.equal(isValidImageUrl(`https://example.com/${'a'.repeat(257 - 20)}`), false, 'too long for Discord');
  assert.equal(isValidImageUrl('http://example.com/a.png'), false);
  assert.equal(isValidImageUrl('logo'), false, 'an asset key is not a link');
  assert.equal(isValidImageUrl('https://'), false);
  assert.equal(isValidImageUrl('https:example.com'), false);
  assert.equal(isValidImageUrl('https://exa mple.com/a.png'), false);
  assert.equal(isValidImageUrl(''), false);
  assert.equal(isValidImageUrl(null), false);
});

test('settings saved by older versions: only an https large image survives', () => {
  const old = {
    enabled: true, clientId: '1234567890123456789', largeImage: ' https://example.com/me.png ', largeText: 'Me',
    smallImage: 'ball', smallText: 'Ball', details: 'In {room}', state: '{status}', showJoinButton: true,
  };
  assert.deepEqual(normalizeDiscordSettings(old), {
    enabled: true, showRoomName: true, showPlayers: true, showElapsed: true, showScore: true, showJoinButton: true,
    largeImage: 'https://example.com/me.png',
  });
  assert.equal(normalizeDiscordSettings({ ...old, largeImage: 'haxball' }).largeImage, '', 'an asset key of their own application is dropped');
  const activity = buildActivity({ screen: 'room', since: 5, room: { name: 'Futsal', players: 2, max: null, isHost: false, team: 1, score: null } }, old);
  assert.equal(activity.details, 'Futsal', 'old texts are not used');
  assert.equal(activity.state, 'Playing · 2 players');
  assert.deepEqual(activity.assets, { large_image: 'https://example.com/me.png', large_text: 'NHCmod' });
});

const room = {
  name: 'Futsal 3v3', players: 5, max: 12, isHost: false, team: 2,
  score: { red: 1, blue: 3 }, id: 'XyZ', password: false, joinedAt: 1700000000000,
};

test('activity in a room: name, status, score, party size, time, join button and the logo', () => {
  const activity = buildActivity({ screen: 'room', since: 5, room }, { showJoinButton: true });
  assert.deepEqual(activity, {
    instance: false,
    details: 'Futsal 3v3',
    state: 'Playing · Red 1 - 3 Blue',
    party: { id: 'haxball-XyZ', size: [5, 12] },
    buttons: [{ label: 'Join Room', url: 'https://www.haxball.com/play?c=XyZ' }],
    timestamps: { start: 1700000000000 },
    assets: LOGO,
  });
});

test('activity image: the logo, or the player\'s own https link', () => {
  const image = (largeImage) => buildActivity({ screen: 'menu' }, { largeImage }).assets;
  assert.deepEqual(image(''), LOGO);
  assert.deepEqual(image(undefined), LOGO);
  assert.deepEqual(image('https://i.imgur.com/abc.png'), { large_image: 'https://i.imgur.com/abc.png', large_text: 'NHCmod' });
  assert.deepEqual(image('http://i.imgur.com/abc.png'), LOGO);
  assert.deepEqual(image('my_asset'), LOGO);
  assert.deepEqual(image(`https://example.com/${'a'.repeat(300)}`), LOGO);
});

test('activity respects what the player hides', () => {
  const hidden = buildActivity({ screen: 'room', room }, {
    showRoomName: false, showPlayers: false, showElapsed: false, showScore: false, showJoinButton: true,
  });
  assert.deepEqual(hidden, { instance: false, details: 'In a room', state: 'Playing', buttons: hidden.buttons, assets: LOGO });
  // No join button for rooms with a password, or whose password is unknown, or when it is off.
  assert.equal(buildActivity({ screen: 'room', room: { ...room, password: true } }, { showJoinButton: true }).buttons, undefined);
  assert.equal(buildActivity({ screen: 'room', room: { ...room, password: null } }, { showJoinButton: true }).buttons, undefined);
  assert.equal(buildActivity({ screen: 'room', room }, {}).buttons, undefined);
  // Unknown limit: the count goes in the text.
  assert.equal(buildActivity({ screen: 'room', room: { ...room, max: null, score: null } }, {}).state, 'Playing · 5 players');
  assert.equal(buildActivity({ screen: 'room', room: { ...room, isHost: true } }, { showScore: false }).state, 'Hosting');
  assert.equal(buildActivity({ screen: 'room', room: { ...room, team: 0 } }, { showScore: false }).state, 'Spectating');
  assert.equal(buildActivity({ screen: 'room', room: { ...room, name: 'x'.repeat(200) } }, {}).details.length, 128);
});

test('activity outside rooms', () => {
  assert.deepEqual(buildActivity({ screen: 'menu', since: 1000 }, {}), { instance: false, details: 'In the menus', timestamps: { start: 1000 }, assets: LOGO });
  assert.equal(buildActivity({ screen: 'replay', since: 1000 }, {}).details, 'Watching a replay');
  assert.equal(buildActivity({ screen: 'joining' }, {}).details, 'Joining a room');
});

test('describeRoom: what the host knows, or what the room list said', () => {
  const host = describeRoom({
    name: 'Mine', isHost: true, maxPlayerCount: 10, password: null, link: 'https://www.haxball.com/play?c=abc',
    players: [{}, {}], currentPlayer: { team: { id: 1 } }, gameState: { redScore: 2, blueScore: 0 },
  }, null, 42);
  assert.deepEqual(host, { name: 'Mine', players: 2, max: 10, isHost: true, team: 1, score: { red: 2, blue: 0 }, id: 'abc', password: false, joinedAt: 42 });
  const joined = describeRoom({ name: 'R', isHost: false, players: [{}], currentPlayer: { team: { id: 0 } } }, { id: 'q', maxPlayers: 8 }, 1);
  assert.equal(joined.max, 8);
  assert.equal(joined.id, 'q');
  assert.equal(joined.password, null);
  assert.equal(joined.score, null);
});

// A fake Discord: only `listening` accepts connections.
function fakeNet(listening) {
  const sockets = [];
  return {
    sockets,
    createConnection(path) {
      const socket = new EventEmitter();
      socket.path = path;
      socket.written = [];
      socket.write = (bytes) => createFrameDecoder((frame) => socket.written.push(frame))(bytes);
      socket.destroy = () => { socket.destroyed = true; };
      sockets.push(socket);
      queueMicrotask(() => (path === listening ? socket.emit('connect') : socket.emit('error', new Error('ENOENT'))));
      return socket;
    },
  };
}

function fakeTimers() {
  let clock = 0;
  let id = 0;
  const pending = new Map();
  return {
    now: () => clock,
    setTimeout: (fn, ms) => { pending.set(++id, { fn, at: clock + ms }); return id; },
    clearTimeout: (timer) => pending.delete(timer),
    advance(ms) {
      clock += ms;
      for (const [timer, { fn, at }] of [...pending]) if (at <= clock) { pending.delete(timer); fn(); }
    },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('client: finds Discord, handshakes and sends the activity within the rate limit', async () => {
  const net = fakeNet('/run/discord-ipc-1');
  const timers = fakeTimers();
  const client = createDiscordClient({ net, platform: 'linux', env: { XDG_RUNTIME_DIR: '/run' }, pid: 77, timers, now: timers.now });
  client.setActivity({ details: 'first' });
  client.configure({ enabled: true });
  assert.equal(client.getStatus().code, 'connecting');
  await tick();
  const socket = net.sockets.find((s) => s.path === '/run/discord-ipc-1');
  assert.ok(socket);
  assert.equal(DISCORD_CLIENT_ID, '1584928135206666372', "NHCmod's application");
  assert.deepEqual(socket.written[0], { op: OP.HANDSHAKE, data: { v: 1, client_id: DISCORD_CLIENT_ID } });
  socket.emit('data', encodeFrame(OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: { user: { username: 'pibe' } } }));
  assert.deepEqual(client.getStatus(), { code: 'connected', user: 'pibe' });
  assert.equal(socket.written[1].data.cmd, 'SET_ACTIVITY');
  assert.deepEqual(socket.written[1].data.args, { pid: 77, activity: { details: 'first' } });
  // Too soon after the last one: it waits, and only the newest is sent.
  client.setActivity({ details: 'second' });
  client.setActivity({ details: 'third' });
  assert.equal(socket.written.length, 2);
  timers.advance(MIN_UPDATE_MS);
  assert.deepEqual(socket.written[2].data.args.activity, { details: 'third' });
  client.setActivity({ details: 'third' });
  timers.advance(MIN_UPDATE_MS);
  assert.equal(socket.written.length, 3, 'the same activity is not sent again');
  // Ping/pong.
  socket.emit('data', encodeFrame(OP.PING, { x: 1 }));
  assert.deepEqual(socket.written[3], { op: OP.PONG, data: { x: 1 } });
  // Turning it off closes the connection (Discord then removes the presence).
  client.configure({ enabled: false });
  assert.equal(socket.destroyed, true);
  assert.equal(client.getStatus().code, 'off');
});

test('client: Discord not running, and an application Discord refuses', async () => {
  const timers = fakeTimers();
  const net = fakeNet(null);
  const client = createDiscordClient({ net, platform: 'win32', env: {}, timers, now: timers.now });
  client.configure({ enabled: true });
  for (let i = 0; i < 12; i++) await tick();
  assert.equal(client.getStatus().code, 'not-found');
  assert.equal(net.sockets.length, 10);
  timers.advance(5000); // tries again later
  for (let i = 0; i < 12; i++) await tick();
  assert.equal(net.sockets.length, 20);

  const net2 = fakeNet('\\\\?\\pipe\\discord-ipc-0');
  const client2 = createDiscordClient({ net: net2, platform: 'win32', env: {}, timers, now: timers.now });
  client2.configure({ enabled: true });
  await tick();
  net2.sockets[0].emit('data', encodeFrame(OP.CLOSE, { code: 4000, message: 'Invalid Client ID' }));
  net2.sockets[0].emit('close');
  assert.equal(client2.getStatus().code, 'invalid-id');
  timers.advance(120000);
  assert.equal(net2.sockets.length, 1, 'no retries with an application Discord refused');
  client2.configure({ enabled: true });
  assert.equal(net2.sockets.length, 1, 'the same settings again change nothing');

  // Off and on again: it tries once more.
  client2.configure({ enabled: false });
  assert.equal(client2.getStatus().code, 'off');
  client2.configure({ enabled: true });
  assert.equal(client2.getStatus().code, 'connecting');
  await tick();
  assert.equal(net2.sockets.length, 2);
  assert.equal(net2.sockets[1].written[0].data.client_id, DISCORD_CLIENT_ID);
});

test('the decoder refuses a frame bigger than Discord ever sends, and stops there', () => {
  const frames = [];
  let invalid = 0;
  const push = createFrameDecoder((frame) => frames.push(frame), () => invalid++);
  const header = new Uint8Array(8);
  new DataView(header.buffer).setInt32(0, OP.FRAME, true);
  new DataView(header.buffer).setInt32(4, MAX_FRAME_BYTES + 1, true);
  push(header);
  assert.equal(invalid, 1);
  push(encodeFrame(OP.PING, { n: 1 }));
  assert.deepEqual(frames, [], 'nothing after it is read');
  assert.equal(invalid, 1);
});

test('client: a socket made by another user is skipped, and a huge frame drops the connection', async () => {
  const net = fakeNet('/run/discord-ipc-0');
  const timers = fakeTimers();
  const owners = { '/run/discord-ipc-0': 1001, '/run/discord-ipc-1': 1000 };
  const fs = { statSync: (file) => { if (!(file in owners)) throw new Error('ENOENT'); return { uid: owners[file] }; } };
  const client = createDiscordClient({ net, fs, uid: 1000, platform: 'linux', env: { XDG_RUNTIME_DIR: '/run' }, timers, now: timers.now });
  client.configure({ enabled: true });
  await tick();
  // discord-ipc-0 belongs to user 1001: never connected to. Only this user's socket is tried.
  assert.deepEqual(net.sockets.map((s) => s.path), ['/run/discord-ipc-1']);

  owners['/run/discord-ipc-0'] = 1000;
  client.configure({ enabled: false });
  client.configure({ enabled: true });
  await tick();
  const socket = net.sockets.find((s) => s.path === '/run/discord-ipc-0');
  assert.ok(socket);
  const header = new Uint8Array(8);
  new DataView(header.buffer).setInt32(4, 0x7fffffff, true);
  socket.emit('data', header);
  assert.equal(socket.destroyed, true);
});
