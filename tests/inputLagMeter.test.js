import test from 'node:test';
import assert from 'node:assert/strict';
import setGameInputs from '../src/features/game/gameInput.js';

// The stats box times room._lastInputTime, so only moving and kicking may set it.
function setup() {
  const listeners = {};
  const canvasListeners = {};
  const target = () => ({ addEventListener() {}, removeEventListener() {} });
  globalThis.window = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener() {},
  };
  const canvas = { addEventListener: (type, fn) => { canvasListeners[type] = fn; }, removeEventListener() {}, tagName: 'CANVAS', focus() {} };
  const chatInput = { ...target(), tagName: 'INPUT', type: 'text' };
  globalThis.document = { activeElement: canvas };
  const room = { getKeyState: () => 0, setKeyState() {}, pauseGame() {} };
  const chatApi = { toggleChat() {}, focusOnChat() {} };
  const keys = { up: ['KeyW', 'ArrowUp'], down: [], left: [], right: [], kick: ['KeyX', 'Mouse0'], toggleChat: ['KeyH'] };
  const inputs = setGameInputs(room, () => {}, chatApi, keys, canvas, chatInput, () => {}, () => ({}), {});
  // True if the event is one the meter times.
  const timed = (act) => {
    delete room._lastInputTime;
    act();
    return room._lastInputTime !== undefined;
  };
  const key = (type, code) => listeners[type]({ code, target: document.activeElement, preventDefault() {} });
  const mouse = (type, button) => listeners[type]({ button, target: canvas });
  return { timed, key, mouse, inputs, chatInput, canvasListeners };
}

test('moving and kicking are timed, from the keyboard, the mouse or the touch controls', () => {
  const { timed, key, mouse, inputs } = setup();
  assert.ok(timed(() => key('keydown', 'KeyW')));
  assert.ok(timed(() => key('keyup', 'KeyW')));
  assert.ok(timed(() => mouse('mousedown', 0)));
  assert.ok(timed(() => mouse('mouseup', 0)));
  assert.ok(timed(() => inputs.setTouchBits(4)));
});

test('other keys, clicks and typing are not timed', () => {
  const { timed, key, mouse, chatInput } = setup();
  for (const code of ['KeyP', 'KeyH', 'Tab', 'Enter', 'KeyQ']) {
    assert.ok(!timed(() => key('keydown', code)), code);
    assert.ok(!timed(() => key('keyup', code)), code);
  }
  assert.ok(!timed(() => mouse('mousedown', 2)));
  document.activeElement = chatInput;
  assert.ok(!timed(() => key('keydown', 'KeyW')));
  assert.ok(!timed(() => key('keyup', 'KeyW')));
});

test('a key that changes nothing, or losing focus, is not timed', () => {
  const { timed, key, canvasListeners } = setup();
  key('keydown', 'KeyW');
  assert.ok(!timed(() => key('keydown', 'ArrowUp')));
  assert.ok(!timed(() => canvasListeners.blur()));
});
