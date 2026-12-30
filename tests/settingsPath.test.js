import test from "node:test";
import assert from "node:assert/strict";
import { getAtPath, setAtPath } from "../src/hooks/settingsPath.js";

test("getAtPath reads a nested setting", () => {
  const player = { renderer: { fpsLimit: "custom" } };
  assert.equal(getAtPath(player, "renderer.fpsLimit"), "custom");
  assert.equal(getAtPath(player, "renderer.missing.value"), undefined);
});

test("setAtPath updates a nested value without changing the stored shape", () => {
  const player = { renderer: { fpsLimit: "monitor", targetFPS: 144 }, language: "english" };
  const updated = setAtPath(player, "renderer.fpsLimit", "custom");

  assert.deepEqual(updated, { renderer: { fpsLimit: "custom", targetFPS: 144 }, language: "english" });
  assert.equal(player.renderer.fpsLimit, "monitor");
  assert.equal(updated.language, player.language);
});

test("setAtPath supports functional updates and leaves unrelated references intact", () => {
  const keys = { up: ["KeyW"], kick: ["Space"] };
  const player = { keys, renderer: { fpsLimit: "monitor" } };
  const updated = setAtPath(player, "keys.up", (previous) => [...previous, "ArrowUp"]);

  assert.deepEqual(updated.keys.up, ["KeyW", "ArrowUp"]);
  assert.equal(updated.keys.kick, keys.kick);
  assert.equal(updated.renderer, player.renderer);
});

test("setAtPath does not create a new state when the value is unchanged", () => {
  const player = { renderer: { fpsLimit: "monitor" } };
  assert.equal(setAtPath(player, "renderer.fpsLimit", "monitor"), player);
});

test("setting paths reject empty and prototype-sensitive segments", () => {
  const player = {};
  assert.throws(() => getAtPath(player, ""), /non-empty string/);
  assert.throws(() => setAtPath(player, "renderer.__proto__.polluted", true), /Invalid setting path/);
});
