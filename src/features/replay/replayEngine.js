// Plays a .hbr2 replay in sandbox rooms that only move when told to, so any frame can be reached
// at once. One background pass over the file (in short slices, so the page never freezes) keeps a
// snapshot of the room every few frames; a seek restores the nearest snapshot and simulates the
// few frames left with the callbacks muted. The same pass finds the matches in the file (each
// game started and stopped) and its chat history, so the chat is right after any seek.
//
// Frame f of a replay is the room after f simulation steps, with every event of frame f applied.
// Frames go from 0 to totalFrames, both included.
import { getRoomSession } from "../game/roomSession.js";
import { FRAMES_PER_SECOND } from "./replayTimeline.js";
import { createStatsCollector } from "./replayStats.js";

// Replay events that the renderer and the chat session listen to.
export const FORWARDED_EVENTS = [
  "onPlayerChat", "onAnnouncement", "onPlayerJoin", "onPlayerLeave", "onPlayerAdminChange",
  "onPlayerTeamChange", "onAutoTeams", "onStadiumChange", "onTeamsLockChange", "onGamePauseChange",
  "onGameStart", "onGameStop", "onGameEnd", "onScoreLimitChange", "onTimeLimitChange", "onTeamGoal",
  "onPlayerBallKick", "onTimeIsUp", "onPlayerChatIndicatorChange", "onPositionsReset", "onKickOff",
  "onTeamColorsChange", "onPlayerAvatarChange", "onPlayersOrderChange",
];

// Snapshots every 30 frames at least (a seek simulates half a second at most, well under 1 ms),
// spread out on long replays so there are never more than ~1500 of them, and fewer if they would
// take too much memory: a snapshot copies the whole room, stadium included (20 KB for a classic
// game, up to ~300 KB for the biggest stadiums).
const MIN_KEYFRAME_INTERVAL = 30;
const MAX_KEYFRAMES = 1500;
const KEYFRAME_MEMORY_BUDGET = 64 * 1024 * 1024;
const CHAT_HISTORY = 200; // as many rows as the chat keeps
const SLICE_MS = 8;
const URGENT_SLICE_MS = 24; // while a seek waits for the analysis to get there
const PROGRESS_NOTIFY_MS = 100;
const MAX_TICK_MS = 100; // a long hiccup (window in background...) does not fast-forward the game
const FRAMES_PER_MS = FRAMES_PER_SECOND / 1000;

// The sandboxes never run on their own: no animation frame loop at all.
const MANUAL_LOOP = { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} };

// Rough size of a snapshot of `state`, measured in Node for a range of stadiums (within ~15%).
export function estimateSnapshotBytes(state) {
  const stadium = state?.stadium;
  const shapes = (stadium?.vertices?.length ?? 0) + (stadium?.segments?.length ?? 0) +
    (stadium?.planes?.length ?? 0) + (stadium?.goals?.length ?? 0) + (stadium?.joints?.length ?? 0);
  const discs = (stadium?.discs?.length ?? 0) + (state?.gameState?.physicsState?.discs?.length ?? 0);
  return 4096 + 240 * shapes + 420 * discs + 300 * (state?.players?.length ?? 0);
}

// What the renderer builds its objects from: when a seek changes it, the renderer must rebuild them.
export function layoutKey(state) {
  const gameState = state?.gameState;
  if (!gameState) return "";
  const stadium = gameState.stadium;
  const discs = gameState.physicsState.discs.map((disc) => disc.playerId ?? "").join(",");
  const players = state.players.map((player) => `${player.id}:${player.team?.id}`).join(",");
  return `${stadium?.name}|${stadium?.vertices?.length}|${stadium?.segments?.length}|${discs}|${players}`;
}

// Runs fn in a separate task soon, without the 4 ms clamp of nested setTimeout calls.
function createTaskScheduler() {
  if (typeof MessageChannel === "function") {
    const channel = new MessageChannel();
    let task = null;
    channel.port1.onmessage = () => {
      const run = task;
      task = null;
      run?.();
    };
    return {
      schedule: (fn) => {
        task = fn;
        channel.port2.postMessage(null);
      },
      close: () => {
        task = null;
        channel.port1.onmessage = null;
        channel.port1.close();
      },
    };
  }
  let timer = null;
  return {
    schedule: (fn) => {
      timer = setTimeout(fn, 0);
    },
    close: () => clearTimeout(timer),
  };
}

