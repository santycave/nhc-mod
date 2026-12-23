import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Toggle from "../Toggle";
import Popup from "../Popup.jsx";
import SliderOption from "../SliderOption";
import { useDismissable } from "../layerStack.js";
import ClipBrowser from "../../features/clips/ClipBrowser.jsx";
import { getClipStore, getNodeModules } from "../../features/clips/clipFiles.js";
import FolderPickerDialog from "../../features/clips/FolderPickerDialog.jsx";
import { folderError } from "../../features/clips/folderErrors.js";
import { createFolderBrowser } from "../../features/clips/folderBrowser.js";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import {
  CLIP_DEFAULTS, CLIP_SECONDS, GOAL_DELAY, LEGACY_PLUGIN, legacyPluginActive, normalizeClipSettings,
} from "../../features/clips/clipSettings.js";
import { getCachedAddons } from "../../features/plugins/addonStore.js";
import { keyLabel } from "../../features/plugins/keyNames.js";
import { isAndroid } from "../../platform/index.js";
import { t, useT } from "../../i18n/index.js";
import "../../assets/css/clips.css";

function commitOnEnter(e) {
  if (e.key === "Enter") e.currentTarget.blur();
  e.stopPropagation(); // keep game keys from firing while typing
}

export default function ClipsContent({ player, setPlayerField, roomRef }) {
  useT();
  const { profiles, profileActions } = usePlayerData();
  const clips = useMemo(() => normalizeClipSettings(player.clips), [player.clips]);
  const store = getClipStore();
  const [capturing, setCapturing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [folderMessage, setFolderMessage] = useState(null); // { text, error }
  const change = (field, value) => setPlayerField("clips", { ...clips, [field]: value });

  // The clips folder ("" = the default one, Documents/NHCmod Clips).
  const setFolder = (dir) => {
    setFolderMessage(null);
    if (dir !== clips.folder) change("folder", dir);
  };
  // A path typed in the field: used only if clips can be saved there.
  const typeFolder = (text) => {
    const dir = text.trim();
    if (dir === clips.folder) return;
    if (!dir) {
      setFolder("");
      return;
    }
    const browser = createFolderBrowser(getNodeModules());
    const result = browser.check(dir);
    if (result.ok) setFolder(result.path);
    else setFolderMessage({ error: true, text: folderError(result.error) });
  };
  // The same folder for the other profiles too (each profile keeps its own clip settings).
  const useFolderEverywhere = () => {
    try {
      for (const entry of profileActions.entries()) {
        if (entry.current) continue;
        profileActions.setField(entry.id, "clips", { ...normalizeClipSettings(entry.data?.clips), folder: clips.folder });
      }
      setFolderMessage({ text: t("Every profile saves its clips in this folder now.") });
    } catch (e) {
      setFolderMessage({ error: true, text: t("Could not change the other profiles: {error}", { error: e?.message ?? e }) });
    }
  };

  // Escape cancels the key capture only (it is the topmost layer), not the settings popup.
  useDismissable(() => setCapturing(false), capturing);
  useEffect(() => {
    if (!capturing) return undefined;
    const onKey = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation(); // neither the game nor the clip hotkey get this key
      if (e.repeat) return;
      setCapturing(false);
      if (!clips.hotkey.includes(e.code)) setPlayerField("clips", { ...clips, hotkey: [...clips.hotkey, e.code] });
    };
    const cancel = () => setCapturing(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", cancel, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", cancel, true);
    };
  }, [capturing, clips, setPlayerField]);

  // roomRef is the room itself here. Outside a room: enabled in the saved state and still installed.
  const legacyPluginOn = roomRef
    ? legacyPluginActive(roomRef)
    : !!player.addons?.plugins?.[LEGACY_PLUGIN]?.enabled
      && !!getCachedAddons()?.plugins?.some((entry) => entry.name === LEGACY_PLUGIN && !entry.error);

  return (
    <div className="section selected clips-tab">
      {capturing && (
        <div data-hook="presskey" className="show">{t("Press the key that saves clips...")}</div>
      )}
      {legacyPluginOn && (
        <div className="clips-note warning">
          <i className="icon-attention" />
          {t("Clips are paused while the Clips plugin is on. Clips are now part of the client: turn the plugin off in Settings > Plugins.")}
        </div>
      )}
      <div className="settings-group-title">{t("Recording")}</div>
      <Toggle
        title={t("Automatic clips")}
        help={t("Keeps the last seconds of the game in memory: save them as a replay with the hotkey or the Clip button.")}
        value={clips.enabled}
        defaultValue={CLIP_DEFAULTS.enabled}
        onChange={(value) => change("enabled", value)}
      />
      <Toggle
        title={t("Save a clip after every goal")}
        help={t("Saves the last seconds automatically after each goal, a moment later to include the celebration.")}
        value={clips.autoGoal}
        defaultValue={CLIP_DEFAULTS.autoGoal}
        onChange={(value) => change("autoGoal", value)}
      />
      <SliderOption
        title={t("Clip length (s)")}
        min={CLIP_SECONDS.min}
        max={CLIP_SECONDS.max}
        step={CLIP_SECONDS.step}
        value={clips.seconds}
        defaultValue={CLIP_DEFAULTS.seconds}
        onChange={(value) => change("seconds", value)}
      />
      <SliderOption
        title={t("After the goal (s)")}
        min={GOAL_DELAY.min}
        max={GOAL_DELAY.max}
        step={GOAL_DELAY.step}
        value={clips.goalDelay}
        defaultValue={CLIP_DEFAULTS.goalDelay}
        onChange={(value) => change("goalDelay", value)}
      />
      <div className="inputrow">
        <div>{t("Save clip")}</div>
        {clips.hotkey.map((code) => (
          <div key={code} title={code}>
            {keyLabel(code)}
            <i onClick={() => change("hotkey", clips.hotkey.filter((k) => k !== code))} className="icon-cancel" />
          </div>
        ))}
        <i onClick={() => setCapturing(true)} className="icon-plus" title={t("Add key")} />
      </div>
      {store.hasFolder ? (
        <>
          <div className="settings-group-title">{t("Clips folder")}</div>
          <div className="option-row clips-folder">
            <div className="label-input">
              <label htmlFor="clipsfoldertext">{t("Folder")}</label>
              <input
                id="clipsfoldertext"
                key={clips.folder}
                type="text"
                defaultValue={clips.folder}
                placeholder={store.defaultFolder()}
                title={store.folderOf(clips.folder)}
                onKeyDown={commitOnEnter}
                onBlur={(e) => typeFolder(e.target.value)}
              />
            </div>
            <button type="button" onClick={() => setPicking(true)} data-hook="choose-folder">{t("Choose folder")}</button>
          </div>
          <div className="clips-folder-actions">
            <span className="clips-note">
              {clips.folder ? t("Every clip is saved and listed here.") : t("Every clip is saved and listed here (the default folder).")}
            </span>
            <button type="button" disabled={!clips.folder} onClick={() => setFolder("")} data-hook="default-folder">{t("Reset to default")}</button>
            {profiles.list.length > 1 && (
              <button type="button" onClick={useFolderEverywhere} data-hook="all-profiles">{t("Use in every profile")}</button>
            )}
          </div>
          {folderMessage && <div className={`clips-note${folderMessage.error ? " clips-error" : ""}`}>{folderMessage.text}</div>}
          <ClipBrowser folder={clips.folder} inRoom={!!roomRef} />
          {picking && createPortal(
            <Popup
              PopupComponent={FolderPickerDialog}
              popupComponentProps={{
                title: t("Clips folder"),
                initialPath: store.folderOf(clips.folder),
                onSelect: (dir) => {
                  setPicking(false);
                  setFolder(dir);
                },
              }}
              closePopup={() => setPicking(false)}
            />,
            document.body
          )}
        </>
      ) : (
        <div className="clips-note">
          {isAndroid
            ? t("Clips are saved in Download/NHCmod.")
            : t("Clips are downloaded as .hbr2 replay files.")}
        </div>
      )}
    </div>
  );
}
