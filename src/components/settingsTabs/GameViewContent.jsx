import { useState } from "react";
import Toggle from "../Toggle";
import NumericInput from "../NumericInput";
import SliderOption from "../SliderOption";
import { MAX_ZOOM_SETTING } from "../../features/game/zoom.js";
import playerDefaultValues from "../../hooks/PlayerDataDefaultValues";
import HudLayoutEditor, { StatsToggles, BarPartToggles } from "../../features/game/components/HudLayoutEditor.jsx";
import { hudToggles, resolveHudLayout, savedHudLayout, updateSavedHudElement } from "../../features/game/hudLayout.js";
import FieldBackgroundSelector from "./VideoComponents/FieldBackgroundSelector.jsx";
import { groupChanger } from "./settingChanges.js";
import { t, useT } from "../../i18n/index.js";

const defaults = playerDefaultValues.renderer;

// Settings > Game view: how the field and the players are drawn, and the HUD over the game.
export default function GameViewContent({ player, setPlayerField, roomRef }) {
  useT();
  const renderer = player.renderer;
  const rendererChanged = groupChanger(player, setPlayerField, "renderer", roomRef);

  // HUD: the parts of the scoreboard are shown or hidden in player.hud; the lines of the stats box
  // (ping and network graph, FPS, input lag, packet loss) by their renderer toggles (see hudLayout.js).
  const [editingHud, setEditingHud] = useState(false);
  const hudLayout = resolveHudLayout(player.hud, renderer);
  const hudVisibleChanged = (id, value) => setPlayerField("hud", updateSavedHudElement(player.hud, id, { visible: value }));
  const saveHud = (layout) => {
    const toggles = hudToggles(layout);
    setPlayerField("hud", savedHudLayout(layout));
    setPlayerField("renderer", { ...renderer, ...toggles });
    if (roomRef?.renderer) Object.assign(roomRef.renderer, toggles);
  };

  return (
    <div className="section selected">
      <div className="settings-group-title">{t("Players and lines")}</div>
      <Toggle
        title={t("Custom team colors enabled")}
        value={renderer.showTeamColors}
        defaultValue={defaults.showTeamColors}
        onChange={(value) => rendererChanged("showTeamColors", value)}
      />
      <Toggle
        title={t("Show player avatars")}
        value={renderer.showAvatars}
        defaultValue={defaults.showAvatars}
        onChange={(value) => rendererChanged("showAvatars", value)}
      />
      <Toggle
        title={t("Show chat indicators")}
        value={renderer.showChatIndicators}
        defaultValue={defaults.showChatIndicators}
        onChange={(value) => rendererChanged("showChatIndicators", value)}
      />
      <NumericInput
        title={t("Disc line width")}
        min={0}
        max={100}
        step={1}
        value={renderer.discLineWidth}
        defaultValue={defaults.discLineWidth}
        onChange={(value) => rendererChanged("discLineWidth", value)}
      />
      <NumericInput
        title={t("General line width")}
        min={0}
        max={100}
        step={1}
        value={renderer.generalLineWidth}
        defaultValue={defaults.generalLineWidth}
        onChange={(value) => rendererChanged("generalLineWidth", value)}
      />

      <SliderOption
        title={t("Maximum zoom")}
        min={MAX_ZOOM_SETTING.min}
        max={MAX_ZOOM_SETTING.max}
        step={MAX_ZOOM_SETTING.step}
        value={renderer.maxZoom}
        defaultValue={defaults.maxZoom}
        onChange={(value) => rendererChanged("maxZoom", value)}
      />

      <FieldBackgroundSelector player={player} setPlayerField={setPlayerField} roomRef={roomRef} />

      <div className="settings-group-title">{t("HUD")}</div>
      <div className="option-row">
        <div style={{ flex: 1 }}>{t("Position, size and opacity of each element")}</div>
        <button type="button" onClick={() => setEditingHud(true)}>{t("Edit HUD")}</button>
      </div>
      <BarPartToggles layout={hudLayout} onChange={hudVisibleChanged} />
      <StatsToggles values={renderer} onChange={rendererChanged} />
      {editingHud && (
        <HudLayoutEditor
          hud={player.hud}
          renderer={renderer}
          chat={player.chat}
          room={roomRef}
          onSave={saveHud}
          onClose={() => setEditingHud(false)}
        />
      )}
    </div>
  );
}
