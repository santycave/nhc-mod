import { useState } from "react";
import Toggle from "../Toggle.jsx";
import SliderOption from "../SliderOption.jsx";
import playerDefaultValues from "../../hooks/PlayerDataDefaultValues.js";
import HudLayoutEditor, { StatsToggles, BarPartToggles } from "../../features/game/components/HudLayoutEditor.jsx";
import { hudToggles, resolveHudLayout, savedHudLayout, updateSavedHudElement } from "../../features/game/hudLayout.js";
import { groupChanger } from "./settingChanges.js";
import { t, useT } from "../../i18n/index.js";

// Settings > HUD & chat: the overlay above the game, including the HUD layout and chat display.
export default function HudChatContent({ player, setPlayerField, roomRef }) {
  useT();
  const renderer = player.renderer;
  const rendererChanged = groupChanger(player, setPlayerField, "renderer", roomRef);
  const chatChanged = groupChanger(player, setPlayerField, "chat");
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

      <div className="settings-group-title">{t("Chat")}</div>
      <SliderOption
        title={t("Chat opacity")}
        min={0.5}
        max={1}
        step={0.01}
        value={player.chat.opacity}
        defaultValue={playerDefaultValues.chat.opacity}
        onChange={(value) => chatChanged("opacity", value)}
      />
      <SliderOption
        title={t("Chat height")}
        min={0}
        max={400}
        step={1}
        value={player.chat.height}
        defaultValue={playerDefaultValues.chat.height}
        onChange={(value) => chatChanged("height", value)}
      />
      <Toggle
        title={t("Never hide chat")}
        value={player.chat.neverHide}
        defaultValue={playerDefaultValues.chat.neverHide}
        onChange={(value) => chatChanged("neverHide", value)}
      />
    </div>
  );
}
