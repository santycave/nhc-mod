import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  accessDeniedText, accessLabel, canUseCommand, commandPermissions, commandUsage, completeCommand,
  findBuiltinCommand, findCommand, helpLines, helpTopic, listCommands, matchCommands, readCommandInput,
} from '../src/features/game/chatCommands.js';
import { COLORS_USAGE } from '../src/features/kits/kits.js';
import { setLanguage } from '../src/i18n/index.js';

const builtinNames = () => listCommands().map((c) => c.name);

test('the list has every command the chat runs, and nothing else', () => {
  const source = readFileSync('src/features/game/Game.jsx', 'utf8');
  const body = source.slice(source.indexOf('const analyzeChatCommand'), source.indexOf('const onChatSubmit'));
  const cases = [...body.matchAll(/case "([a-z_]+)":/g)].map((m) => m[1]);
  assert.deepEqual([...cases].sort(), [...builtinNames()].sort());
});

test('who can use each command', () => {
  const by = (access) => listCommands().filter((c) => c.access === access).map((c) => c.name);
  assert.deepEqual(by('host'), ['clear_bans', 'clear_password', 'recaptcha', 'set_password', 'token']);
  assert.deepEqual(by('admin'), ['colors', 'kick_ratelimit']);
  assert.deepEqual(by(null), ['avatar', 'bench', 'checksum', 'clear_avatar', 'extrapolation', 'handicap', 'help', 'kits', 'store']);

  const player = commandPermissions({ isHost: false, currentPlayer: { isAdmin: false } });
  const admin = commandPermissions({ isHost: false, currentPlayer: { isAdmin: true } });
  const host = commandPermissions({ isHost: true, currentPlayer: { isAdmin: false } });
  assert.deepEqual(player, { isHost: false, isAdmin: false });
  assert.deepEqual(host, { isHost: true, isAdmin: true }, 'the host counts as an admin');
  assert.deepEqual(commandPermissions(null), { isHost: false, isAdmin: false });

  const [handicap, kickRate, clearBans] = ['handicap', 'kick_ratelimit', 'clear_bans'].map(findBuiltinCommand);
  assert.deepEqual([player, admin, host].map((p) => canUseCommand(handicap, p)), [true, true, true]);
  assert.deepEqual([player, admin, host].map((p) => canUseCommand(kickRate, p)), [false, true, true]);
  assert.deepEqual([player, admin, host].map((p) => canUseCommand(clearBans, p)), [false, false, true]);
  assert.equal(canUseCommand({ name: 'plugin' }), true);
});

test('usages come from the list', () => {
  assert.equal(commandUsage('kick_ratelimit'), '/kick_ratelimit <min> <rate> <burst>');
  assert.equal(commandUsage('recaptcha'), '/recaptcha <on|off>');
  assert.equal(commandUsage('colors'), COLORS_USAGE);
  assert.equal(commandUsage('clear_bans'), '/clear_bans');
  assert.equal(findBuiltinCommand('nope'), null);
});

test('plugin commands come after the client ones, by name, and never replace one', () => {
  const commands = listCommands([
    { name: 'zeta', description: 'z' },
    { name: 'avatar', description: 'a plugin avatar' },
    { name: 'alpha', description: '' },
  ]);
  const plugins = commands.filter((c) => c.plugin);
  assert.deepEqual(plugins, [
    { name: 'alpha', usage: '/alpha', description: '', access: null, plugin: true },
    { name: 'zeta', usage: '/zeta', description: 'z', access: null, plugin: true },
  ]);
  assert.equal(commands.indexOf(plugins[0]), commands.length - 2);
  assert.equal(findCommand(commands, 'avatar').plugin, false);
});

test('descriptions are read in the current language', () => {
  try {
    setLanguage('spanish');
    assert.equal(findCommand(listCommands(), 'avatar').description, 'Cambia tu avatar (hasta 2 caracteres)');
    assert.equal(accessLabel(findBuiltinCommand('colors')), 'Solo admins');
    assert.equal(accessDeniedText(findBuiltinCommand('token')), 'Solo el host puede usar /token.');
  } finally {
    setLanguage('english');
  }
  assert.equal(accessLabel(findBuiltinCommand('token')), 'Host only');
  assert.equal(accessLabel(findBuiltinCommand('avatar')), '');
  assert.equal(accessDeniedText(findBuiltinCommand('colors')), 'Only room admins can use /colors.');
});

