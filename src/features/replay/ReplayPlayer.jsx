import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import { getRoomSession } from "../game/roomSession.js";
import { createGameRenderer } from "../game/createGameRenderer.js";
import ChatBox from "../game/components/ChatBox.jsx";
import GameCanvas from "../game/components/GameCanvas.jsx";
import GameStateGUI from "../game/components/GameStateGUI.jsx";
import { hudChatPlacement } from "../game/hudLayout.js";
import { useHudLayout } from "../game/hudPreview.js";
import RoomHeader from "../game/components/RoomHeader.jsx";
import { downloadFile } from "../../utils/downloadFile.js";
import { getPendingReplay, clearPendingReplay } from "./replayStore.js";
import { createReplayEngine, FORWARDED_EVENTS } from "./replayEngine.js";
import {
  FRAMES_PER_SECOND, formatReplayTime, frameAtFraction, goalJumpTarget, goalMarkerClass, goalsFromMarkers,
  matchRange, rangeFraction, goalLeadFrame,
} from "./replayTimeline.js";
import Popup from "../../components/Popup.jsx";
import SettingsPopup from "../../components/SettingsPopup.jsx";
import { resolveHudLayout } from "../game/hudLayout.js";
import { getHudPreview, subscribeHudPreview } from "../game/hudPreview.js";
import { effectiveFpsLimit } from "../../utils/refreshRate.js";
import { useMonitorRefreshRate } from "../../hooks/useMonitorRefreshRate.js";
import { useLocalStorageState } from "../../hooks/useLocalStorageState.js";
import { goalLabel } from "./goalLabel.js";
import ReplayMatches from "./ReplayMatches.jsx";
import ReplayStats, { StatsIcon } from "./ReplayStats.jsx";
import { t, useT } from "../../i18n/index.js";
import "../../assets/css/replay.css";
import "../../assets/css/ball-font.css";

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];
const NORMAL_SPEED_INDEX = SPEEDS.indexOf(1);
const SEEK_STEP_FRAMES = 5 * FRAMES_PER_SECOND;
const ZOOM_VALUES = { 1: 1.0, 2: 1.25, 3: 1.5, 4: 1.75, 5: 2, 6: 2.25, 7: 2.5 };

const noop = () => {};
const subscribeNothing = () => noop;
const noIndex = () => null;
// What the renderer gets once the replay is gone: nothing to draw.
const EMPTY_STATE = { gameState: null };

// The room list opens a replay with setPendingReplay(name, bytes) and a visit to /Replay.
export default function ReplayPlayer() {
  const pending = getPendingReplay();
  if (!pending) return <Navigate to="/RoomList" replace />;
  return <ReplayView replay={pending} />;
}

function ReplayError({ message, onClose }) {
  useT();
  return (
    <div className="disconnected-view">
      <div className="dialog basic-dialog">
        <h1>{t("Can't open replay")}</h1>
        <p>{message}</p>
        <button onClick={onClose}>{t("Ok")}</button>
      </div>
    </div>
  );
}

