import { useState, useEffect, useRef } from "react";
import Toggle from "../Toggle";
import SliderOption from "../SliderOption";
import NumericInput from "../NumericInput";
import SelectOption from "../SelectOption";
import ResolutionSelect from "./VideoComponents/ResolutionSelect.jsx";
import playerDefaultValues from "../../hooks/PlayerDataDefaultValues";
import { getSupportedResolutions } from "../../utils/screenResolution";
import { normalizeDisplayMode, resolutionChoices } from "../../utils/resolutions.js";
import { useSetting } from "../../hooks/useSetting.js";
import { useMonitorRefreshRate } from "../../hooks/useMonitorRefreshRate.js";
import { t, useT } from "../../i18n/index.js";

const defaults = playerDefaultValues.renderer;

// Extra resolutions the player can list in resolutions.json, next to the app: ["1280x720", ...]
// (older files have { label, value } objects). Desktop only.
function readResolutionsFile() {
  try {
    const fs = window.require("fs");
    const path = window.require("path");
    let isDev = false;
    try { isDev = window.nw.App.argv.includes("development"); } catch { /* not NW.js */ }
    let dir = "";
    try { dir = isDev ? window.process.cwd() : path.dirname(window.process.execPath); } catch { /* unknown */ }
    const file = path.join(dir, "resolutions.json");
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.warn("Could not read resolutions.json", e);
    return [];
  }
}

// The resolutions to offer: the usual ones, the screen's own (when the system tells) and the
// ones in resolutions.json.
function useResolutionLists() {
  const [lists, setLists] = useState({ detected: [], extra: [] });
  useEffect(() => {
    if (typeof window.nw === "undefined") return undefined;
    let alive = true;
    const extra = readResolutionsFile();
    getSupportedResolutions()
      .catch(() => [])
      .then((detected) => {
        if (alive) setLists({ detected: detected ?? [], extra });
      });
    return () => {
      alive = false;
    };
  }, []);
  return lists;
}

