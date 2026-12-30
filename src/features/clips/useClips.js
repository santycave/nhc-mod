// Clips in a room view: runs the clip buffer while the settings ask for it, saves clips with the
// hotkey and after goals, and gives the room its recorder back on leave.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "../../i18n/index.js";
import { createClipRecorder } from "./clipRecorder.js";
import { getClipStore } from "./clipFiles.js";
import { isTypingTarget, legacyPluginActive, needsBuffer, normalizeClipSettings } from "./clipSettings.js";

export function useClips(roomRef, session, API, clipsSetting) {
  const settings = useMemo(() => normalizeClipSettings(clipsSetting), [clipsSetting]);
  const settingsRef = useRef(settings);
  const recorderRef = useRef(null);
  const syncRef = useRef(() => {});
  const [active, setActive] = useState(false);

  const save = useCallback((goal) => {
    const recorder = recorderRef.current;
    if (!recorder?.isActive()) return;
    try {
      const bytes = recorder.buildClip();
      if (!bytes) {
        session.notice(t("Nothing to clip yet."));
        return;
      }
      const { name, path } = getClipStore().save(bytes, goal ? "Goal" : "Clip", settingsRef.current.folder);
      const file = name;
      if (path) session.notice(goal ? t("Goal clip saved: {file}", { file }) : t("Clip saved: {file}", { file }));
      else session.notice(goal ? t("Goal clip downloaded: {file}", { file }) : t("Clip downloaded: {file}", { file }));
    } catch (e) {
      console.error("Could not save the clip", e);
      session.notice(t("Could not save the clip: {error}", { error: e?.message ?? String(e) }));
    }
  }, [session]);

  // Declared before the recorder effect so the first sync already sees the current settings.
  useEffect(() => {
    settingsRef.current = settings;
    syncRef.current(true);
  }, [settings]);

  // One recorder for as long as this view shows the room; ticks and goals come from its session.
  useEffect(() => {
    const room = roomRef.current;
    if (!room || !API?.Replay) return undefined;
    const recorder = createClipRecorder(room, API.Replay, { onGoalClip: () => save(true) });
    recorderRef.current = recorder;
    let failed = false;
    let pluginNoticed = false;
    let wasActive = false;

    // Runs on every tick too, so it only reads a few properties unless something changes.
    const sync = (settingsChanged) => {
      const current = settingsRef.current;
      if (settingsChanged) {
        failed = false;
        recorder.configure(current);
      }
      const wanted = needsBuffer(current);
      const blocked = wanted && legacyPluginActive(room);
      if (wanted && !blocked) {
        if (!recorder.isActive() && !failed && !recorder.start()) {
          failed = true;
          session.notice(t("Clips are not available in this room."));
        }
      } else if (recorder.isActive()) {
        // With Rec on, the recorder is given back once that recording is stopped.
        recorder.stop();
      }
      if (blocked && !pluginNoticed) {
        pluginNoticed = true;
        session.notice(t("Clips are paused while the Clips plugin is on. Clips are now part of the client: turn the plugin off in Settings > Plugins."));
      }
      const isActive = recorder.isActive();
      if (isActive !== wasActive) {
        wasActive = isActive;
        setActive(isActive);
      }
    };
    syncRef.current = sync;
    sync(true);
    const unsubscribe = session.subscribeEvents({
      onAfterGameTick: () => {
        sync(false);
        recorder.tick();
      },
      onAfterTeamGoal: () => recorder.onGoal(),
      onAfterGameStop: () => recorder.flushGoal(),
    });
    return () => {
      unsubscribe();
      syncRef.current = () => {};
      recorderRef.current = null;
      recorder.destroy();
    };
  }, [roomRef, session, API, save]);

  const canSave = settings.enabled && active;

  useEffect(() => {
    if (!canSave) return undefined;
    const onKeyDown = (e) => {
      if (e.repeat || !settingsRef.current.hotkey.includes(e.code)) return;
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
      e.preventDefault();
      save(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canSave, save]);

  const saveClip = useCallback(() => save(false), [save]);
  return { canSave, saveClip, seconds: settings.seconds, hotkey: settings.hotkey };
}
