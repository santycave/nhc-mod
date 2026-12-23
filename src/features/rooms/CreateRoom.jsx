import { useCallback, useEffect, useRef, useState } from "react";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import Game from "../game/Game.jsx";
import useRoomCreate from "../../hooks/useRoomCreate.jsx";
import Recaptcha from "./Recaptcha.jsx";
import Popup from "../../components/Popup.jsx";
import ConfirmDialog from "../../components/ConfirmDialog.jsx";
import Toggle from "../../components/Toggle.jsx";
import countries from "../../components/settingsTabs/MiscComponents/countries.json";
import MapPicker from "./create/MapPicker.jsx";
import ScriptPanel from "./create/ScriptPanel.jsx";
import {
  CREATE_ROOM_DEFAULTS, MAX_PLAYERS, MAX_SCRIPT_BYTES, ROOM_NAME_MAX_LENGTH, defaultRoomName,
  normalizeCreateRoomSettings, scriptSize,
} from "./create/createRoomSettings.js";
import { LATITUDE_LIMIT, LONGITUDE_LIMIT, formatCoordinate, parseCoordinate, roomGeo } from "./create/roomLocation.js";
import { SCRIPT_TEMPLATE, createHeadlessScript } from "./create/headlessScript.js";
import { createScriptTrust } from "./create/scriptTrust.js";
import { isAndroid, solveCaptcha } from "../../platform/index.js";
import { t, useT } from "../../i18n/index.js";
import "../../assets/css/flags.css";
import "../../assets/css/createRoom.css";

const SCRIPT_SAVE_DELAY_MS = 800;
const PLAYER_COUNTS = Array.from({ length: MAX_PLAYERS.max - MAX_PLAYERS.min + 1 }, (_, i) => i + MAX_PLAYERS.min);

// Chat notice in the room view (Game listens for it): how a room script's errors reach the host.
const notifyRoom = (text) => window.dispatchEvent(new CustomEvent("hbclient:notice", { detail: { text } }));

const scriptTrust = createScriptTrust();

// The fontello icon font has no globe: a small one for the map button, sized like a font icon.
function GlobeIcon() {
  return (
    <svg className="svg-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18" />
    </svg>
  );
}

function coordinateMessage(error, limit) {
  switch (error) {
    case "empty": return t("Write a number");
    case "invalid": return t("Not a number");
    case "range": return t("Between -{limit} and {limit}", { limit });
    default: return null;
  }
}

