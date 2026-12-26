import test from 'node:test';
import assert from 'node:assert/strict';
import setGameInputs from '../src/features/game/gameInput.js';
import { isTextField } from '../src/utils/textField.js';

// Just enough of the page for gameInput.js: listeners, focus, a room and the chat.
function setup() {
  const listeners = {};
  const target = () => ({ addEventListener() {}, removeEventListener() {} });
  globalThis.window = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: () => {},
  };
  const canvas = { ...target(), tagName: 'CANVAS', focus() {} };
  const chatInput = { tagName: 'INPUT', type: 'text' };
  globalThis.document = { activeElement: canvas };
  const calls = { pauses: 0, menu: 0, chat: 0, prevented: 0, states: [] };
  const room = {
    getKeyState: () => 0,
    setKeyState: (state) => calls.states.push(state),
    pauseGame: () => { calls.pauses += 1; },
  };
  const chatApi = { focusOnChat: () => { calls.chat += 1; } };
  const keys = { up: ['KeyW'], down: [], left: [], right: [], kick: ['KeyX', 'Mouse0'] };
  setGameInputs(room, () => { calls.menu += 1; }, chatApi, keys, canvas, chatInput, () => {}, () => ({}), {});
  const press = (code, on = document.activeElement) =>
    listeners.keydown({ code, target: on, preventDefault: () => { calls.prevented += 1; } });
  return { calls, press, listeners, canvas, chatInput };
}

test('only fields that take text count as text fields', () => {
  for (const type of ['text', 'password', 'number', 'search', 'url'])
    assert.equal(isTextField({ tagName: 'INPUT', type }), true, type);
  assert.equal(isTextField({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextField({ tagName: 'DIV', isContentEditable: true }), true);
  for (const type of ['checkbox', 'radio', 'range', 'button', 'file', 'color'])
    assert.equal(isTextField({ tagName: 'INPUT', type }), false, type);
  assert.equal(isTextField({ tagName: 'SELECT' }), false);
  assert.equal(isTextField({ tagName: 'CANVAS' }), false);
  assert.equal(isTextField(null), false);
});

test('no key binding acts while writing in a text field', () => {
  const { calls, press } = setup();
  for (const field of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'TEXTAREA' }]) {
    document.activeElement = field;
    for (const code of ['KeyW', 'KeyX', 'KeyP', 'Digit3', 'Enter', 'Tab', 'Escape']) press(code);
  }
  assert.deepEqual(calls, { pauses: 0, menu: 0, chat: 0, prevented: 0, states: [] });
});

test('a field that blurs itself on Enter does not send the player to the chat', () => {
  const { calls, press } = setup();
  press('Enter', { tagName: 'INPUT', type: 'text' });
  assert.equal(calls.chat, 0);
});

test('Enter still leaves the chat, and keys work again outside fields', () => {
  const { calls, press, chatInput } = setup();
  document.activeElement = chatInput;
  press('KeyW');
  press('Enter');
  assert.equal(calls.chat, 1);
  assert.deepEqual(calls.states, []);
  document.activeElement = { tagName: 'INPUT', type: 'checkbox' };
  press('KeyW');
  assert.deepEqual(calls.states, [1]);
});

test('mouse bindings do not act on or from a text field', () => {
  const { calls, listeners, canvas } = setup();
  listeners.mousedown({ button: 0, target: { tagName: 'TEXTAREA' } });
  assert.deepEqual(calls.states, []);
  listeners.mousedown({ button: 0, target: canvas });
  assert.deepEqual(calls.states, [16]);
});
