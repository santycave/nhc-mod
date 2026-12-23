// Plays the game sounds with Web Audio. Each sound goes through its own gain (its switch and
// volume) into the master gain (master switch and volume), so changes in the Sound settings apply
// to what is playing, and each sound can be one of the player's files (soundStore.js).
import chatUrl from "../../assets/sounds/chat.ogg";
import crowdUrl from "../../assets/sounds/crowd.ogg";
import goalUrl from "../../assets/sounds/goal.ogg";
import highlightUrl from "../../assets/sounds/highlight.wav";
import joinUrl from "../../assets/sounds/join.ogg";
import kickUrl from "../../assets/sounds/kick.ogg";
import leaveUrl from "../../assets/sounds/leave.ogg";
import { SOUND_NAMES, normalizeSoundSettings, soundGains, withMasterChange, withSoundChange } from "./soundSettings.js";
import { loadSoundBlob } from "./soundStore.js";
import { CROWD_SILENT, crowdCutoff, crowdRate, crowdTarget, stepCrowd } from "./crowd.js";

export const DEFAULT_SOUND_URLS = {
  goal: goalUrl,
  kick: kickUrl,
  chat: chatUrl,
  highlight: highlightUrl,
  join: joinUrl,
  leave: leaveUrl,
  crowd: crowdUrl,
};

const CROWD_TICK_MS = 100;

