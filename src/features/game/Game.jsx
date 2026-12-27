import React, { useEffect, useRef, useState, useMemo } from "react";
import { createGameRenderer } from './createGameRenderer.js';
import setGameInputs from "./gameInput.js";
import { createBenchmark } from "./benchmark.js";
import { installExtrapolationCache } from "./extrapolationCache.js";
import { usePlayerData } from '../../hooks/usePlayerData.jsx';
import LeaveRoomPopup from "./components/popups/LeaveRoomPopup.jsx";
import RoomLinkPopup from "./components/popups/RoomLinkPopup.jsx";
import { HEADLESS_TOKEN_URL, applyRoomToken, roomLinkFor } from "../rooms/haxballCaptcha.js";
import StadiumPickPopup from "./components/popups/StadiumPickPopup.jsx";
import KitManagerPopup from "../kits/KitManagerPopup.jsx";
import { kitToTeamColorsArgs, parseColorsCommand } from "../kits/kits.js";
import SettingsPopup from '../../components/SettingsPopup.jsx'
import { downloadFile } from "../../utils/downloadFile.js";
import ChatBox from './components/ChatBox.jsx';
import RoomHeader from './components/RoomHeader.jsx';
import GameCanvas from './components/GameCanvas.jsx';
import GameStateGUI from './components/GameStateGUI.jsx';
import { createSoundEngine } from "../audio/soundEngine.js";
import { announcementSound, chatMessageSound } from "../audio/soundSettings.js";
import Popup from '../../components/Popup.jsx'
import { useCallback } from "react";
import SoundButton from "./components/SoundButton.jsx";
import TouchControls from "./components/TouchControls.jsx";
import ChatIcon from "./components/ChatIcon.jsx";
import { nearestZoomLevel } from "./zoom.js";
import PluginButtons from "../plugins/PluginButtons.jsx";
import { drawOverlays, emit as emitClientEvent, frameRendered, getChatCommands, hasOverlays, isHudHidden, pingChanged, playerLeftRoom, runChatCommand, setCurrentRoom } from "../plugins/clientPlugins.js";
import { wantsTouchControls } from "../../platform/index.js";
import { getRoomSession } from './roomSession.js';
import { getStadiumStore } from "../stadiums/stadiumLibrary.js";
import { hudChatPlacement, resolveHudLayout } from "./hudLayout.js";
import { effectiveFpsLimit } from "../../utils/refreshRate.js";
import { useMonitorRefreshRate } from "../../hooks/useMonitorRefreshRate.js";
import { getHudPreview, subscribeHudPreview, useHudLayout } from "./hudPreview.js";
import { t, useT } from "../../i18n/index.js";
import { useClips } from "../clips/useClips.js";
import { keyLabel } from "../plugins/keyNames.js";
import { insertMention, roomPlayerLimit } from "./playerChat.js";
import { accessDeniedText, canUseCommand, commandPermissions, commandUsage, findBuiltinCommand, helpLines, helpTopic, listCommands } from "./chatCommands.js";
import { describeRoom } from "../discord/activity.js";
import { setRoomPresence } from "../discord/discordPresence.js";
import { log } from "../debug/debugLog.js";

// Every chat command, the client's own and the plugins' (for the chat box's list and /help).
const allChatCommands = () => listCommands(getChatCommands());

