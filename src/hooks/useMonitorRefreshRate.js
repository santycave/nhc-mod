import { useEffect, useState } from "react";
import { FALLBACK_HZ, getMonitorRefreshRate } from "../utils/refreshRate.js";

// The refresh rate of the monitor the window is on ({ hz, detected }), shared by the whole app.
// Asked to the system once, and again when the window may have changed monitor (moved, restored,
// fullscreen) or the monitors changed.
let current = { hz: FALLBACK_HZ, detected: false };
const listeners = new Set();
let started = false;
let timer = null;

function detect() {
  getMonitorRefreshRate().then((result) => {
    if (result.hz === current.hz && result.detected === current.detected) return;
    current = result;
    for (const listener of listeners) listener(current);
  });
}

// Window moves come in bursts while it is dragged.
function detectSoon() {
  clearTimeout(timer);
  timer = setTimeout(detect, 500);
}

function start() {
  if (started) return;
  started = true;
  detect();
  try {
    const win = window.nw?.Window?.get();
    for (const event of ["move", "restore", "maximize", "enter-fullscreen", "leave-fullscreen"]) win?.on(event, detectSoon);
    const screen = window.nw?.Screen;
    if (screen) {
      screen.Init();
      for (const event of ["displayBoundsChanged", "displayAdded", "displayRemoved"]) screen.on(event, detectSoon);
    }
  } catch (e) {
    console.warn("Could not follow the window's monitor", e);
  }
}

// The value right now, for code outside React (e.g. a renderer being created).
export function currentMonitorRefreshRate() {
  start();
  return current;
}

export function useMonitorRefreshRate() {
  const [value, setValue] = useState(() => currentMonitorRefreshRate());
  useEffect(() => {
    listeners.add(setValue);
    setValue(current);
    return () => listeners.delete(setValue);
  }, []);
  return value;
}
