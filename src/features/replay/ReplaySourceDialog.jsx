import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import ClipBrowser from "../clips/ClipBrowser.jsx";
import { getClipStore } from "../clips/clipFiles.js";
import { normalizeClipSettings } from "../clips/clipSettings.js";
import { setPendingReplay } from "./replayStore.js";
import { readReplayFile } from "./replayFiles.js";
import { t, useT } from "../../i18n/index.js";
import "../../assets/css/clips.css";

// The Replays entry point: choose a replay from the computer or from NHC-Mod's clips folder.
export default function ReplaySourceDialog({ onClose }) {
  useT();
  const navigate = useNavigate();
  const { player } = usePlayerData();
  const inputRef = useRef(null);
  const [showClips, setShowClips] = useState(false);
  const [error, setError] = useState(null);
  const store = getClipStore();
  const { folder } = normalizeClipSettings(player.clips);

  const openLocalReplay = async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = ""; // lets the same file be picked again
    if (!file) return;

    setError(null);
    try {
      const data = await readReplayFile(file, window.API?.Replay);
      setPendingReplay(file.name, data);
      onClose?.();
      navigate("/Replay");
    } catch (err) {
      setError(t("\"{file}\" is not a valid .hbr2 replay ({error}).", {
        file: file.name,
        error: err?.message ?? err,
      }));
    }
  };

  return (
    <div className={`dialog replay-source-view${showClips ? " browsing-clips" : ""}`}>
      <h1>{t("Replays")}</h1>
      {!showClips ? (
        <>
          <p className="replay-source-intro">{t("Choose where to open the replay from.")}</p>
          <div className="replay-source-options">
            <button type="button" data-hook="replay-from-pc" onClick={() => inputRef.current?.click()}>
              <i className="icon-play" />
              <span>
                <strong>{t("Choose file")}</strong>
                <small>{t("Open an .hbr2 replay from your PC.")}</small>
              </span>
            </button>
            <button
              type="button"
              data-hook="replay-from-clips"
              disabled={!store.hasFolder}
              onClick={() => { setError(null); setShowClips(true); }}
            >
              <i className="icon-star" />
              <span>
                <strong>{t("Browse saved clips")}</strong>
                <small>{store.hasFolder ? t("Choose a clip saved by NHC-Mod.") : t("The clips folder is only available in the desktop app.")}</small>
              </span>
            </button>
          </div>
          {error && <div className="clips-error replay-source-error">{error}</div>}
          <div className="replay-source-footer">
            <button type="button" data-hook="close" onClick={onClose}>{t("Close")}</button>
          </div>
        </>
      ) : (
        <div className="replay-source-browser">
          <div className="replay-source-browser-head">
            <span>{t("Saved clips")}</span>
            <button type="button" data-hook="back" onClick={() => setShowClips(false)}>{t("Back")}</button>
          </div>
          <ClipBrowser folder={folder}>
            <button type="button" data-hook="close" onClick={onClose}>{t("Close")}</button>
          </ClipBrowser>
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept=".hbr2"
        data-hook="replayfile"
        onChange={openLocalReplay}
        hidden
      />
    </div>
  );
}