export default function CreateRoom() {
  useT();
  const { player, setPlayerField } = usePlayerData();
  const playerRef = useRef(player);
  playerRef.current = player;
  // The dialog opens as the player left it last time (except the password and the token).
  const [saved] = useState(() => normalizeCreateRoomSettings(player.createRoom));
  const [mode, setMode] = useState(saved.mode);
  const [name, setName] = useState(saved.name || defaultRoomName(player.name));
  const [password, setPassword] = useState("");
  const [maxPl, setMaxPl] = useState(saved.maxPlayers);
  const [showInRoomList, setShowInRoomList] = useState(saved.showInRoomList);
  const [geoMode, setGeoMode] = useState(saved.geoMode);
  const [latText, setLatText] = useState(() => formatCoordinate(saved.geo.lat ?? player.geo?.lat));
  const [lonText, setLonText] = useState(() => formatCoordinate(saved.geo.lon ?? player.geo?.lon));
  const [flag, setFlag] = useState(saved.geo.flag || player.geo?.flag || "");
  const [token, setToken] = useState("");
  const [script, setScript] = useState(saved.script);
  const [scriptError, setScriptError] = useState(null); // { message, line }
  const [checked, setChecked] = useState(false); // tried to create: show what is missing too
  const [roomInfo, setRoomInfo] = useState(null);

  const { roomRef, loading, error, createRoom } = useRoomCreate();
  const [roomCreated, setRoomCreated] = useState(false);
  const [popup, setPopup] = useState(null);
  // Asking whether to run a script the player has not run before: { onRun }.
  const [confirmScript, setConfirmScript] = useState(null);
  // A started script whose room waits for the captcha: stopped if the captcha is given up.
  const pendingScriptRef = useRef(null);

  const scriptMode = mode === "script";
  const lat = parseCoordinate(latText, LATITUDE_LIMIT);
  const lon = parseCoordinate(lonText, LONGITUDE_LIMIT);
  const showCoordinateError = (text, parsed) => (checked || text.trim() !== "") ? parsed.error : null;
  const latError = coordinateMessage(showCoordinateError(latText, lat), LATITUDE_LIMIT);
  const lonError = coordinateMessage(showCoordinateError(lonText, lon), LONGITUDE_LIMIT);
  const scriptTooLarge = scriptSize(script) > MAX_SCRIPT_BYTES;

  const saveSettings = useCallback((changes) => {
    setPlayerField("createRoom", { ...normalizeCreateRoomSettings(playerRef.current.createRoom), ...changes });
  }, [setPlayerField]);

  // The script is saved a moment after typing stops, and when the dialog closes.
  const scriptRef = useRef(script);
  scriptRef.current = script;
  const savedScriptRef = useRef(saved.script);
  const saveScript = useCallback(() => {
    const code = scriptRef.current;
    if (code === savedScriptRef.current || scriptSize(code) > MAX_SCRIPT_BYTES) return;
    savedScriptRef.current = code;
    saveSettings({ script: code });
  }, [saveSettings]);
  useEffect(() => {
    const timer = setTimeout(saveScript, SCRIPT_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [script, saveScript]);
  useEffect(() => () => saveScript(), [saveScript]);
  useEffect(() => () => pendingScriptRef.current?.dispose(), []);

  const changeMode = (next) => {
    setMode(next);
    setScriptError(null);
    saveSettings({ mode: next });
  };

  const dropPendingScript = () => {
    pendingScriptRef.current?.dispose();
    pendingScriptRef.current = null;
  };
  const closePopup = () => {
    setPopup(null);
    dropPendingScript();
  };

  // Haxball's reCAPTCHA in a popup; gives a room token. skip: "create without link".
  const askCaptcha = (then, skip) => setPopup({
    component: Recaptcha,
    props: {
      roomData: null,
      onSuccess: (solved) => {
        setPopup(null);
        if (!then || !scriptMode) setToken(solved);
        then?.(solved);
      },
      onSkip: skip ? () => {
        setPopup(null);
        skip();
      } : undefined,
    },
  });

  // What Room.create gets, from the form or from the script's HBInit; null when something must be
  // fixed first (shown in the dialog).
  const prepare = () => {
    if (scriptMode) {
      if (scriptTooLarge) return null;
      let started;
      try {
        started = createHeadlessScript(script, window.API, { onNotice: notifyRoom });
      } catch (e) {
        setScriptError({ message: String(e?.message ?? e), line: e?.line ?? null });
        return null;
      }
      setScriptError(null);
      const config = started.config;
      const playerName = config.playerName ?? player.name;
      return {
        script: started,
        name: config.roomName ?? defaultRoomName(playerName),
        password: config.password ?? "",
        maxPlayers: config.maxPlayers ?? CREATE_ROOM_DEFAULTS.maxPlayers,
        showInRoomList: config.public ?? true,
        geo: config.geo,
        token: config.token ?? "",
        playerName,
      };
    }
    setChecked(true);
    if (geoMode === "custom" && (lat.error || lon.error)) return null;
    return {
      script: null,
      name: name.trim() || defaultRoomName(player.name),
      password,
      maxPlayers: maxPl,
      showInRoomList,
      geo: geoMode === "custom" ? { lat: lat.value, lon: lon.value, flag } : null,
      token: token.trim(),
      playerName: player.name,
    };
  };

  const create = async (prepared, tokenToUse, { skipCaptcha = false } = {}) => {
    // Without a token, Haxball's captcha gives one: a popup on desktop, a native window on Android.
    // Skipping it creates a room without a link (the host can add a token later with /token).
    if (!tokenToUse && !skipCaptcha) {
      pendingScriptRef.current = prepared.script;
      if (isAndroid) {
        let solved = null;
        try {
          solved = await solveCaptcha(null);
        } catch (err) {
          if (String(err?.message ?? err) !== "cancelled") console.error("Captcha failed", err);
        }
        if (solved) {
          if (!prepared.script) setToken(solved);
          create(prepared, solved);
        } else if (window.confirm(t("Create the room without a link? Nobody can join until you set a token with /token."))) {
          create(prepared, "", { skipCaptcha: true });
        } else {
          dropPendingScript();
        }
      } else {
        askCaptcha((solved) => create(prepared, solved), () => create(prepared, "", { skipCaptcha: true }));
      }
      return;
    }
    pendingScriptRef.current = null;
    let playerGeo = player.geo;
    if (!playerGeo) {
      try {
        playerGeo = await window.API.Utils.getGeo();
        setPlayerField('geo', playerGeo);
      } catch (err) {
        console.error("Could not get the location", err);
      }
    }
    const geo = roomGeo(prepared.geo ? "custom" : "auto", prepared.geo, playerGeo);
    const { script: started } = prepared;
    setRoomInfo({
      id: null,
      name: prepared.name,
      maxPlayers: prepared.maxPlayers,
      password: !!prepared.password,
      flag: geo?.flag ?? null,
    });
    await createRoom({
      name: prepared.name,
      password: prepared.password,
      maxPlayerCount: prepared.maxPlayers,
      showInRoomList: prepared.showInRoomList,
      geo,
      storage: { player_name: prepared.playerName, avatar: player.avatar, player_auth_key: player.authKey, geo: geo ?? player.geo },
      token: tokenToUse || "",
      extraPlugins: started ? [started.plugin] : [],
      onOpen: (room) => started?.open(room),
      onError: () => started?.dispose(),
      onClose: () => started?.dispose(),
    });
    setRoomCreated(true);
  };

  const handleCreate = async () => {
    if (loading || popup || confirmScript) return;
    // A script runs with full access to the computer: one not run before is confirmed first (see
    // scriptTrust.js). The example script is the client's own.
    if (scriptMode && !scriptTooLarge && script.trim() && script !== SCRIPT_TEMPLATE && !(await scriptTrust.isTrusted(script))) {
      setConfirmScript({
        onRun: async () => {
          setConfirmScript(null);
          await scriptTrust.trust(script);
          handleCreate();
        },
      });
      return;
    }
    const prepared = prepare();
    if (!prepared) return;
    if (!scriptMode) {
      const typedName = name.trim();
      saveSettings({
        name: typedName === defaultRoomName(player.name) ? "" : typedName,
        maxPlayers: maxPl,
        showInRoomList,
        geoMode,
        geo: geoMode === "custom" ? { lat: lat.value, lon: lon.value, flag } : normalizeCreateRoomSettings(player.createRoom).geo,
      });
    }
    saveScript();
    create(prepared, prepared.token);
  };

  // Enter anywhere in the form creates the room (a focused button does its own thing).
  const onFormKeyDown = (e) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    if (["BUTTON", "A", "TEXTAREA"].includes(e.target.tagName)) return;
    e.preventDefault();
    handleCreate();
  };

  const openExternal = (url) => (e) => {
    e.preventDefault();
    if (isAndroid) {
      // Solves the captcha in a native window and fills in the host token.
      solveCaptcha(null).then(setToken).catch((err) => {
        if (String(err?.message ?? err) !== "cancelled") console.error("Captcha failed", err);
      });
    } else if (window.nw) {
      askCaptcha();
    } else {
      window.open(url, '_blank');
    }
  };

  const openMap = () => setPopup({
    component: MapPicker,
    props: {
      lat: lat.value,
      lon: lon.value,
      onPick: (spot) => {
        setLatText(formatCoordinate(spot.lat));
        setLonText(formatCoordinate(spot.lon));
        if (spot.flag) setFlag(spot.flag);
      },
    },
  });

  const chooseCustomGeo = () => {
    setGeoMode("custom");
    // First time: start from where the player is.
    if (!latText && !lonText && player.geo) {
      setLatText(formatCoordinate(player.geo.lat));
      setLonText(formatCoordinate(player.geo.lon));
      if (!flag) setFlag(player.geo.flag ?? "");
    }
  };

  if (loading) return <div>{t("Connecting...")}</div>;
  if (error) {
    return (
      <div className="create-room-view">
        <div className="dialog basic-dialog create-room-failed">
          <h1>{t("Could not create the room")}</h1>
          <p>{String(error?.message ?? error)}</p>
          <button onClick={() => window.history.back()}>{t("Back")}</button>
        </div>
      </div>
    );
  }
  if (roomCreated) return <Game roomRef={roomRef} roomInfo={roomInfo} />;

  const flagName = countries.find((c) => c.abbr === flag)?.name;
  return (
    <div className="create-room-view">
      <Popup PopupComponent={popup?.component} popupComponentProps={{ ...popup?.props }} closePopup={closePopup} />
      {confirmScript && (
        <ConfirmDialog
          title={t("Run this script?")}
          message={t("Room scripts run inside the client with full access to your computer: your files, your programs and the auth keys of your profiles. They are not in a sandbox like haxball.com's. This script is new or changed since you last ran it: only run it if you wrote it or trust whoever gave it to you.")}
          buttons={[
            { label: t("Cancel"), onClick: () => setConfirmScript(null) },
            { label: t("Run it"), onClick: confirmScript.onRun, className: "confirm-danger" },
          ]}
          onDismiss={() => setConfirmScript(null)}
        />
      )}
      <div className={`dialog create-room-dialog${scriptMode ? " with-script" : ""}`}>
        <h1>{t("Create room")}</h1>
        <div className="create-room-body">
          <div className="create-room-form" onKeyDown={onFormKeyDown}>
            <div className="create-room-choice" role="tablist">
              <button type="button" className={scriptMode ? "" : "active"} onClick={() => changeMode("form")}>{t("Form")}</button>
              <button type="button" className={scriptMode ? "active" : ""} onClick={() => changeMode("script")}>{t("Script")}</button>
            </div>
            {scriptMode && (
              <p className="create-room-note">
                <i className="icon-attention" />
                {t("Script mode: the room is created with the script's HBInit settings, the ones below are ignored.")}
              </p>
            )}

            <fieldset className="create-room-fields" disabled={scriptMode}>
              <div className="create-room-section">
                <h2>{t("Room")}</h2>
                <div className="label-input">
                  <label htmlFor="create-room-name">{t("Room name:")}</label>
                  <input
                    id="create-room-name"
                    value={name}
                    maxLength={ROOM_NAME_MAX_LENGTH}
                    placeholder={defaultRoomName(player.name)}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
              </div>

              <div className="create-room-section">
                <h2>{t("Access")}</h2>
                <div className="label-input">
                  <label htmlFor="create-room-password">{t("Password:")}</label>
                  <input
                    id="create-room-password"
                    value={password}
                    placeholder={t("None")}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <Toggle
                  title={t("Show in room list")}
                  value={showInRoomList}
                  defaultValue={true}
                  onChange={setShowInRoomList}
                />
              </div>

              <div className="create-room-section">
                <h2>{t("Players")}</h2>
                <div className="label-input">
                  <label htmlFor="create-room-max">{t("Max players:")}</label>
                  <select id="create-room-max" value={maxPl} onChange={(e) => setMaxPl(Number(e.target.value))}>
                    {PLAYER_COUNTS.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>

              <div className="create-room-section">
                <h2>{t("Location")}</h2>
                <div className="create-room-choice">
                  <button type="button" className={geoMode === "auto" ? "active" : ""} onClick={() => setGeoMode("auto")}>{t("Automatic")}</button>
                  <button type="button" className={geoMode === "custom" ? "active" : ""} onClick={chooseCustomGeo}>{t("Custom")}</button>
                </div>
                {geoMode === "auto" ? (
                  <p className="create-room-hint create-room-auto-geo">
                    {player.geo ? (
                      <>
                        <span className={`flagico f-${player.geo.flag}`} />
                        {t("Where you are: {lat}, {lon}", { lat: formatCoordinate(player.geo.lat), lon: formatCoordinate(player.geo.lon) })}
                      </>
                    ) : t("Where you are, as Haxball locates you.")}
                  </p>
                ) : (
                  <>
                    <div className="create-room-geo">
                      <div className={`label-input${latError ? " invalid" : ""}`}>
                        <label htmlFor="create-room-lat">{t("Latitude")}</label>
                        <input id="create-room-lat" inputMode="decimal" value={latText} placeholder="-34.6" onChange={(e) => setLatText(e.target.value)} />
                      </div>
                      <div className={`label-input${lonError ? " invalid" : ""}`}>
                        <label htmlFor="create-room-lon">{t("Longitude")}</label>
                        <input id="create-room-lon" inputMode="decimal" value={lonText} placeholder="-58.4" onChange={(e) => setLonText(e.target.value)} />
                      </div>
                      <button type="button" className="create-room-map-btn" onClick={openMap}>
                        <GlobeIcon />
                        <span className="tooltip">{t("Pick on the map")}</span>
                      </button>
                    </div>
                    {latError && <p className="create-room-error">{t("Latitude: {error}", { error: latError })}</p>}
                    {lonError && <p className="create-room-error">{t("Longitude: {error}", { error: lonError })}</p>}
                    <div className="label-input create-room-flag">
                      <label htmlFor="create-room-flag">{t("Country")}</label>
                      <span className={`flagico f-${flag}`} title={flagName} />
                      <select id="create-room-flag" value={flag} onChange={(e) => setFlag(e.target.value)}>
                        {!flagName && <option value={flag}>{flag || "-"}</option>}
                        {countries.map((country) => <option key={country.abbr} value={country.abbr}>{country.name}</option>)}
                      </select>
                    </div>
                  </>
                )}
              </div>

              <div className="create-room-section">
                <h2>{t("Token")}</h2>
                <div className="label-input">
                  <label htmlFor="create-room-token">
                    {t("Token:")} <a href="https://www.haxball.com/headlesstoken" onClick={openExternal('https://www.haxball.com/headlesstoken')}>{t("get")}</a>
                  </label>
                  <input id="create-room-token" value={token} placeholder={t("Optional")} onChange={(e) => setToken(e.target.value)} />
                </div>
                <p className="create-room-hint">{t("Without a token, Haxball's captcha opens when you create the room.")}</p>
              </div>
            </fieldset>

            {scriptMode && scriptError && <p className="create-room-error">{t("The room was not created: fix the script first.")}</p>}
            {scriptMode && scriptTooLarge && (
              <p className="create-room-error">{t("The script is too large: it can be up to {max} KB.", { max: Math.round(MAX_SCRIPT_BYTES / 1024) })}</p>
            )}
            <div className="row create-room-actions">
              <button type="button" onClick={() => window.history.back()}>{t("Cancel")}</button>
              <button type="button" className="confirm-primary" onClick={handleCreate} disabled={scriptMode && (scriptTooLarge || !script.trim())}>
                {t("Create")}
              </button>
            </div>
          </div>
          {scriptMode && <ScriptPanel code={script} onChange={setScript} error={scriptError} />}
        </div>
      </div>
    </div>
  );
}
