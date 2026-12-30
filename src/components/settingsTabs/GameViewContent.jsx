import Toggle from "../Toggle";
import NumericInput from "../NumericInput";
import SliderOption from "../SliderOption";
import { MAX_ZOOM_SETTING } from "../../features/game/zoom.js";
import playerDefaultValues from "../../hooks/PlayerDataDefaultValues";
import FieldBackgroundSelector from "./VideoComponents/FieldBackgroundSelector.jsx";
import { groupChanger } from "./settingChanges.js";
import { t, useT } from "../../i18n/index.js";

const defaults = playerDefaultValues.renderer;

// Settings > Field & players: how the field, players and their lines are drawn.
export default function GameViewContent({ player, setPlayerField, roomRef }) {
  useT();
  const renderer = player.renderer;
  const rendererChanged = groupChanger(player, setPlayerField, "renderer", roomRef);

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

    </div>
  );
}