// Settings > Video: the window, game resolution and performance.
export default function DisplayContent({ roomRef }) {
  useT();
  const monitor = useMonitorRefreshRate();
  const [displayModeSetting, setDisplayMode] = useSetting("renderer.displayMode");
  const [windowResolution, setWindowResolution] = useSetting("renderer.windowResolution");
  const [rendererResolutionSetting, setRendererResolution] = useSetting("renderer.resolution");
  const [resolutionScale, setResolutionScale] = useSetting("renderer.resolutionScale");
  const [fpsLimit, setFpsLimit] = useSetting("renderer.fpsLimit");
  const [targetFPS, setTargetFPS] = useSetting("renderer.targetFPS");
  const [webGPU, setWebGPU] = useSetting("renderer.webGPU");
  const [immediateRender, setImmediateRender] = useSetting("renderer.immediateRender");
  const [extrapolationCache, setExtrapolationCache] = useSetting("renderer.extrapolationCache");
  const updateRenderer = (field, setter, value) => {
    setter(value);
    if (roomRef?.renderer && field in roomRef.renderer) roomRef.renderer[field] = value;
  };
  const [notice, setNotice] = useState(null);
  const noticeTimerRef = useRef(null);
  const lists = useResolutionLists();

  // useWindowSettings tells how a window change went.
  useEffect(() => {
    const handler = (e) => {
      const { success, message } = e.detail;
      setNotice({ success, message });
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => setNotice(null), 4000);
    };
    window.addEventListener('resolution-result', handler);
    return () => {
      window.removeEventListener('resolution-result', handler);
      clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // The window only exists on desktop: elsewhere the game is always the whole screen.
  const isDesktopWindow = typeof window.nw !== "undefined";
  const displayMode = normalizeDisplayMode(displayModeSetting);
  const selectedWindowResolution = windowResolution;
  const rendererResolution = rendererResolutionSetting;

  return (
    <div className="section selected">
      {notice && (
        <div className={`settings-notice${notice.success ? "" : " error"}`}>
          <span>{notice.message}</span>
          <span className="close" onClick={() => setNotice(null)}>✕</span>
        </div>
      )}

      {isDesktopWindow && (
        <>
          <div className="settings-group-title">{t("Window")}</div>
          <SelectOption
            title={t("Display Mode")}
            value={displayMode}
            options={[
              { label: t("Windowed"), value: "windowed" },
              { label: t("Fullscreen"), value: "fullscreen" },
            ]}
            defaultValue={defaults.displayMode}
            onChange={(value) => updateRenderer("displayMode", setDisplayMode, value)}
          />
          <ResolutionSelect
            title={t("Window resolution")}
            help={displayMode === "fullscreen" ? t("Used in windowed mode.") : t("Size of the window. The game area inside it may be smaller.")}
            value={selectedWindowResolution}
            nativeLabel={t("Maximized")}
            choices={resolutionChoices({ ...lists, current: selectedWindowResolution })}
            defaultValue={defaults.windowResolution}
            disabled={displayMode === "fullscreen"}
            onChange={(value) => updateRenderer("windowResolution", setWindowResolution, value)}
          />
        </>
      )}

      <div className="settings-group-title">{t("Game")}</div>
      <ResolutionSelect
        title={t("Renderer resolution")}
        help={t("The game is drawn at this size and stretched to fill the game area. Menus and chat are not affected.")}
        value={rendererResolution}
        nativeLabel={t("Native (game area size)")}
        choices={resolutionChoices({ ...lists, current: rendererResolution })}
        defaultValue={defaults.resolution}
        onChange={(value) => updateRenderer("resolution", setRendererResolution, value)}
      />
      <SliderOption
        title={t("Resolution scale")}
        min={0.1}
        max={1}
        step={0.1}
        value={resolutionScale}
        defaultValue={defaults.resolutionScale}
        onChange={(value) => updateRenderer("resolutionScale", setResolutionScale, value)}
      />

      <div className="settings-group-title">{t("Performance")}</div>
      <SelectOption
        title={t("FPS limit")}
        value={fpsLimit}
        options={[
          {
            label: monitor.detected
              ? t("Monitor refresh rate ({hz} Hz)", { hz: monitor.hz })
              : t("Monitor refresh rate (unknown, {hz})", { hz: monitor.hz }),
            value: "monitor",
          },
          { label: t("Unlimited"), value: "unlimited" },
          { label: t("Custom"), value: "custom" },
        ]}
        defaultValue={defaults.fpsLimit}
        onChange={(value) => updateRenderer("fpsLimit", setFpsLimit, value)}
      />
      {fpsLimit === "custom" && (
        <NumericInput
          title={t("Custom FPS limit (0 = unlimited)")}
          min={0}
          max={1000}
          value={targetFPS}
          defaultValue={defaults.targetFPS}
          onChange={(value) => updateRenderer("targetFPS", setTargetFPS, value)}
        />
      )}
      <Toggle
        title={t("Use WebGPU")}
        value={webGPU}
        defaultValue={defaults.webGPU}
        onChange={(value) => updateRenderer("webGPU", setWebGPU, value)}
      />
      <Toggle
        title={t("Immediate render")}
        help={t("Draws a frame as soon as you press a game key, instead of waiting for the next one of the FPS limit, so the key reaches the screen sooner (about half a frame). It helps at 144 and 240 Hz too. With a limit far below your monitor's rate the extra frames make the motion less even. No effect without an FPS limit.")}
        value={immediateRender}
        defaultValue={defaults.immediateRender}
        onChange={(value) => updateRenderer("immediateRender", setImmediateRender, value)}
      />
      <Toggle
        title={t("Fast extrapolation")}
        help={t("Reuses the predicted game physics between frames instead of recomputing it every frame. Gives much higher FPS in crowded rooms, especially as a client with high ping. Same result as without it. Takes effect when you join or create the next room.")}
        value={extrapolationCache}
        defaultValue={defaults.extrapolationCache}
        onChange={(value) => updateRenderer("extrapolationCache", setExtrapolationCache, value)}
      />
    </div>
  );
}