function ReplayView({ replay }) {
  useT();
  const API = window.API;
  const navigate = useNavigate();
  const { player, setPlayerField } = usePlayerData();
  const hudLayout = useHudLayout(player);
  const playerRef = useRef(player);
  useEffect(() => { playerRef.current = player; });

  const engineRef = useRef(null);
  const rendererRef = useRef(null);
  // The renderer, as the Settings take it to apply changes right away.
  const viewRef = useRef({ renderer: null });
  const settingsOpenRef = useRef(false);
  const canvasRef = useRef(null);
  const chatInputRef = useRef(null);
  const progressRef = useRef(null);
  const tooltipRef = useRef(null);
  const timebarRef = useRef(null);
  const speedIndexRef = useRef(NORMAL_SPEED_INDEX);
  // The frames the time bar covers: the whole replay or the match being watched.
  const rangeRef = useRef({ start: 0, end: 0 });
  const scrubRef = useRef(null); // the pointer dragging the time bar
  const gameStartedRef = useRef(null);
  const matchesOpenedRef = useRef(false);

  const [engine, setEngine] = useState(null);
  const [error, setError] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(NORMAL_SPEED_INDEX);
  const [timeText, setTimeText] = useState(formatReplayTime(0));
  const [gameStarted, setGameStarted] = useState(false);
  const [showRoomView, setShowRoomView] = useState(false);
  const [players, setPlayers] = useState([]);
  const [roomName, setRoomName] = useState("");
  const [stadiumName, setStadiumName] = useState("");
  const [timeLimit, setTimeLimit] = useState(0);
  const [scoreLimit, setScoreLimit] = useState(0);
  const [teamsLocked, setTeamsLocked] = useState(true);
  const [matchId, setMatchId] = useState(null);
  const [showMatches, setShowMatches] = useState(false);
  const [exportError, setExportError] = useState(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [rendererObj, setRendererObj] = useState(null);
  const [chatCollapsed, setChatCollapsed] = useLocalStorageState("replayChatCollapsed", false);
  const [followId, setFollowId] = useState(null);
  const [watchingId, setWatchingId] = useState(null); // the match the current frame is in
  const matchesRef = useRef([]);
  // The statistics dialog, open on a match (or on the whole replay: matchId null).
  const [statsOpen, setStatsOpen] = useState(null); // { matchId } | null

  // Matches, goals and progress of the analysis that runs in the background.
  const index = useSyncExternalStore(engine ? engine.subscribeIndex : subscribeNothing, engine ? engine.getIndex : noIndex);
  const totalFrames = engine?.totalFrames ?? 0;
  const selectedMatch = (matchId != null && index?.matches.find((match) => match.id === matchId)) || null;
  const range = useMemo(
    () => (selectedMatch ? matchRange(selectedMatch) : null) ?? { start: 0, end: totalFrames },
    [selectedMatch, totalFrames],
  );
  // The analysis knows who scored; until it is done, the file's markers stand in.
  const goals = useMemo(
    () => selectedMatch?.goals
      ?? (index?.done && !index.error ? index.goals : goalsFromMarkers(engine?.goalMarkers)),
    [selectedMatch, engine, index],
  );
  useEffect(() => { matchesRef.current = index?.matches ?? []; });
  const goalsRef = useRef(goals);
  useEffect(() => { goalsRef.current = goals; });

  // Stands in for a room so the renderer, chat, scoreboard and room view can read the replay's state.
  const roomRef = useRef(null);
  if (!roomRef.current) {
    const state = () => engineRef.current?.state ?? null;
    roomRef.current = {
      get state() { return state(); },
      get gameState() { return state()?.gameState ?? null; },
      get players() { return state()?.players ?? []; },
      get name() { return state()?.name ?? ""; },
      get stadium() { return state()?.stadium ?? null; },
      currentPlayerId: -1,
      isHost: true, // keeps the network graph hidden: a replay has no connection
      getPlayer: (id) => state()?.getPlayer(id) ?? null,
      extrapolate: (ms) => engineRef.current?.extrapolate(ms) ?? EMPTY_STATE,
      isRecording: () => false,
      setChatIndicatorActive: noop,
      _onVariableValueChange: (addon, name, oldValue, newValue) =>
        rendererRef.current?.onVariableValueChange?.(addon, name, oldValue, newValue),
    };
  }
  const session = useMemo(() => getRoomSession(roomRef.current, API, { showControls: false }), [API]);

  const syncRoomInfo = useCallback(() => {
    const state = engineRef.current?.state;
    if (!state) return;
    setPlayers([...state.players]);
    setRoomName(state.name || replay.name);
    setStadiumName(state.stadium?.name ?? "");
    setTimeLimit(state.timeLimit);
    setScoreLimit(state.scoreLimit);
    setTeamsLocked(state.teamsLocked);
    const started = !!state.gameState;
    setGameStarted(started);
    // Like a game starting or stopping; otherwise the room view stays as the player left it.
    if (started !== gameStartedRef.current) setShowRoomView(!started);
    gameStartedRef.current = started;
  }, [replay.name]);

  const leave = useCallback(() => {
    clearPendingReplay();
    navigate("/RoomList");
  }, [navigate]);

  const saveZoom = useCallback((zoomCoeff) => {
    setPlayerField("renderer", { ...playerRef.current.renderer, zoomCoeff });
  }, [setPlayerField]);

  // Engine, renderer and their teardown.
  useEffect(() => {
    const canvas = canvasRef.current;
    const room = roomRef.current;
    let cancelled = false;
    let created = null;
    const listener = {};
    for (const name of FORWARDED_EVENTS) {
      const sessionHandler = "onAfter" + name.slice(2);
      listener[name] = (...args) => {
        rendererRef.current?.[name]?.(...args);
        room[sessionHandler]?.(...args);
      };
    }
    try {
      created = createReplayEngine(API, replay.data, {
        listener,
        onPlayingChange: setPlaying,
        onSeek: ({ to, layoutChanged, chatChanged }) => {
          // The renderer and the chat missed the events skipped over: rebuild what changed.
          if (layoutChanged) {
            const renderer = rendererRef.current;
            if (created.gameState) renderer?.onGameStart?.();
            else renderer?.onGameStop?.();
          }
          if (chatChanged) session.replace(created.chatAt(to));
          syncRoomInfo();
        },
      });
    } catch (err) {
      setError(String(err?.message ?? err));
      return;
    }
    engineRef.current = created;
    rangeRef.current = { start: 0, end: created.totalFrames };
    created.setSpeed(SPEEDS[speedIndexRef.current]);
    session.replace(created.chatAt(created.frame));
    syncRoomInfo();
    setEngine(created);
    canvas.focus();

    createGameRenderer(API, canvas, playerRef.current.renderer, { isCancelled: () => cancelled, hud: playerRef.current.hud })
      .then((renderer) => {
        if (!renderer) return;
        renderer.room = room;
        renderer.extrapolation = 0; // nothing to predict: the replay holds every frame
        renderer.initialize();
        rendererRef.current = renderer;
        viewRef.current.renderer = renderer;
        setRendererObj(renderer);
      })
      .catch((err) => console.error("Renderer init error:", err));

    created.play();

    return () => {
      cancelled = true;
      rendererRef.current?.finalize();
      rendererRef.current = null;
      viewRef.current.renderer = null;
      engineRef.current = null;
      created.destroy();
    };
  }, [API, replay, session, syncRoomInfo]);

  // FPS limit and HUD layout follow the Settings while the replay is open, as in a game.
  const { hz: monitorHz } = useMonitorRefreshRate();
  const { fpsLimit, targetFPS, showFPS, showInputLag, showNetGraph, showPacketLoss } = player.renderer;
  useEffect(() => {
    if (rendererObj) rendererObj.targetFPS = effectiveFpsLimit({ fpsLimit, targetFPS }, monitorHz);
  }, [rendererObj, fpsLimit, targetFPS, monitorHz]);
  useEffect(() => {
    if (!rendererObj?.setHudLayout) return;
    const saved = resolveHudLayout(player.hud, { showFPS, showInputLag, showNetGraph, showPacketLoss });
    const apply = () => {
      const layout = getHudPreview() ?? saved;
      // A collapsed chat leaves no room for itself under the field.
      rendererObj.setHudLayout(chatCollapsed ? { ...layout, chat: { ...layout.chat, visible: false } } : layout);
    };
    apply();
    return subscribeHudPreview(apply);
  }, [rendererObj, player.hud, showFPS, showInputLag, showNetGraph, showPacketLoss, chatCollapsed]);

  // The camera follows the player picked with a click, whatever the stadium's camera does.
  useEffect(() => {
    if (!rendererObj) return;
    rendererObj.followPlayerId = followId ?? -1;
    rendererObj.forceFollow = followId != null;
  }, [rendererObj, followId]);

  const toggleChatCollapsed = useCallback(() => setChatCollapsed((prev) => !prev), [setChatCollapsed]);

  const openSettings = useCallback(() => {
    settingsOpenRef.current = true;
    setShowSettings(true);
  }, []);
  const closeSettings = useCallback(() => {
    settingsOpenRef.current = false;
    setShowSettings(false);
  }, []);

  // Room view, player list and limits follow the replay's events.
  useEffect(() => {
    const updatePlayers = () => setPlayers([...roomRef.current.players]);
    return session.subscribeEvents({
      onAfterPlayerJoin: updatePlayers,
      onAfterPlayerLeave: updatePlayers,
      onAfterPlayerAdminChange: updatePlayers,
      onAfterPlayerTeamChange: updatePlayers,
      onAfterAutoTeams: updatePlayers,
      onAfterStadiumChange: (stadium) => setStadiumName(stadium.name),
      onAfterTeamsLockChange: setTeamsLocked,
      onAfterScoreLimitChange: setScoreLimit,
      onAfterTimeLimitChange: setTimeLimit,
      onAfterGameStart: () => {
        gameStartedRef.current = true;
        setGameStarted(true);
        setShowRoomView(false);
      },
      onAfterGameStop: () => {
        gameStartedRef.current = false;
        setGameStarted(false);
        setShowRoomView(true);
      },
    });
  }, [session]);

  // Plays the replay and moves the time label and progress bar, once per frame without re-rendering.
  useEffect(() => {
    if (!engine) return;
    let raf;
    let lastText = null;
    let lastMatch = null;
    const loop = (time) => {
      raf = requestAnimationFrame(loop);
      engine.tick(time, !!scrubRef.current);
      const range = rangeRef.current;
      const frame = engine.displayFrame;
      if (progressRef.current) progressRef.current.style.width = `${rangeFraction(frame, range) * 100}%`;
      const text = formatReplayTime(frame - range.start);
      const watching = matchesRef.current.find((m) => frame >= m.start && (m.end == null || frame < m.end))?.id ?? null;
      if (watching !== lastMatch) {
        lastMatch = watching;
        setWatchingId(watching);
      }
      if (text !== lastText) {
        lastText = text;
        setTimeText(text);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  // More than one match in the file: show them (once; then it is the player's call).
  const matchCount = index?.matches.length ?? 0;
  useEffect(() => {
    if (matchCount < 2 || matchesOpenedRef.current) return;
    matchesOpenedRef.current = true;
    setShowMatches(true);
  }, [matchCount]);

  const seek = useCallback((frame) => engineRef.current?.seek(frame), []);
  const seekBy = useCallback((frames) => {
    const engine = engineRef.current;
    if (engine) engine.seek(engine.displayFrame + frames);
  }, []);
  const restart = useCallback(() => seek(rangeRef.current.start), [seek]);

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.playing) engine.pause();
    else engine.play();
  }, []);

  const changeSpeed = useCallback((step) => {
    const next = Math.max(0, Math.min(SPEEDS.length - 1, speedIndexRef.current + step));
    speedIndexRef.current = next;
    setSpeedIndex(next);
    engineRef.current?.setSpeed(SPEEDS[next]);
  }, []);

  const stepFrame = useCallback((direction) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (direction > 0) engine.stepForward();
    else engine.stepBackward();
  }, []);

  const jumpToGoal = useCallback((direction) => {
    const engine = engineRef.current;
    if (!engine) return;
    const target = goalJumpTarget(goalsRef.current, engine.displayFrame, direction, rangeRef.current);
    if (target != null) engine.seek(target);
  }, []);

  const toggleMatches = useCallback(() => {
    matchesOpenedRef.current = true;
    setShowMatches((prev) => !prev);
  }, []);
  const closeMatches = useCallback(() => setShowMatches(false), []);
  // On the match being watched, or on the one picked in the Matches dialog.
  const openStats = useCallback((id) => setStatsOpen({ matchId: id ?? null }), []);
  const toggleStats = useCallback(() => setStatsOpen((prev) => (prev ? null : { matchId })), [matchId]);
  const closeStats = useCallback(() => setStatsOpen(null), []);

  // Watches one match alone (null: the whole replay again).
  const selectMatch = useCallback((id) => {
    const engine = engineRef.current;
    if (!engine) return;
    const match = id == null ? null : engine.getIndex()?.matches.find((m) => m.id === id);
    const matchFrames = matchRange(match);
    if (id != null && !matchFrames) return; // still being analyzed
    const nextRange = matchFrames ?? { start: 0, end: engine.totalFrames };
    rangeRef.current = nextRange;
    engine.setRange(nextRange.start, nextRange.end);
    setMatchId(id);
    setExportError(null);
    if (matchFrames) {
      engine.seek(matchFrames.start);
      engine.play();
    }
  }, []);

  const watchGoal = useCallback((matchId, goal) => {
    selectMatch(matchId);
    const engine = engineRef.current;
    if (!engine) return;
    engine.seek(goalLeadFrame(goal, engine.getRange()));
    engine.play();
  }, [selectMatch]);

  const exportMatch = useCallback((match) => {
    const engine = engineRef.current;
    const frames = matchRange(match);
    if (!engine || !frames) return;
    try {
      const data = engine.exportRange(frames.start, frames.end);
      const baseName = replay.name.replace(/\.hbr2?$/i, "") || "replay";
      downloadFile(`${baseName}-match${match.id}.hbr2`, "octet/stream", data);
      setExportError(null);
    } catch (err) {
      setExportError(t("Could not export the match ({error}).", { error: err?.message ?? err }));
    }
  }, [replay.name]);

  // Keyboard and mouse wheel.
  useEffect(() => {
    const canvas = canvasRef.current;
    const onKeyDown = (e) => {
      const engine = engineRef.current;
      if (!engine || settingsOpenRef.current || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target?.tagName)) return;
      switch (e.code) {
        case "Space":
          e.preventDefault();
          if (!e.repeat) togglePlay();
          break;
        case "ArrowLeft":
          e.preventDefault();
          seekBy(-SEEK_STEP_FRAMES);
          break;
        case "ArrowRight":
          e.preventDefault();
          seekBy(SEEK_STEP_FRAMES);
          break;
        case "ArrowUp":
          e.preventDefault();
          changeSpeed(1);
          break;
        case "ArrowDown":
          e.preventDefault();
          changeSpeed(-1);
          break;
        case "Comma":
          stepFrame(-1);
          break;
        case "Period":
          stepFrame(1);
          break;
        case "PageUp":
        case "BracketLeft":
          e.preventDefault();
          jumpToGoal(-1);
          break;
        case "PageDown":
        case "BracketRight":
          e.preventDefault();
          jumpToGoal(1);
          break;
        case "KeyM":
          if (!e.repeat) toggleMatches();
          break;
        case "KeyC":
          if (!e.repeat) toggleChatCollapsed();
          break;
        case "KeyS":
          if (!e.repeat) toggleStats();
          break;
        case "Escape":
          if (engine.gameState) setShowRoomView((prev) => !prev);
          break;
        case "NumpadAdd":
        case "NumpadSubtract":
          rendererRef.current?.onKeyDown?.(e);
          break;
        default: {
          const zoom = /^Digit([1-7])$/.exec(e.code)?.[1];
          const renderer = rendererRef.current;
          if (zoom && renderer) saveZoom(renderer.setZoom(canvas.width / 2, canvas.height / 2, ZOOM_VALUES[zoom]));
        }
      }
    };
    const onWheel = (e) => {
      const renderer = rendererRef.current;
      if (renderer) saveZoom(renderer.onWheel(e));
    };
    const onContextMenu = (e) => e.preventDefault();
    // A click on a player follows him; on him again or on the field, back to the ball.
    const onClick = (e) => {
      const renderer = rendererRef.current;
      if (e.button !== 0 || !renderer?.mapToCanvas) return;
      let picked = null;
      let best = Infinity;
      for (const p of engineRef.current?.state?.players ?? []) {
        const disc = p.disc;
        const at = disc && renderer.mapToCanvas(disc.pos.x, disc.pos.y);
        const edge = at && renderer.mapToCanvas(disc.pos.x + disc.radius, disc.pos.y);
        if (!edge) continue;
        const distance = Math.hypot(at.x - e.offsetX, at.y - e.offsetY);
        if (distance <= Math.hypot(edge.x - at.x, edge.y - at.y) + 6 && distance < best) {
          best = distance;
          picked = p.id;
        }
      }
      setFollowId((prev) => (picked === prev ? null : picked));
    };
    window.addEventListener("keydown", onKeyDown);
    canvas.addEventListener("wheel", onWheel);
    canvas.addEventListener("contextmenu", onContextMenu);
    canvas.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("click", onClick);
    };
  }, [togglePlay, seekBy, changeSpeed, stepFrame, jumpToGoal, toggleMatches, toggleStats, toggleChatCollapsed, saveZoom]);

  // Time bar: the tooltip tells the time under the pointer; pressing and dragging seeks as it moves.
  const pointerTarget = (e) => {
    const rect = timebarRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    return { x, frame: frameAtFraction(rect.width ? x / rect.width : 0, rangeRef.current) };
  };
  // The goal whose marker is under the pointer, if any.
  const goalAt = (x) => {
    const width = timebarRef.current.getBoundingClientRect().width;
    const range = rangeRef.current;
    return goalsRef.current.find((goal) => goal.frame >= range.start && goal.frame <= range.end
      && Math.abs(rangeFraction(goal.frame, range) * width - x) <= 5) ?? null;
  };
  const showTimeTooltip = ({ x, frame }) => {
    const tooltip = tooltipRef.current;
    if (!tooltip) return;
    const goal = goalAt(x);
    const time = formatReplayTime((goal?.frame ?? frame) - rangeRef.current.start);
    tooltip.textContent = goal ? `${time} ${goalLabel(goal)}` : time;
    const width = timebarRef.current.getBoundingClientRect().width;
    tooltip.style.left = `${Math.max(0, Math.min(width - tooltip.offsetWidth, x - tooltip.offsetWidth / 2))}px`;
  };
  const onTimebarPointerDown = (e) => {
    if (e.button !== 0 || !engineRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    scrubRef.current = e.pointerId;
    setScrubbing(true);
    const target = pointerTarget(e);
    showTimeTooltip(target);
    const goal = goalAt(target.x);
    seek(goal ? goalLeadFrame(goal, rangeRef.current) : target.frame);
  };
  const onTimebarPointerMove = (e) => {
    const target = pointerTarget(e);
    showTimeTooltip(target);
    if (scrubRef.current === e.pointerId) seek(target.frame);
  };
  const onTimebarPointerUp = (e) => {
    if (scrubRef.current !== e.pointerId) return;
    scrubRef.current = null;
    setScrubbing(false);
  };

  const goalMarkers = useMemo(() => goals
    .filter((goal) => goal.frame >= range.start && goal.frame <= range.end)
    .map((goal, i) => ({ key: i, className: goalMarkerClass(goal.team), left: `${rangeFraction(goal.frame, range) * 100}%` })),
  [goals, range]);

    const matchStarts = selectedMatch ? [] : (index?.matches ?? []).filter((m) => m.start > 0);
  const followed = followId != null ? players.find((p) => p.id === followId) : null;

  if (error) return <ReplayError message={error} onClose={leave} />;

  const chatHud = hudChatPlacement(hudLayout, showRoomView, player.chat.height);
  const chatClass = `${chatHud.hidden ? " chat-hidden" : ""}${chatHud.free ? " hud-free-chat" : ""}`;

  return (
    <div tabIndex={-1} className="game-view replayer" style={{ "--chat-opacity": `${player.chat.opacity}` }}>
      <div className="gameplay-section">
        <div className="game-state-view" style={{ visibility: gameStarted ? "visible" : "hidden" }}>
          <div className="bar-container" style={{ pointerEvents: "none" }}>
            <GameStateGUI roomRef={roomRef} />
          </div>
          <GameCanvas canvasRef={canvasRef} />
        </div>
      </div>

      <div className="top-section" style={{ zIndex: showRoomView ? 2 : 0 }}>
        {showRoomView ? (
          <RoomHeader
            roomRef={roomRef}
            roomName={roomName}
            stadiumName={stadiumName}
            isAdmin={false}
            teamsLocked={teamsLocked}
            gameStarted={gameStarted}
            timeLimit={timeLimit}
            scoreLimit={scoreLimit}
            setTimeLimit={noop}
            setScoreLimit={noop}
            handleRec={noop}
            handleLink={noop}
            handleLeave={leave}
            handleStadiumPick={noop}
            players={players}
            setPopup={noop}
          />
        ) : null}
      </div>

      <div tabIndex={-1} className={`bottom-section${chatClass}`} style={{ display: chatCollapsed ? "none" : undefined, zIndex: 2, width: chatHud.free ? undefined : "50vw" }}>
        <ChatBox
          session={session}
          onChatSubmit={noop}
          chatInputRef={chatInputRef}
          height={player.chat.height}
          chat={player.chat}
          setPlayerField={setPlayerField}
          roomRef={roomRef}
          hud={chatHud}
        />
        <div className="bottom-spacer" />
      </div>

      {followId != null ? (
        <button className="replay-following" onClick={() => setFollowId(null)}>
          {t("Following {name}", { name: followed?.name ?? "" })}
          <span>{t("Stop following")}</span>
        </button>
      ) : null}

      <div className="buttons" style={{ zIndex: 2 }}>
        <button data-hook="menu" disabled={!gameStarted} onClick={() => setShowRoomView((prev) => !prev)}>
          <i className="icon-menu" />{t("Menu")}<span className="tooltip">{t("Toggle room view")} [Escape]</span>
        </button>
        <button data-hook="settings" onClick={openSettings}><i className="icon-cog" /></button>
      </div>
      <Popup PopupComponent={showSettings ? SettingsPopup : null} closePopup={closeSettings} popupComponentProps={{ viewRef: viewRef.current }} />

      {showMatches && engine ? (
        <ReplayMatches
          index={index}
          totalFrames={totalFrames}
          selectedId={selectedMatch?.id ?? null}
          watchingId={watchingId}
          onSelect={selectMatch}
          onGoal={watchGoal}
          onExport={exportMatch}
          onStats={openStats}
          exportError={exportError}
          onClose={closeMatches}
        />
      ) : null}

      {statsOpen && engine ? (
        <ReplayStats engine={engine} index={index} matchId={statsOpen.matchId} onClose={closeStats} />
      ) : null}

      <div className="replay-controls-view" style={{ zIndex: 3 }}>
        <button data-hook="reset" onClick={restart}>
          <i className="icon-to-start" /><span className="tooltip">{t("Restart")}</span>
        </button>
        <button data-hook="prevgoal" className="compact" onClick={() => jumpToGoal(-1)} disabled={goalMarkers.length === 0}>
          <i className="icon-left-dir" /><i className="ball-futbol" /><span className="tooltip">{t("Previous goal")} [PgUp]</span>
        </button>
        <button data-hook="play" onClick={togglePlay}>
          <i className={playing ? "icon-pause" : "icon-play"} /><span className="tooltip">{playing ? t("Pause") : t("Play")} [Space]</span>
        </button>
        <button data-hook="nextgoal" className="compact" onClick={() => jumpToGoal(1)} disabled={goalMarkers.length === 0}>
          <i className="ball-futbol" /><i className="icon-right-dir" /><span className="tooltip">{t("Next goal")} [PgDn]</span>
        </button>
        <button data-hook="prevframe" className="compact frame-step" onClick={() => stepFrame(-1)}>
          <i className="icon-left-dir" /><span className="tooltip">{t("Previous frame")} [,]</span>
        </button>
        <button data-hook="nextframe" className="compact frame-step" onClick={() => stepFrame(1)}>
          <i className="icon-right-dir" /><span className="tooltip">{t("Next frame")} [.]</span>
        </button>
        <button data-hook="spddn" onClick={() => changeSpeed(-1)} disabled={speedIndex === 0}>
          -<span className="tooltip">{t("Slower")} [Down]</span>
        </button>
        <div data-hook="spd">{SPEEDS[speedIndex]}x</div>
        <button data-hook="spdup" onClick={() => changeSpeed(1)} disabled={speedIndex === SPEEDS.length - 1}>
          +<span className="tooltip">{t("Faster")} [Up]</span>
        </button>
        <div data-hook="time">{timeText} / {formatReplayTime(range.end - range.start)}</div>
        <div
          className={`timebar${scrubbing ? " dragging" : ""}`}
          data-hook="timebar"
          ref={timebarRef}
          onPointerDown={onTimebarPointerDown}
          onPointerMove={onTimebarPointerMove}
          onPointerUp={onTimebarPointerUp}
          onPointerCancel={onTimebarPointerUp}
        >
          <div className="barbg">
            <div className="bar" data-hook="progbar" ref={progressRef} />
          </div>
          {matchStarts.map((m) => (
            <div key={`match${m.id}`} className="match-start" style={{ left: `${rangeFraction(m.start, range) * 100}%` }} />
          ))}
          {goalMarkers.map(({ key, className, left }) => (
            <div key={key} className={className} style={{ left }} />
          ))}
          <div className="timetooltip" data-hook="timetooltip" ref={tooltipRef} />
        </div>
        <button data-hook="chat" className={chatCollapsed ? "" : "active"} onClick={toggleChatCollapsed}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M1 2h14v9H7l-4 4v-4H1z" /></svg>
          <span className="tooltip">{chatCollapsed ? t("Show chat") : t("Hide chat")} [C]</span>
        </button>
        <button data-hook="matches" className={showMatches ? "active" : ""} onClick={toggleMatches}>
          <i className="icon-award" />
          <span className="label">{selectedMatch ? t("Match {n}", { n: selectedMatch.id }) : t("Matches")}</span>
          <span className="tooltip">{t("Matches")} [M]</span>
        </button>
        <button data-hook="stats" className={statsOpen ? "active" : ""} onClick={toggleStats}>
          <StatsIcon />
          <span className="label">{t("Stats")}</span>
          <span className="tooltip">{t("Statistics")} [S]</span>
        </button>
        <button data-hook="leave" onClick={leave}>
          <i className="icon-logout" />{t("Leave")}
        </button>
      </div>
    </div>
  );
}