// A sandbox room stepped by hand through the events of a replay.
function createCursor(API, data, dispatch) {
  const callbacks = {};
  for (const name of FORWARDED_EVENTS) callbacks[name] = (...args) => dispatch(name, args);
  const room = API.Room.sandbox(callbacks, MANUAL_LOOP);
  room.setSimulationSpeed(0);
  const { events } = data;
  const cursor = {
    room,
    frame: 0,
    next: 0, // first event not applied yet
    // `snapshot` is the room at `frame`, `next` the first event after it.
    restore(snapshot, frame, next) {
      room.useSnapshot(snapshot);
      cursor.frame = frame;
      cursor.next = next;
    },
    applyEvents() {
      while (cursor.next < events.length && events[cursor.next].frameNo <= cursor.frame) room.applyEvent(events[cursor.next++]);
    },
    advance() {
      cursor.frame++; // callbacks fired by this step belong to the new frame
      room.state.runSteps(1);
      cursor.applyEvents();
    },
  };
  return cursor;
}

// First index in the sorted `items` whose key(item) is > value.
function upperBound(items, value, key) {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (key(items[mid]) <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// options:
// - listener: object with any of the FORWARDED_EVENTS methods, called while the replay plays.
// - onSeek({ from, to, layoutChanged, chatChanged }): a seek finished (the renderer, room info and
//   chat must catch up with what was skipped).
// - onPlayingChange(playing): playback started or stopped (also when it reaches the end).
// - keyframeInterval, memoryBudget, now, scheduler, createStats (the stats collector): for tests.
export function createReplayEngine(API, bytes, options = {}) {
  const now = options.now ?? (() => performance.now());
  const scheduler = options.scheduler ?? createTaskScheduler();
  const memoryBudget = options.memoryBudget ?? KEYFRAME_MEMORY_BUDGET;

  // Both rooms apply the same parsed events (a long replay has hundreds of thousands of them).
  const data = API.Replay.readAll(bytes);
  const totalFrames = data.totalFrames;

  let listener = options.listener ?? null;
  let muted = true;
  const play = createCursor(API, data, (name, args) => {
    if (!muted) listener?.[name]?.(...args);
  });
  play.restore(data.roomData, 0, 0);
  play.applyEvents();
  muted = false;

  // ---- Analysis: keyframes, matches, goals and chat, in one pass over the replay ----
  let interval = options.keyframeInterval ?? Math.max(MIN_KEYFRAME_INTERVAL, Math.ceil(totalFrames / MAX_KEYFRAMES));
  const keyframes = [];
  let keyframeBytes = 0;
  const matches = [];
  let openMatch = null;
  const goals = [];
  // Player and team statistics of each match, fed every analyzed frame (replayStats.js).
  const stats = (options.createStats ?? createStatsCollector)();
  const statsCache = { key: null, value: null };
  // A failure in the statistics stops them (what was collected stays), never the analysis:
  // seeking, the matches and their export do not depend on them.
  let statsOn = true;
  const feedStats = (method, ...args) => {
    if (!statsOn) return;
    try {
      stats[method](...args);
    } catch (error) {
      statsOn = false;
      console.error("Replay statistics stopped:", error);
    }
  };
  const chat = []; // { frame, row }, rows formatted by the same session code as the live chat
  let changed = true; // matches or goals changed since the last snapshot for the UI
  let indexCursor = null; // null once the analysis is over
  let indexDone = false;
  let indexError = null;
  let stoppedAt = null; // last frame analyzed when the analysis failed
  // Every frame up to this one can be reached at once.
  const analyzedFrame = () => (indexCursor ? indexCursor.frame : stoppedAt ?? totalFrames);

  const logRoom = { getPlayer: (id) => indexCursor?.room.state.getPlayer(id) ?? null };
  const logSession = getRoomSession(logRoom, API, { showControls: false });
  logSession.subscribe(() => {
    const rows = logSession.getSnapshot();
    if (rows.length > 0) chat.push({ frame: indexCursor.frame, row: rows[rows.length - 1] });
  });

  const teamOf = (player) => player?.team?.id;
  const addTeamPlayer = (match, id, teamId) => {
    const name = indexCursor.room.state.getPlayer(id)?.name;
    if (name == null) return;
    if (teamId === 1) match.red.add(name);
    else if (teamId === 2) match.blue.add(name);
  };
  const openNewMatch = () => {
    const state = indexCursor.room.state;
    const gameState = state.gameState;
    openMatch = {
      id: matches.length + 1,
      start: indexCursor.frame,
      end: null,
      redScore: gameState?.redScore ?? 0,
      blueScore: gameState?.blueScore ?? 0,
      stadium: gameState?.stadium?.name ?? state.stadium?.name ?? "",
      red: new Set(),
      blue: new Set(),
      goals: [],
    };
    for (const player of state.players) addTeamPlayer(openMatch, player.id, teamOf(player));
    matches.push(openMatch);
    feedStats("beginMatch", openMatch.id, state, indexCursor.frame);
    changed = true;
  };
  const closeMatch = (end) => {
    if (!openMatch) return;
    openMatch.end = end;
    // A game started and stopped within the same frame was never played.
    if (openMatch.end <= openMatch.start) {
      matches.pop();
      feedStats("discardMatch", openMatch.id);
    } else {
      feedStats("endMatch", end);
    }
    openMatch = null;
    changed = true;
  };

  const onIndexEvent = (name, args) => {
    logRoom["onAfter" + name.slice(2)]?.(...args);
    switch (name) {
      case "onGameStart":
        if (!openMatch) openNewMatch();
        break;
      case "onGameStop":
        closeMatch(indexCursor.frame);
        break;
      case "onPlayerBallKick":
        feedStats("kick", args[0]);
        break;
      case "onTeamGoal": {
        feedStats("goal", args[0]);
        const goal = { frame: indexCursor.frame, team: args[0] };
        goals.push(goal);
        if (openMatch) {
          openMatch.goals.push(goal);
          // The score is read from the game every frame too, but the game may be stopped in this frame.
          if (goal.team === 1) openMatch.redScore++;
          else if (goal.team === 2) openMatch.blueScore++;
          changed = true;
        }
        break;
      }
      case "onPlayerTeamChange":
        if (openMatch) addTeamPlayer(openMatch, args[0], args[1]);
        break;
      case "onAutoTeams":
        if (openMatch) {
          addTeamPlayer(openMatch, args[0], args[1]);
          addTeamPlayer(openMatch, args[2], args[3]);
        }
        break;
    }
  };

  // Catches what the callbacks did not tell: a replay that starts with the game on, scores.
  const checkGame = () => {
    const gameState = indexCursor.room.state.gameState;
    if (!gameState) {
      if (openMatch) closeMatch(indexCursor.frame);
    } else if (!openMatch) {
      openNewMatch();
    } else if (openMatch.redScore !== gameState.redScore || openMatch.blueScore !== gameState.blueScore) {
      openMatch.redScore = gameState.redScore;
      openMatch.blueScore = gameState.blueScore;
      changed = true;
    }
  };

  const addKeyframe = () => {
    const state = indexCursor.room.state;
    const size = estimateSnapshotBytes(state);
    keyframes.push({ frame: indexCursor.frame, next: indexCursor.next, snapshot: indexCursor.room.takeSnapshot(), size });
    keyframeBytes += size;
    // Over the memory budget: keep every other keyframe (they stay evenly spaced).
    while (keyframeBytes > memoryBudget && keyframes.length > 2) {
      interval *= 2;
      let kept = 0;
      keyframeBytes = 0;
      for (const keyframe of keyframes) {
        if (keyframe.frame % interval !== 0) continue;
        keyframes[kept++] = keyframe;
        keyframeBytes += keyframe.size;
      }
      keyframes.length = kept;
    }
  };

  // ---- Index snapshot for the UI (useSyncExternalStore) ----
  const indexListeners = new Set();
  let indexSnapshot = null;
  let lastNotify = -Infinity;
  const publishMatch = (match) => ({
    id: match.id,
    start: match.start,
    end: match.end,
    redScore: match.redScore,
    blueScore: match.blueScore,
    stadium: match.stadium,
    red: [...match.red],
    blue: [...match.blue],
    goals: [...match.goals],
  });
  const publishIndex = (force) => {
    const time = now();
    if (!force && !changed && time - lastNotify < PROGRESS_NOTIFY_MS) return;
    lastNotify = time;
    const analyzed = analyzedFrame();
    indexSnapshot = {
      indexedFrame: analyzed,
      progress: indexDone || totalFrames === 0 ? 1 : analyzed / totalFrames,
      done: indexDone,
      error: indexError,
      matches: changed || !indexSnapshot ? matches.map(publishMatch) : indexSnapshot.matches,
      goals: changed || !indexSnapshot ? [...goals] : indexSnapshot.goals,
    };
    changed = false;
    indexListeners.forEach((fn) => fn());
  };

  // ---- Playback state ----
  let playing = false;
  let speed = 1;
  let rangeStart = 0;
  let rangeEnd = totalFrames;
  let accumulator = 0;
  let lastTick = null;
  let pendingSeek = null;
  let destroyed = false;

  const setPlaying = (value) => {
    if (playing === value) return;
    playing = value;
    accumulator = 0;
    lastTick = null;
    options.onPlayingChange?.(value);
  };

  const keyframeAtOrBefore = (frame) => keyframes[Math.max(0, upperBound(keyframes, frame, (k) => k.frame) - 1)];
  const chatCount = (frame) => upperBound(chat, frame, (entry) => entry.frame);

  const seekNow = (target) => {
    const from = play.frame;
    const layoutBefore = layoutKey(play.room.state);
    const keyframe = keyframeAtOrBefore(target);
    muted = true;
    try {
      // Going on from where the room is beats restoring a keyframe further behind.
      if (play.frame > target || play.frame < keyframe.frame) play.restore(keyframe.snapshot, keyframe.frame, keyframe.next);
      while (play.frame < target) play.advance();
    } finally {
      muted = false;
    }
    accumulator = 0;
    options.onSeek?.({
      from,
      to: target,
      layoutChanged: layoutKey(play.room.state) !== layoutBefore,
      chatChanged: from > analyzedFrame() || chatCount(from) !== chatCount(target),
    });
  };

  // ---- Analysis loop ----
  const indexStep = () => {
    const goalCount = goals.length;
    indexCursor.advance();
    checkGame();
    feedStats("frame", indexCursor.frame, indexCursor.room.state);
    if (goals.length > goalCount && statsOn) {
      const goal = goals[goals.length - 1];
      const info = stats.lastGoal?.(indexCursor.frame);
      if (info) Object.assign(goal, { scorer: info.scorer, ownGoal: info.ownGoal });
      changed = true;
    }
    if (indexCursor.frame % interval === 0) addKeyframe();
  };

  const finishIndex = (error) => {
    if (error) {
      // Seeking still works up to where the analysis got.
      console.error("Replay analysis failed:", error);
      indexError = String(error?.message ?? error);
      stoppedAt = indexCursor ? indexCursor.frame : totalFrames;
    } else if (openMatch) {
      closeMatch(totalFrames + 1); // still on at the end of the file
    }
    indexDone = true;
    indexCursor?.room.destroy();
    indexCursor = null;
    scheduler.close();
    changed = true;
  };

  const runIndexSlice = () => {
    if (destroyed || indexDone) return;
    try {
      const deadline = now() + (pendingSeek != null ? URGENT_SLICE_MS : SLICE_MS);
      do {
        for (let i = 0; i < 64 && indexCursor.frame < totalFrames; i++) indexStep();
      } while (indexCursor.frame < totalFrames && now() < deadline);
      if (indexCursor.frame >= totalFrames) finishIndex();
    } catch (error) {
      finishIndex(error);
    }
    if (pendingSeek != null && pendingSeek <= analyzedFrame()) {
      const target = pendingSeek;
      pendingSeek = null;
      seekNow(target);
    } else if (pendingSeek != null && indexDone) {
      const target = analyzedFrame();
      pendingSeek = null;
      seekNow(target);
    }
    publishIndex(indexDone);
    if (!indexDone) scheduler.schedule(runIndexSlice);
  };

  indexCursor = createCursor(API, data, onIndexEvent);
  indexCursor.restore(data.roomData, 0, 0);
  indexCursor.applyEvents();
  checkGame();
  addKeyframe();
  if (totalFrames === 0) finishIndex();
  publishIndex(true);
  if (!indexDone) scheduler.schedule(runIndexSlice);

  const engine = {
    totalFrames,
    goalMarkers: data.goalMarkers,
    get frame() {
      return play.frame;
    },
    // Where the replay is, or is going to once a pending seek is done.
    get displayFrame() {
      return pendingSeek ?? play.frame;
    },
    get seeking() {
      return pendingSeek != null;
    },
    get state() {
      return play.room.state;
    },
    get gameState() {
      return play.room.state.gameState;
    },
    extrapolate: (milliseconds) => play.room.extrapolate(milliseconds),
    setListener(value) {
      listener = value;
    },

    // ---- Analysis results ----
    subscribeIndex(fn) {
      indexListeners.add(fn);
      return () => indexListeners.delete(fn);
    },
    getIndex: () => indexSnapshot,
    // Player and team statistics of match `matchId` (null: every match of the replay), as far as
    // the analysis got (see replayStats.js), or null if they failed. Computed again only once the
    // analysis went on.
    getStats(matchId = null) {
      const key = `${stats.version}|${matchId}`;
      if (statsCache.key !== key) {
        statsCache.key = key;
        try {
          statsCache.value = stats.summarize(matchId);
        } catch (error) {
          console.error("Replay statistics could not be summarized:", error);
          statsOn = false;
          statsCache.value = null;
        }
      }
      return statsCache.value;
    },
    // The chat rows the chat shows at `frame` (as if the replay had been played up to there).
    chatAt(frame) {
      const count = chatCount(frame);
      return chat.slice(Math.max(0, count - CHAT_HISTORY), count).map((entry) => entry.row);
    },
    get keyframeCount() {
      return keyframes.length;
    },
    get keyframeInterval() {
      return interval;
    },

    // ---- Navigation ----
    // Jumps to `frame` (kept inside the range). Returns false when it has to wait for the
    // analysis to get there first; onSeek tells when it is done.
    seek(frame) {
      if (destroyed) return false;
      const target = clamp(Math.round(frame), rangeStart, rangeEnd);
      if (target <= analyzedFrame() || indexDone) {
        pendingSeek = null;
        seekNow(Math.min(target, analyzedFrame()));
        return true;
      }
      pendingSeek = target;
      return false;
    },
    // One frame forward with its events shown, as if playing (stops playback).
    stepForward() {
      setPlaying(false);
      if (pendingSeek != null || play.frame >= rangeEnd) return;
      play.advance();
    },
    stepBackward() {
      setPlaying(false);
      return engine.seek(engine.displayFrame - 1);
    },
    setRange(start, end) {
      rangeStart = clamp(Math.round(start), 0, totalFrames);
      rangeEnd = clamp(Math.round(end), rangeStart, totalFrames);
      if (pendingSeek != null) pendingSeek = clamp(pendingSeek, rangeStart, rangeEnd);
    },
    getRange: () => ({ start: rangeStart, end: rangeEnd }),

    // ---- Playback ----
    get playing() {
      return playing;
    },
    get speed() {
      return speed;
    },
    setSpeed(value) {
      speed = value;
    },
    play() {
      if (destroyed) return;
      if (engine.displayFrame >= rangeEnd || engine.displayFrame < rangeStart) engine.seek(rangeStart);
      setPlaying(true);
    },
    pause() {
      setPlaying(false);
    },
    // Advances the replay by the game time elapsed since the last call, at the current speed.
    // `held` (e.g. while dragging the time bar) keeps it in place without pausing.
    tick(time, held = false) {
      if (destroyed) return;
      const elapsed = lastTick == null ? 0 : Math.min(MAX_TICK_MS, Math.max(0, time - lastTick));
      lastTick = time;
      if (!playing || held || pendingSeek != null) return;
      accumulator += elapsed * FRAMES_PER_MS * speed;
      let steps = Math.floor(accumulator);
      accumulator -= steps;
      try {
        while (steps-- > 0 && play.frame < rangeEnd) play.advance();
      } catch (error) {
        console.error("Replay playback failed:", error);
        setPlaying(false);
        return;
      }
      if (play.frame >= rangeEnd) setPlaying(false);
    },

    // ---- Export ----
    // A replay file of frames start..end, like Replay.trim but starting from the nearest
    // keyframe instead of simulating the whole file again.
    exportRange(start, end) {
      start = clamp(Math.round(start), 0, totalFrames);
      end = clamp(Math.round(end), start, totalFrames);
      if (start > analyzedFrame()) throw new Error("The replay is still being analyzed");
      const part = API.Replay.readAll(bytes); // a copy whose events can be renumbered
      if (start > 0) {
        // The room after `start` steps, before that frame's events: they stay in the file (its GameStart...).
        const cursor = createCursor(API, part, () => {});
        try {
          const keyframe = keyframeAtOrBefore(start - 1);
          cursor.restore(keyframe.snapshot, keyframe.frame, keyframe.next);
          while (cursor.frame < start - 1) cursor.advance();
          cursor.room.state.runSteps(1);
          part.roomData = cursor.room.takeSnapshot();
        } finally {
          cursor.room.destroy();
        }
      }
      part.events = part.events.filter((event) => event.frameNo >= start && event.frameNo <= end);
      part.events.forEach((event) => {
        event.frameNo -= start;
      });
      part.goalMarkers = part.goalMarkers
        .filter(({ frameNo }) => frameNo >= start && frameNo <= end)
        .map(({ frameNo, teamId }) => ({ frameNo: frameNo - start, teamId }));
      part.totalFrames = end - start + 1;
      return API.Replay.writeAll(part);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      playing = false;
      listener = null;
      scheduler.close();
      indexCursor?.room.destroy();
      indexCursor = null;
      play.room.destroy();
      keyframes.length = 0;
      indexListeners.clear();
    },
  };
  return engine;
}