// roomInfo (optional): what the client knew about the room before entering it, which a joined
// player can't ask the room: { id, name, maxPlayers, password (bool), flag }, any of them missing.
export default function Game({ roomRef, usingCustomAPI, roomInfo }) {
  useT();
  const roomInfoRef = useRef(roomInfo);
  roomInfoRef.current = roomInfo;
  const API = useMemo(()=>(usingCustomAPI || window.API), [usingCustomAPI]);
  const session = useMemo(() => getRoomSession(roomRef.current, API), [roomRef, API]);
  const { player, setPlayerField } = usePlayerData();
  // Before the room effects: on leave, the recorder is given back before the room is left.
  const clips = useClips(roomRef, session, API, player.clips);
  const [roomName, setRoomName] = useState(null);
  const [stadiumName, setStadiumName] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showRoomView, setShowRoomView] = useState(false);
  const [players, setPlayers] = useState([]);
  const [teamsLocked, setTeamsLocked] = useState(true);
  const [gameStarted, setGameStarted] = useState(false);
  const [popup, setPopup] = useState(null);
  const [timeLimit, setTimeLimit] = useState(0);
  const [scoreLimit, setScoreLimit] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const canvasRef = useRef(null);
  const chatInput = useRef(null);
  const soundInstanceRef = useRef(null);
  const soundRef = useRef(null);
  const [uiVisible, setUiVisible] = useState(true);
  const uiVisibleRef = useRef(true);
  // Hidden with the "toggle chat" key; each room starts with the chat shown.
  const [chatHidden, setChatHidden] = useState(false);
  const [rendererObj, setRendererObj] = useState(null);
  const timerRef = useRef(null);
  const keysHandlerRef = useRef(null);
  const [touchControls] = useState(wantsTouchControls);
  const onTouchKeys = useCallback((bits) => keysHandlerRef.current?.setTouchBits(bits), []);
  const onTouchChat = useCallback(() => chatInput.current?.focus(), []);
  const onTouchView = useCallback(() => {
    const { viewA = 1, viewB = 3 } = playerRef.current.touch ?? {};
    keysHandlerRef.current?.toggleView(viewA, viewB);
  }, []);
  const benchmarkRef = useRef(null);
  const playerRef = useRef(player);
  useEffect(() => {
    playerRef.current = player;
  });

  const showUI = useCallback(() => {
    if (!uiVisibleRef.current) {
      uiVisibleRef.current = true;
      setUiVisible(true);
    }
  }, []);

  const hideUI = useCallback(() => {
    if (uiVisibleRef.current) {
      uiVisibleRef.current = false;
      setUiVisible(false);
    }
  }, []);

  const requestLock = () => {
    // Pointer lock only makes sense with a mouse; on a touch screen it just fails.
    if (!player.chat.alwaysHide || touchControls) return;
    const canvas = canvasRef.current;
    try {
      canvas?.requestPointerLock()?.catch?.(() => {});
    } catch {
      // not supported here
    }
  };

  const handleActivity = useCallback(() => {
    if (document.activeElement === chatInput.current) return;

    clearTimeout(timerRef.current);

    showUI();

    if (
      player.chat.alwaysHide &&
      !showRoomView &&
      document.pointerLockElement !== canvasRef.current
    ) {
      requestLock();
    }

    timerRef.current = setTimeout(() => {
      if (document.activeElement === chatInput.current) return;

      hideUI();
    }, 3000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player.chat.alwaysHide, showRoomView, showUI, hideUI]);

  const getPlayerField = useCallback((field) => {
    return playerRef.current[field];
  }, []);

  const chatApi = useMemo(()=>({
    receiveChatMessage: (nick, msg) => {
      session.addRow({ type: 0, content: nick + ": " + msg });
    },
    receiveAnnouncement: (msg, color, style) => {
      session.addRow({ type: 1, content: msg, color, font: style });
    },
    receiveNotice: (msg) => {
      session.notice(msg);
    },
    focusOnChat: () => {
      if (document.activeElement === chatInput.current) canvasRef.current.focus();
      else chatInput.current.focus();
      handleActivity();
    },
    blurChat: () => chatInput.current.blur(),
    toggleChat: () => {
      setChatHidden((hidden) => !hidden);
      // With the chat set to auto-hide, a chat brought back shows right away.
      handleActivity();
    },
  }), [handleActivity, session]);

  // The kits manager: the "Kits" button of the room view and the /kits command.
  const handleKits = useCallback(() => setPopup({
    component: KitManagerPopup,
    props: {
      room: roomRef.current,
      showPopup: setPopup
    }
  }), [roomRef]);

  const analyzeChatCommand = useCallback((msg) => {
    if (!msg || msg.charAt(0) !== "/") return false;
    const room = roomRef.current;
    const tokens = msg.substring(1).split(" ");
    var { parseHexInt } = API.Utils;
    const usage = (name) => chatApi.receiveNotice(t("Usage: {usage}", { usage: commandUsage(name) }));
    // Who can use each command is in the list of chatCommands.js.
    const builtin = findBuiltinCommand(tokens[0]);
    if (builtin && !canUseCommand(builtin, commandPermissions(room))) {
      chatApi.receiveNotice(accessDeniedText(builtin));
      return true;
    }
    switch (tokens[0]) {
      case "help":
        helpLines(allChatCommands(), helpTopic(tokens.slice(1))).forEach(chatApi.receiveNotice);
        break;
      case "avatar":
        if (tokens[1]) {
          room.setAvatar(tokens[1]);
          setPlayerField('avatar', tokens[1]);
          chatApi.receiveNotice(t("Avatar set"));
        }
        else
          usage("avatar");
        break;
      case "clear_avatar":
        room.setAvatar(null);
        setPlayerField('avatar', null);
        chatApi.receiveNotice(t("Avatar cleared"));
        break;
      case "checksum":
        var cs = room.stadium.calculateChecksum();
        if (!cs)
          chatApi.receiveNotice(t('Current stadium is original: "{name}"', { name: room.stadium.name }))
        else
          chatApi.receiveNotice(t('Stadium: "{name}" (checksum: {checksum})', { name: room.stadium.name, checksum: cs }))
        break;
      case "clear_bans":
        room.clearBans(null);
        chatApi.receiveNotice(t("All bans have been cleared"));
        break;
      case "set_password":
        if (tokens.length == 2) {
          room.setProperties({ password: tokens[1] });
          chatApi.receiveNotice(t("Password set"));
        }
        else
          usage("set_password");
        break;
      case "clear_password":
        room.setProperties({ password: null });
        chatApi.receiveNotice(t("Password cleared"));
        break;
      case "colors": {
        // /colors red|blue <angle> <text color> <color 1> [color 2] [color 3], or /colors red|blue clear
        const parsed = parseColorsCommand(msg);
        if (!parsed.ok || !parsed.team) {
          usage("colors");
          break;
        }
        try {
          // Without colors, the team goes back to its default ones.
          if (parsed.clear) room.setTeamColors(parsed.team, 0);
          else room.setTeamColors(parsed.team, ...kitToTeamColorsArgs(parsed.kit));
        } catch (err) {
          chatApi.receiveNotice(String(err?.message ?? err));
        }
        break;
      }
      case "kits":
        handleKits();
        break;
      case "extrapolation":
        if (tokens.length == 2) {
          const value = parseHexInt(tokens[1]);
          if (value != null) { // && -200 <= msg && 200 >= msg
            room.renderer.extrapolation = value;
            chatApi.receiveNotice(t("Extrapolation set to {value} msec", { value }));
            setPlayerField("extrapolation", value);
          }
          else
            chatApi.receiveNotice(t("Extrapolation must be a value between -200 and 200 milliseconds"));
        }
        else
          chatApi.receiveNotice(t("Extrapolation requires a value in milliseconds."));
        break;
      case "handicap":
        if (tokens.length == 2) {
          const value = parseHexInt(tokens[1]);
          if (value != null) { // && 0 <= msg && 300 >= msg
            room.setHandicap(value);
            chatApi.receiveNotice(t("Ping handicap set to {value} msec", { value }));
          }
          else
            chatApi.receiveNotice(t("Ping handicap must be a value between 0 and 300 milliseconds"));
        }
        else
          chatApi.receiveNotice(t("Ping handicap requires a value in milliseconds."));
        break;
      case "kick_ratelimit":
        if (tokens.length < 4)
          usage("kick_ratelimit");
        else {
          const min = parseHexInt(tokens[1]), rate = parseHexInt(tokens[2]), burst = parseHexInt(tokens[3]);
          if (min == null || rate == null || burst == null)
            chatApi.receiveNotice(t("Invalid arguments"));
          else
            room.setKickRateLimit(min, rate, burst);
        }
        break;
      case "recaptcha":
        if (tokens.length == 2 && (tokens[1] == "on" || tokens[1] == "off")) {
          const on = tokens[1] == "on";
          // node-haxball has no setRecaptcha: the room's requireRecaptcha is set.
          room.requireRecaptcha = on;
          chatApi.receiveNotice(on ? t("Room join Recaptcha enabled") : t("Room join Recaptcha disabled"));
        }
        else
          usage("recaptcha");
        break;
      case "token": {
        // /token <token>: gives the room a token (e.g. after "Continue without captcha"), so it gets a link.
        const value = tokens.slice(1).join("").trim();
        if (!value) {
          usage("token");
          chatApi.receiveNotice(t("Get a token at {url}", { url: HEADLESS_TOKEN_URL }));
          break;
        }
        chatApi.receiveNotice(t("Checking the token with Haxball..."));
        applyRoomToken(room, value)
          .then(({ roomId }) => chatApi.receiveNotice(t("Haxball accepted the token. Room link: {link} (it works in about 20 seconds, once the room reconnects)", { link: roomLinkFor(roomId, room.password != null) })))
          .catch(() => chatApi.receiveNotice(t("Haxball did not accept this token. Check that it is valid and recent.")));
        break;
      }
      case "bench": {
        // /bench [seconds] [label] [external]  |  /bench stop
        const bench = benchmarkRef.current;
        if (!bench) {
          chatApi.receiveNotice(t("Benchmark is not ready yet (renderer still loading)."));
        } else if (tokens[1] === "stop") {
          bench.stop();
        } else {
          const seconds = tokens[1] ? Number(tokens[1]) : undefined;
          if (seconds !== undefined && !(seconds > 0)) usage("bench");
          else {
            // Extra words: "external", "bots=<n>", "stadium=<name>"; everything else forms the label.
            // stadium= may be a path to an .hbs file containing spaces, so it is matched on the raw text.
            const stadiumMatch = msg.match(/stadium=(.+?\.hbs|\S+)/i);
            const stadium = stadiumMatch ? stadiumMatch[1] : null;
            const rest = (stadiumMatch ? msg.replace(stadiumMatch[0], "") : msg).split(" ").slice(2).filter(Boolean);
            const option = (name) => rest.find((t) => t.startsWith(name + "="))?.slice(name.length + 1);
            const external = rest.includes("external");
            const bots = Math.max(0, Math.min(60, Number(option("bots")) || 0));
            const label = rest.filter((t) => t !== "external" && !t.includes("=")).join("_");
            bench.start(seconds, label, { external, bots, stadium });
          }
        }
        break;
      }
      case "store": {
        const stadium = room.stadium;
        if (!stadium?.isCustom) {
          chatApi.receiveNotice(t("Can't store default stadium."));
          break;
        }
        // Into the saved stadiums of the stadium manager (Pick), which skips stadiums already saved.
        getStadiumStore().saveStadium(stadium)
          .then(({ record, duplicate }) => chatApi.receiveNotice(duplicate
            ? t("Already saved as \"{name}\".", { name: record.name })
            : t("Stadium stored successfully.")))
          .catch((e) => {
            console.error("Could not store the stadium", e);
            chatApi.receiveNotice(t("Error occurred while storing stadium."));
          });
        break;
      }
      default:
        // Commands added by client plugins (app.addChatCommand).
        if (!runChatCommand(tokens[0], tokens.slice(1), { room }))
          chatApi.receiveNotice(t("Unknown command: {command}", { command: tokens[0] }));
    }
    return true;
  }, [API.Utils, chatApi, roomRef, setPlayerField, handleKits]);

  const onChatSubmit = useCallback((value) => {
    if (value.length > 0 && !analyzeChatCommand(value)) {
      roomRef.current?.sendChat(value);
    }
  }, [analyzeChatCommand, roomRef]);

  const make2Digits = useCallback((a) => {
    let s = String(a || "");
    while (s.length < 2) s = "0" + s;
    return s;
  }, []);

  const handleRec = useCallback(() => {
    if (!roomRef.current) return;
    if (roomRef.current.isRecording()) {
      const data = roomRef.current.stopRecording();
      const date = new Date();
      const fileName = `HBReplay-${date.getFullYear()}-${make2Digits(date.getMonth() + 1)}-${make2Digits(date.getDate())}-${make2Digits(date.getHours())}h${make2Digits(date.getMinutes())}m.hbr2`;
      downloadFile(fileName, "octet/stream", data);
      setIsRecording(false);
    } else {
      roomRef.current.startRecording();
      setIsRecording(true);
    }
  }, [make2Digits, roomRef]);

  const handleLeave = useCallback(() => setPopup({
    component: LeaveRoomPopup, 
    props: {
      room: roomRef.current,
      showPopup: setPopup
    }
  }), [roomRef]);
  const handleLink = useCallback(() => setPopup({
    component: RoomLinkPopup,
    props: {
      link:roomRef.current?.link,
      room: roomRef.current,
      showPopup: setPopup
    }
  }), [roomRef]);
  const handleStadiumPick = useCallback(() => setPopup({
    component: StadiumPickPopup,
    props: {
      room:roomRef.current,
      showPopup:setPopup
    }
  }), [roomRef]);
  const handleSettings = useCallback(()=>setPopup({
    component: SettingsPopup,
    props: {
      roomRef: roomRef?.current
    }

  }), [roomRef]);

  const handleMenu = useCallback(() => setShowRoomView(prev => !prev), []);

  // Client plugins: they know which room the player is in, and can draw over the field.
  useEffect(() => {
    const room = roomRef.current;
    setCurrentRoom(room, canvasRef.current);
    emitClientEvent("roomJoined", { room, isHost: !!room?.isHost });
    return () => {
      setCurrentRoom(null);
      emitClientEvent("roomLeft", { room });
    };
  }, [roomRef]);

  const overlayRef = useRef(null);
  const overlayDirtyRef = useRef(false);
  // Runs after every rendered frame; the overlay canvas is only touched while a plugin draws on it.
  const drawPluginOverlays = (state) => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    if (!hasOverlays()) {
      if (overlayDirtyRef.current) {
        overlay.getContext("2d").clearRect(0, 0, overlay.width, overlay.height);
        overlayDirtyRef.current = false;
      }
      return;
    }
    const width = overlay.clientWidth, height = overlay.clientHeight, dpr = window.devicePixelRatio || 1;
    if (overlay.width !== Math.round(width * dpr) || overlay.height !== Math.round(height * dpr)) {
      overlay.width = Math.round(width * dpr);
      overlay.height = Math.round(height * dpr);
    }
    const ctx = overlay.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    overlayDirtyRef.current = true;
    const renderer = roomRef.current?.renderer;
    const toScreen = (x, y) => renderer?.mapToCanvas?.(x, y) ?? null;
    const origin = toScreen(0, 0), unit = toScreen(1, 0);
    drawOverlays({
      ctx,
      width,
      height,
      room: roomRef.current,
      state,
      toScreen,
      scale: origin && unit ? Math.hypot(unit.x - origin.x, unit.y - origin.y) : 1,
      paused: (state?.gameState?.pauseGameTickCounter ?? 0) > 0,
    });
  };
  
  useEffect(() => {
    const room = roomRef?.current;
    const canvas = canvasRef.current;
    if (!room || !canvas) {
      return
    };
    let cancelled = false;
    canvas.focus();
    setGameStarted(!!room.gameState);
    setPlayers([...room.players]);
    setRoomName(room.name);
    setStadiumName(room.stadium?.name || "");
    setTimeLimit(room.timeLimit);
    setScoreLimit(room.scoreLimit);
    setTeamsLocked(room.state?.teamsLocked ?? true);
    setIsAdmin(room.currentPlayer.isAdmin);
    if (!room.gameState) setShowRoomView(true);
    const s = createSoundEngine();
    soundInstanceRef.current = s;
    soundRef.current = s;
    s.applySettings(player.sound);
    s.startCrowd(() => room.gameState);
    let defaultRendererObj;
    let uninstallExtrapolationCache = null;
    const initRenderer = async () => {
      try {
        defaultRendererObj = await createGameRenderer(API, canvas, player.renderer, {
          isCancelled: () => cancelled,
          hud: player.hud,
          onRequestAnimationFrame: (state) => {
            benchmarkRef.current?.onFrame(state);
            frameRendered(performance.now(), room._lastInputTime);
            defaultRendererObj?.setHudHidden(isHudHidden());
            drawPluginOverlays(state);
          },
          onPingChange: pingChanged,
        });
        if (!defaultRendererObj) return;
        setRendererObj(defaultRendererObj);
        room.setRenderer(defaultRendererObj);
        // Caches the full physics steps of extrapolation between render frames (see extrapolationCache.js).
        if (player.renderer.extrapolationCache !== false)
          uninstallExtrapolationCache = installExtrapolationCache(room);
        room.renderer.extrapolation = player.extrapolation;
        if (player.extrapolation != null) room.renderer.extrapolation = player.extrapolation;
      } catch (err) {
        console.error("Renderer init error:", err);
      }
    };
    initRenderer();

    return () => {
      cancelled = true;
      API.Callback.remove('Wheel')
      log.info("room", "Leaving the room");
      room.leave();
      uninstallExtrapolationCache?.();
      room.setRenderer(null);
      defaultRendererObj = null;
      room.renderer = null;
      s.dispose();
      if (roomRef) {
          roomRef.current = null;
      }
      setPopup(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sound settings apply right away, also when changed in the Settings opened in this room.
  useEffect(() => {
    soundRef.current?.applySettings(player.sound);
  }, [player.sound]);

  useEffect(() => {
    const room = roomRef?.current;
    if (!room) return;
    // Whether each sound is heard (and how loud) is up to the engine, from the Sound settings.
    const play = (name) => soundRef.current?.play(name);

    const updatePlayers = () => setPlayers([...room.players]);
    return session.subscribeEvents({
      onAfterStadiumChange: (stadium) => setStadiumName(stadium.name),
      onAfterTeamGoal: () => {
        play("goal");
      },
      onAfterPlayerAdminChange: (id, admin) => {
        updatePlayers();
        if (id == room.currentPlayerId) setIsAdmin(admin);
      },
      onAfterPlayerTeamChange: updatePlayers,
      onAfterAutoTeams: updatePlayers,
      onAfterPlayerChat: (id, message) => {
        // Players muted from the player menu make no sound either.
        if (session.mutes.isMuted(room.getPlayer(id) ?? { id })) return;
        play(chatMessageSound(message, room.currentPlayer?.name, id === room.currentPlayerId));
      },
      onAfterPlayerJoin: () => {
        updatePlayers();
        play("join");
      },
      onAfterPlayerLeave: (playerObj) => {
        updatePlayers();
        if (playerObj) playerLeftRoom(playerObj.id);
        play("leave");
      },
      onAfterTeamsLockChange: setTeamsLocked,
      onAfterGameStop: () => {
        setShowRoomView(true);
        setGameStarted(false);
      },
      onAfterGameStart: () => {
        setShowRoomView(false);
        setGameStarted(true);
      },
      onAfterAnnouncement: (_msg, _color, _style, sound) => {
        const name = announcementSound(sound);
        if (name) play(name);
      },
      onAfterPlayerBallKick: () => {
        play("kick");
      },
      onAfterScoreLimitChange: setScoreLimit,
      onAfterTimeLimitChange: setTimeLimit,
    });
  }, [session, roomRef]);

  useEffect(() => session.subscribe(handleActivity), [session, handleActivity]);

  // Discord presence: what it tells about this room, kept up to date (see features/discord).
  useEffect(() => {
    const room = roomRef.current;
    if (!room) return undefined;
    const joinedAt = Date.now();
    const publish = () => setRoomPresence(describeRoom(room, roomInfoRef.current, joinedAt));
    publish();
    const unsubscribe = session.subscribeEvents({
      onAfterPlayerJoin: publish,
      onAfterPlayerLeave: publish,
      onAfterPlayerTeamChange: publish,
      onAfterAutoTeams: publish,
      onAfterTeamGoal: publish,
      onAfterGameStart: publish,
      onAfterGameStop: publish,
    });
    // What no event tells (the link the host gets a moment after creating the room...).
    const timer = setInterval(publish, 5000);
    return () => {
      unsubscribe();
      clearInterval(timer);
      setRoomPresence(null);
    };
  }, [roomRef, session]);

  // Player menu > Mention: writes "@name " in the chat input where the cursor is, without sending it.
  const mentionPlayer = useCallback((name) => {
    const input = chatInput.current;
    if (!input) return;
    const { value, cursor } = insertMention(input.value, input.selectionStart, input.selectionEnd, name, input.maxLength > 0 ? input.maxLength : Infinity);
    input.value = value;
    input.focus();
    input.setSelectionRange(cursor, cursor);
  }, []);

  // The chat stays visible while typing in it (also when opened with the touch "Chat" button),
  // and starts the auto-hide countdown again once the input loses focus.
  useEffect(() => {
    const input = chatInput.current;
    if (!input) return undefined;
    const onFocus = () => {
      clearTimeout(timerRef.current);
      showUI();
    };
    const onBlur = () => handleActivity();
    input.addEventListener("focus", onFocus);
    input.addEventListener("blur", onBlur);
    return () => {
      input.removeEventListener("focus", onFocus);
      input.removeEventListener("blur", onBlur);
    };
  }, [showUI, handleActivity]);

  // Plugins show messages in the chat with: window.dispatchEvent(new CustomEvent("hbclient:notice", { detail: { text } }))
  useEffect(() => {
    const onNotice = (e) => {
      const text = e.detail?.text;
      if (typeof text === "string" && text) session.notice(text.slice(0, 300));
    };
    window.addEventListener("hbclient:notice", onNotice);
    return () => window.removeEventListener("hbclient:notice", onNotice);
  }, [session]);

  useEffect(() => {
    const room = roomRef.current;
    const canvas = canvasRef.current;
    const chatInputEl = chatInput.current;
    const keysHandler = setGameInputs(room, () => setShowRoomView(prev => !prev), chatApi, player.keys, canvas, chatInputEl, setPlayerField, getPlayerField, rendererObj);
    keysHandlerRef.current = keysHandler;
    const benchmark = createBenchmark({
      room,
      canvas,
      getKeys: () => playerRef.current.keys,
      getPlayerField,
      notice: (msg) => chatApi.receiveNotice(msg),
    });
    benchmarkRef.current = benchmark;
    return () => {
      benchmark.dispose();
      benchmarkRef.current = null;
      keysHandler.kill();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendererObj]);

  useEffect(() => {
    keysHandlerRef.current?.setKeys(player.keys);
  }, [player.keys]);

  // The FPS limit follows the settings and the monitor the window is on, also during a game.
  const { hz: monitorHz } = useMonitorRefreshRate();
  const { fpsLimit, targetFPS } = player.renderer;
  useEffect(() => {
    if (rendererObj) rendererObj.targetFPS = effectiveFpsLimit({ fpsLimit, targetFPS }, monitorHz);
  }, [rendererObj, fpsLimit, targetFPS, monitorHz]);

  // The renderer's stats box (ping, FPS, input lag, packet loss) and the room it leaves for the
  // chat: placed and shown as the player's HUD layout says, or as the HUD editor's while it is open (live preview). GameStateGUI does the
  // same with the top bar.
  const { showFPS, showInputLag, showNetGraph, showPacketLoss } = player.renderer;
  useEffect(() => {
    if (!rendererObj?.setHudLayout) return;
    const saved = resolveHudLayout(player.hud, { showFPS, showInputLag, showNetGraph, showPacketLoss });
    const apply = () => rendererObj.setHudLayout(getHudPreview() ?? saved);
    apply();
    return subscribeHudPreview(apply);
  }, [rendererObj, player.hud, showFPS, showInputLag, showNetGraph, showPacketLoss]);

  const changeScoreLimit = useCallback((value) => {
    setScoreLimit(value);
    roomRef.current?.setScoreLimit(value);
  }, [roomRef]);
  const changeTimeLimit = useCallback((value) => {
    setTimeLimit(value);
    roomRef.current?.setTimeLimit(value);
  }, [roomRef]);

  const rafRef = useRef(null);

  useEffect(() => {
    const onMouseMove = () => {
      if (rafRef.current) return;

      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        handleActivity();
      });
    };

    window.addEventListener("mousemove", onMouseMove);

    return () => {
      window.removeEventListener("mousemove", onMouseMove);

      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [handleActivity]);
  
  const chatHud = hudChatPlacement(useHudLayout(player), showRoomView, player.chat.height);
  const chatClass = `${chatHidden || chatHud.hidden ? " chat-hidden" : ""}${chatHud.free ? " hud-free-chat" : ""}`;
  const uiClass = gameStarted && !player.chat.neverHide && !uiVisible && !showRoomView ? "auto-hide-ui hidden" : "";
  const viewClass = gameStarted && !player.cursor.neverHide && !uiVisible && !showRoomView ? "game-view hide-cursor" : "game-view";

  return (
    <div tabIndex={-1} className={viewClass} style={{ "--chat-opacity": `${player.chat.opacity}`}}>
      <div className="gameplay-section">
        <div className="game-state-view" style={{visibility: !gameStarted ? 'hidden' : 'visible'}}>
          <div className="bar-container" style={{pointerEvents:'none'}}>
            <GameStateGUI roomRef={roomRef} />
          </div>
          <GameCanvas canvasRef={canvasRef} />
          <canvas ref={overlayRef} className="plugin-overlay" />
        </div>
      </div>

      {touchControls && gameStarted && !showRoomView ? (
        <TouchControls
          onChange={onTouchKeys}
          onViewPress={onTouchView}
          viewLevel={nearestZoomLevel(player.renderer.zoomCoeff)}
          mode={player.touch?.movement}
          opacity={player.touch?.opacity}
          layout={player.touch?.layout}
        />
      ) : null}

      <div className={`top-section`} style={{zIndex: showRoomView ? 2 : 0}}>
        {showRoomView ? (
          <RoomHeader
            roomRef={roomRef}
            roomName={roomName}
            stadiumName={stadiumName}
            isAdmin={isAdmin}
            teamsLocked={teamsLocked}
            gameStarted={gameStarted}
            timeLimit={timeLimit}
            scoreLimit={scoreLimit}
            setTimeLimit={changeTimeLimit}
            setScoreLimit={changeScoreLimit}
            handleRec={handleRec}
            isRecording={isRecording}
            handleLink={handleLink}
            handleLeave={handleLeave}
            handleStadiumPick={handleStadiumPick}
            handleKits={handleKits}
            players={players}
            setPopup={setPopup}
            maxPlayers={roomPlayerLimit(roomRef.current, roomInfo)}
            session={session}
            onMention={mentionPlayer}
          />
        ) : null}
      </div>

      <div tabIndex={-1} className={`bottom-section ${uiClass}${chatClass}`} style={{zIndex:2, width: chatHud.free ? undefined : '50vw'}}>

        <ChatBox
          session={session}
          onChatSubmit={onChatSubmit}
          chatInputRef={chatInput}
          height={player.chat.height}
          chat={player.chat}
          setPlayerField={setPlayerField}
          roomRef={roomRef}
          getCommands={allChatCommands}
          hud={chatHud}
        />

        <div className="bottom-spacer" />
      </div>

      <div className={`buttons`} style={{zIndex:2}}>
        {touchControls && (
          // Touch screens have no Enter key to open the chat, and it may be hidden during play.
          <button data-hook="chat" onClick={onTouchChat} aria-label={t("Chat")}><ChatIcon /></button>
        )}
        <SoundButton sound={player.sound} soundInstance={soundInstanceRef.current} setPlayerField={setPlayerField}></SoundButton>
        <button data-hook="menu" disabled={!gameStarted} onClick={handleMenu}><i className="icon-menu" />{t("Menu")}<span className="tooltip">{t("Toggle room view")} [Escape]</span></button>
        {clips.canSave && (
          // Blurred so a later Space (kick) does not press it again.
          <button data-hook="clip" onClick={(e) => { e.currentTarget.blur(); clips.saveClip(); }}>
            <i className="icon-star" />{t("Clip")}
            <span className="tooltip">
              {t("Save the last {seconds} seconds as a clip", { seconds: clips.seconds })}
              {clips.hotkey.length > 0 && ` [${clips.hotkey.map(keyLabel).join(", ")}]`}
            </span>
          </button>
        )}
        <PluginButtons place="game" />
        <button data-hook="settings" onClick={handleSettings}><i className="icon-cog" /></button>
      </div>
      <Popup PopupComponent={popup?.component} closePopup={()=>setPopup(null)} popupComponentProps={popup?.props} ></Popup>
    </div>
  );
}