// Without Web Audio (or when it cannot start) the game just has no sound.
const SILENT_ENGINE = {
  available: false,
  applySettings() {},
  setMaster() {},
  setVolume() {},
  reload: async () => false,
  play: () => null,
  decode: () => Promise.reject(new Error("Web Audio is not available")),
  startCrowd: () => () => {},
  dispose() {},
};

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url}: ${res.status}`);
  return res.arrayBuffer();
}

// The sounds load on the first applySettings(player.sound): all of them with `preload` (in a
// room), otherwise only the ones reload() is asked for (previews in the settings).
export function createSoundEngine({ preload = true } = {}) {
  const AudioCtx = typeof window !== "undefined" ? window.AudioContext || window.webkitAudioContext : null;
  if (!AudioCtx) return SILENT_ENGINE;
  let ctx;
  try {
    ctx = new AudioCtx();
  } catch (e) {
    console.warn("Web Audio could not start", e);
    return SILENT_ENGINE;
  }

  const master = ctx.createGain();
  master.connect(ctx.destination);
  const channels = {};
  for (const name of SOUND_NAMES) {
    channels[name] = ctx.createGain();
    channels[name].connect(master);
  }
  const buffers = {}; // name -> AudioBuffer
  const wanted = {}; // name -> file reference (null = default) of the buffer loaded or loading
  const loading = {}; // name -> promise of that load
  let settings = normalizeSoundSettings(null);
  let gains = soundGains(settings);
  let disposed = false;

  const setGain = (node, value) => {
    const now = ctx.currentTime;
    node.gain.cancelScheduledValues(now);
    node.gain.setValueAtTime(value, now);
  };

  const applyGains = () => {
    gains = soundGains(settings);
    setGain(master, gains.master);
    for (const name of SOUND_NAMES) setGain(channels[name], gains.sounds[name]);
  };

  // Android's WebView may start the context suspended until the player touches the screen.
  const wake = () => {
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
  };

  const decode = (arrayBuffer) => new Promise((resolve, reject) => {
    // The callback form also works on old WebKit, where decodeAudioData returns no promise.
    ctx.decodeAudioData(arrayBuffer, resolve, reject)?.catch?.(() => {});
  });

  // Crowd ambience: a looping source whose level follows the game (crowd.js), through a low-pass
  // filter that opens up as it gets louder, then the crowd gain. The source's playback rate also
  // rises a little with the level.
  const crowdFilter = ctx.createBiquadFilter();
  crowdFilter.type = "lowpass";
  crowdFilter.Q.value = 0; // no resonance
  crowdFilter.frequency.value = crowdCutoff(0);
  const crowdLevel = ctx.createGain();
  crowdLevel.gain.value = 0;
  crowdFilter.connect(crowdLevel);
  crowdLevel.connect(channels.crowd);
  let crowdSource = null;
  let crowdTimer = null;
  let level = 0;

  const stopCrowdLoop = () => {
    if (!crowdSource) return;
    try {
      crowdSource.stop();
    } catch {
      // never started
    }
    crowdSource.disconnect();
    crowdSource = null;
    // The next loop fades in from silence instead of starting at an old level.
    setGain(crowdLevel, 0);
  };

  const startCrowdLoop = () => {
    if (crowdSource || !buffers.crowd || disposed) return;
    wake();
    crowdSource = ctx.createBufferSource();
    crowdSource.buffer = buffers.crowd;
    crowdSource.loop = true;
    crowdSource.playbackRate.value = crowdRate(level);
    crowdSource.connect(crowdFilter);
    // From anywhere in the loop, so the crowd does not start the same way every time.
    crowdSource.start(0, Math.random() * buffers.crowd.duration);
  };

  // Loads the buffer of a sound: the file `ref`, or the default sound (also when the file is gone).
  const reload = (name, ref = settings.files[name]) => {
    if (disposed || !channels[name]) return Promise.resolve(false);
    const file = ref || null;
    if (loading[name] && wanted[name] === file) return loading[name];
    wanted[name] = file;
    const promise = (async () => {
      let buffer = null;
      if (file) {
        try {
          const blob = await loadSoundBlob(file);
          if (blob) buffer = await decode(await blob.arrayBuffer());
          else console.warn(`The ${name} sound file is gone, using the default sound`);
        } catch (e) {
          console.warn(`Could not load the ${name} sound file, using the default sound`, e);
        }
      }
      if (!buffer) buffer = await decode(await fetchBytes(DEFAULT_SOUND_URLS[name]));
      if (disposed || wanted[name] !== file) return false;
      buffers[name] = buffer;
      if (name === "crowd" && crowdSource) {
        stopCrowdLoop();
        startCrowdLoop();
      }
      return true;
    })().catch((e) => {
      console.warn(`Could not load the ${name} sound`, e);
      return false;
    });
    loading[name] = promise;
    return promise;
  };

  const applySettings = (sound) => {
    if (disposed) return;
    settings = normalizeSoundSettings(sound);
    applyGains();
    for (const name of SOUND_NAMES) {
      if ((preload || loading[name]) && (!loading[name] || wanted[name] !== settings.files[name])) reload(name);
    }
  };

  // Plays a sound once. Returns { stop(), ended } (a promise), or null when it is not heard.
  const play = (name) => {
    const buffer = buffers[name];
    if (disposed || !buffer || !(gains.master * (gains.sounds[name] ?? 0) > 0)) return null;
    wake();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(channels[name]);
    const ended = new Promise((resolve) => { source.onended = resolve; });
    source.start();
    return {
      ended,
      stop: () => {
        try {
          source.stop();
        } catch {
          // already ended
        }
      },
    };
  };

  // Plays the crowd ambience for the game getGameState() returns, until the returned function is
  // called (or the engine disposed).
  const startCrowd = (getGameState) => {
    if (disposed) return () => {};
    clearInterval(crowdTimer);
    let last = performance.now();
    crowdTimer = setInterval(() => {
      const now = performance.now();
      let gameState = null;
      try {
        gameState = getGameState();
      } catch {
        // the room is gone
      }
      const seconds = (now - last) / 1000;
      const target = crowdTarget(gameState);
      level = stepCrowd(level, target, seconds);
      last = now;
      // No loop running while it cannot be heard (no game, silence, crowd or all sounds off).
      if (!(gains.master * gains.sounds.crowd > 0) || Math.max(target, level) < CROWD_SILENT) {
        stopCrowdLoop();
        return;
      }
      startCrowdLoop();
      if (!crowdSource) return; // still loading
      // Glides to the new level during the tick instead of jumping (which would click), also when
      // the timer runs late (a background window).
      const at = ctx.currentTime;
      const glide = Math.min(0.5, Math.max(CROWD_TICK_MS / 1000, seconds) / 3);
      crowdLevel.gain.setTargetAtTime(level, at, glide);
      crowdFilter.frequency.setTargetAtTime(crowdCutoff(level), at, glide);
      crowdSource.playbackRate.setTargetAtTime(crowdRate(level), at, glide);
    }, CROWD_TICK_MS);
    const timer = crowdTimer;
    return () => {
      if (crowdTimer !== timer) return;
      clearInterval(crowdTimer);
      crowdTimer = null;
      stopCrowdLoop();
      level = 0;
    };
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(crowdTimer);
    crowdTimer = null;
    stopCrowdLoop();
    ctx.close?.()?.catch?.(() => {});
  };

  return {
    available: true,
    applySettings,
    // The master volume / a sound's volume (0-1), e.g. while dragging a slider, before saving it.
    setMaster: (gain) => {
      if (disposed) return;
      settings = withMasterChange(settings, { gain });
      applyGains();
    },
    setVolume: (name, volume) => {
      if (disposed) return;
      settings = withSoundChange(settings, name, { volume });
      applyGains();
    },
    reload,
    play,
    decode,
    startCrowd,
    dispose,
  };
}