test('matching: names starting with what was typed, any case, by name', () => {
  const commands = listCommands([{ name: 'clear_chat', description: '' }]);
  assert.deepEqual(matchCommands(commands, 'clear').map((c) => c.name), ['clear_avatar', 'clear_bans', 'clear_chat', 'clear_password']);
  assert.deepEqual(matchCommands(commands, 'KI').map((c) => c.name), ['kick_ratelimit', 'kits']);
  assert.equal(matchCommands(commands, '').length, commands.length);
  assert.deepEqual(matchCommands(commands, 'xyz'), []);
  // A name typed in full comes first, so Enter sends it.
  const withLonger = listCommands([{ name: 'store_all', description: '' }]);
  assert.equal(matchCommands(withLonger, 'store')[0].name, 'store');
});

test('reading the chat text: the command word, and whether the cursor is on it', () => {
  assert.equal(readCommandInput('hello', 5), null);
  assert.equal(readCommandInput('', 0), null);
  assert.equal(readCommandInput('/kick', 0), null, 'cursor before the slash');
  assert.deepEqual(readCommandInput('/', 1), { name: '', query: '', typingName: true });
  assert.deepEqual(readCommandInput('/kic', 4), { name: 'kic', query: 'kic', typingName: true });
  assert.deepEqual(readCommandInput('/kick 1 2', 3), { name: 'kick', query: 'ki', typingName: true });
  assert.deepEqual(readCommandInput('/kick 1 2', 6), { name: 'kick', query: 'kick', typingName: false });
  assert.deepEqual(readCommandInput('/avatar', undefined), { name: 'avatar', query: 'avatar', typingName: true }, 'no cursor: at the end');
});

test('completing writes the whole name and one space, and keeps the arguments', () => {
  assert.deepEqual(completeCommand('/kic', 'kick_ratelimit'), { value: '/kick_ratelimit ', cursor: 16 });
  assert.deepEqual(completeCommand('/', 'help'), { value: '/help ', cursor: 6 });
  assert.deepEqual(completeCommand('/ki 1 2 3', 'kick_ratelimit'), { value: '/kick_ratelimit 1 2 3', cursor: 16 });
  assert.deepEqual(completeCommand('/AV', 'avatar'), { value: '/avatar ', cursor: 8 });
  // Never longer than the chat allows.
  assert.equal(completeCommand('/a ' + 'x'.repeat(135), 'avatar', 140).value.length, 140);
});

test('/help lists every command with its marks, and explains one', () => {
  const commands = listCommands([{ name: 'hello', description: 'says hi' }, { name: 'bare' }]);
  const lines = helpLines(commands, helpTopic([]));
  assert.equal(lines[0], 'Chat commands (/help <command> shows how to use one):');
  assert.ok(lines.includes('/kick_ratelimit <min> <rate> <burst> - Limits how often players can kick the ball (Admins only)'));
  assert.ok(lines.includes('/clear_bans - Lifts every ban of the room (Host only)'));
  assert.ok(lines.includes('/handicap <msec> - Adds this many milliseconds to your ping, from 0 to 300'));
  assert.deepEqual(lines.slice(-3), ['Plugin commands:', '/bare', '/hello - says hi']);
  assert.equal(lines.length, 1 + builtinNames().length + 3);
  assert.ok(!helpLines(listCommands(), '').includes('Plugin commands:'), 'no plugin section without plugin commands');

  assert.deepEqual(helpLines(commands, helpTopic(['/kick_ratelimit'])), [
    'Usage: /kick_ratelimit <min> <rate> <burst>',
    'Limits how often players can kick the ball',
    'Only room admins can use /kick_ratelimit.',
  ]);
  assert.deepEqual(helpLines(commands, helpTopic('HANDICAP')), [
    'Usage: /handicap <msec>',
    'Adds this many milliseconds to your ping, from 0 to 300',
  ]);
  assert.deepEqual(helpLines(commands, 'bare'), ['Usage: /bare']);
  assert.deepEqual(helpLines(commands, helpTopic(['', 'nope'])), ['Unknown command: nope']);
});
