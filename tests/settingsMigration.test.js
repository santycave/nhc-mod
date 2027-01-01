import test from "node:test";
import assert from "node:assert/strict";
import { SETTINGS_VERSION, upgradeSettings } from "../src/hooks/settingsMigration.js";
import defaults from "../src/hooks/PlayerDataDefaultValues.js";
import { mergeDefaults } from "../src/hooks/useLocalStorageState.js";

test("new profiles start with every update already applied", () => {
  assert.equal(defaults.settingsVersion, SETTINGS_VERSION);
  assert.equal(upgradeSettings(defaults), defaults);
  assert.equal(defaults.renderer.fpsLimit, "monitor");
  assert.equal(defaults.renderer.immediateRender, true);
  assert.equal(defaults.discord.enabled, true);
});

test("a profile saved by an older version gets the new defaults once", () => {
  const old = { name: "pibe", renderer: { targetFPS: 80, immediateRender: false, webGPU: false }, discord: { enabled: false, clientId: "1" } };
  const upgraded = upgradeSettings(old);
  assert.equal(upgraded.settingsVersion, SETTINGS_VERSION);
  assert.deepEqual(upgraded.renderer, { targetFPS: 80, immediateRender: true, webGPU: false, fpsLimit: "monitor" });
  assert.equal(upgraded.discord.enabled, true);
  assert.equal(upgraded.discord.clientId, "1", "the rest is left alone");
  assert.equal(upgraded.name, "pibe");
  assert.equal(old.renderer.immediateRender, false, "the saved object is not changed");

  // What the player changes afterwards stays: the steps don't run again.
  const changed = { ...upgraded, renderer: { ...upgraded.renderer, immediateRender: false, fpsLimit: "unlimited" }, discord: { enabled: false } };
  assert.equal(upgradeSettings(changed), changed);
});

test("an own FPS limit is kept", () => {
  assert.equal(upgradeSettings({ renderer: { targetFPS: 0 } }).renderer.fpsLimit, "unlimited");
  assert.deepEqual(upgradeSettings({ renderer: { targetFPS: 144 } }).renderer, { targetFPS: 144, fpsLimit: "custom", immediateRender: true });
  assert.equal(upgradeSettings({ renderer: {} }).renderer.fpsLimit, "monitor");
  // Without a renderer at all (very old or partial data) it still works, and the defaults fill in the rest.
  const bare = mergeDefaults(upgradeSettings({ name: "x" }), defaults);
  assert.equal(bare.renderer.fpsLimit, "monitor");
  assert.equal(bare.renderer.immediateRender, true);
  assert.equal(bare.settingsVersion, SETTINGS_VERSION);
});

test("anything that is not settings is returned as it is", () => {
  assert.equal(upgradeSettings(null), null);
  assert.equal(upgradeSettings("x"), "x");
  const list = [1];
  assert.equal(upgradeSettings(list), list);
});

test("profiles on an old built-in theme move to Default, once", () => {
  for (const theme of [undefined, "classic", "midnight", "emerald"]) {
    assert.equal(upgradeSettings({ settingsVersion: 1, theme }).theme, "default");
  }
  assert.equal(upgradeSettings({ settingsVersion: 1, theme: "my_theme" }).theme, "my_theme");
  const back = { settingsVersion: SETTINGS_VERSION, theme: "classic" };
  assert.equal(upgradeSettings(back), back);
});
