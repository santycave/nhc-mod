import test from 'node:test';
import assert from 'node:assert/strict';
import setGameInputs from '../src/features/game/gameInput.js';
import playerDefaultValues from '../src/hooks/PlayerDataDefaultValues.js';
import { mergeDefaults } from '../src/hooks/useLocalStorageState.js';

// Just enough of the page for gameInput.js: listeners, focus, a room and the chat.
function setup(keys) {
  const listeners = {};
  const target = () => ({ addEventListener() {}, removeEventListener() {} });
  globalThis.window = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: () => {},
  };
  const canvas = { ...target(), tagName: 'CANVAS', focus() {} };
  const chatInput = { tagName: 'INPUT', type: 'text' };
  globalThis.document = { activeElement: canvas };
  const calls = { toggles: 0, pauses: 0, states: [] };
  const room = {
    getKeyState: () => 0,
    setKeyState: (state) => calls.states.push(state),
    pauseGame: () => { calls.pauses += 1; },
  };
  const chatApi = { toggleChat: () => { calls.toggles += 1; }, focusOnChat() {} };
  setGameInputs(room, () => {}, chatApi, keys, canvas, chatInput, () => {}, () => ({}), {});
  const press = (code) => listeners.keydown({ code, target: document.activeElement, preventDefault() {} });
  return { calls, press, chatInput, listeners, canvas };
}

const KEYS = { up: ['KeyW'], down: [], left: [], right: [], kick: ['KeyX'] };

test('the toggle chat key toggles the chat, but not while typing in it', () => {
  const { calls, press, chatInput } = setup({ ...KEYS, toggleChat: ['KeyH'] });
  press('KeyH');
  assert.equal(calls.toggles, 1);
  document.activeElement = chatInput;
  press('KeyH');
  assert.equal(calls.toggles, 1);
});

test('a mouse button can toggle the chat', () => {
  const { calls, listeners, canvas } = setup({ ...KEYS, toggleChat: ['Mouse1'] });
  listeners.mousedown({ button: 1, target: canvas });
  assert.equal(calls.toggles, 1);
});

test('a key bound to toggle chat does not also pause or zoom', () => {
  const { calls, press } = setup({ ...KEYS, toggleChat: ['KeyP'] });
  press('KeyP');
  assert.equal(calls.toggles, 1);
  assert.equal(calls.pauses, 0);
});

test('game keys win over toggle chat, and Tab, Enter and Escape are reserved', () => {
  const { calls, press } = setup({ ...KEYS, toggleChat: ['KeyX', 'Enter', 'Tab', 'Escape'] });
  press('KeyX');
  assert.deepEqual(calls.states, [16]);
  press('Enter');
  press('Tab');
  press('Escape');
  assert.equal(calls.toggles, 0);
});

test('older profiles get the toggle chat action, without a key', () => {
  const old = { keys: { up: ['KeyI'], down: [], left: [], right: [], kick: [] } };
  const merged = mergeDefaults(old, playerDefaultValues);
  assert.deepEqual(merged.keys.toggleChat, []);
  assert.deepEqual(merged.keys.up, ['KeyI']);
});
