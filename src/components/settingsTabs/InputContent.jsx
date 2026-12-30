import { useCallback } from "react";
import { useEffect } from "react";
import { useState } from "react";
import SelectOption from "../SelectOption";
import Toggle from "../Toggle";
import SliderOption from "../SliderOption";
import TouchLayoutEditor from "../../features/game/components/TouchLayoutEditor.jsx";
import playerDefaultValues from "../../hooks/PlayerDataDefaultValues";
import { wantsTouchControls } from "../../platform/index.js";
import { groupChanger } from "./settingChanges.js";
import { useSetting } from "../../hooks/useSetting.js";
import { t, useT } from "../../i18n/index.js";

const MOUSE_BUTTON_NAMES = {
  0: "Mouse Left",
  1: "Mouse Middle",
  2: "Mouse Right",
};

const TOUCH_MOVEMENT_OPTIONS = [
  { label: "Joystick (where you touch)", value: "joystick" },
  { label: "Fixed joystick", value: "fixedJoystick" },
  { label: "D-pad", value: "dpad" },
];


// Actions whose name is not just the capitalized setting key.
const ACTION_LABELS = { toggleChat: "Toggle chat" };
const actionLabel = (action) => ACTION_LABELS[action] ?? action.charAt(0).toUpperCase() + action.slice(1);

// Zoom levels 1 (farthest) to 7 (closest), as the number keys select them.
const ZOOM_LEVEL_OPTIONS = [1, 2, 3, 4, 5, 6, 7].map((level) => ({ label: String(level), value: String(level) }));

const formatKeyLabel = (key) => {
  if (key.startsWith("Mouse")) {
    const button = key.replace("Mouse", "");
    return MOUSE_BUTTON_NAMES[button] ?? key;
  }
  return key;
};

export default function InputContent({ player, setPlayerField }) {
  useT();
  const [keys, setKeys] = useSetting("keys");
  const [waitingForKey, setWaitingForKey] = useState(null);
  const chatChanged = groupChanger(player, setPlayerField, "chat");
  const cursorChanged = groupChanger(player, setPlayerField, "cursor");
  const [editingLayout, setEditingLayout] = useState(false);

  const bindKey = useCallback((newKey) => {
    setKeys((prevKeys) => {
      const updatedKeys = { ...prevKeys };
      if (!updatedKeys[waitingForKey].includes(newKey)) {
        updatedKeys[waitingForKey] = [...updatedKeys[waitingForKey], newKey];
      }
      return updatedKeys;
    });
    setWaitingForKey(null);
  }, [setKeys, waitingForKey]);
  
  const handleKeyDown = useCallback((event) => {
    if (!waitingForKey) return;
    event.preventDefault();
    // The key being bound must not also act in the room (e.g. the clip hotkey).
    event.stopImmediatePropagation();
    bindKey(event.code);
  }, [waitingForKey, bindKey]);

  const handleMouseDown = useCallback((event) => {
    if (!waitingForKey) return;
    event.preventDefault();
    bindKey(`Mouse${event.button}`);
  }, [waitingForKey, bindKey]);

  const handleContextMenu = useCallback((event) => {
    if (waitingForKey) event.preventDefault();
  }, [waitingForKey]);

  const handleRemoveKey = (action, key) => {
    setKeys((prevKeys) => {
      const updatedKeys = { ...prevKeys };
      updatedKeys[action] = updatedKeys[action].filter((k) => k !== key);
      return updatedKeys;
    });
  };

  useEffect(() => {
    if (waitingForKey) {
      window.addEventListener("keydown", handleKeyDown, true);
      window.addEventListener("mousedown", handleMouseDown);
      window.addEventListener("contextmenu", handleContextMenu);
      return () => {
        window.removeEventListener("keydown", handleKeyDown, true);
        window.removeEventListener("mousedown", handleMouseDown);
        window.removeEventListener("contextmenu", handleContextMenu);
      };
    }
  }, [handleKeyDown, handleMouseDown, handleContextMenu, waitingForKey]);

  return (
    <div className="section selected">
        {waitingForKey && (
            <div style={{margin:0, position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0, 0, 0, 0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000}}>
                {t("Press a key or click a mouse button to bind for the {action} action...", { action: t(actionLabel(waitingForKey)) })}
            </div>
        )} 
        {wantsTouchControls() && (
            <SelectOption
                title={t("Touch movement")}
                value={player.touch.movement}
                options={TOUCH_MOVEMENT_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))}
                defaultValue={playerDefaultValues.touch.movement}
                onChange={(value) => setPlayerField("touch", { ...player.touch, movement: value })}
            />
        )}
        {wantsTouchControls() && (
            <div className="option-row">
                <div style={{ flex: 1 }}>{t("Position and size of the controls")}</div>
                <button type="button" onClick={() => setEditingLayout(true)}>{t("Arrange")}</button>
            </div>
        )}
        {editingLayout && (
            <TouchLayoutEditor
                mode={player.touch.movement}
                opacity={player.touch.opacity ?? playerDefaultValues.touch.opacity}
                layout={player.touch.layout}
                onSave={(layout) => setPlayerField("touch", { ...player.touch, layout })}
                onClose={() => setEditingLayout(false)}
            />
        )}
        {wantsTouchControls() && (
            <SliderOption
                title={t("Controls opacity (%)")}
                min={10}
                max={100}
                step={5}
                value={player.touch.opacity ?? playerDefaultValues.touch.opacity}
                defaultValue={playerDefaultValues.touch.opacity}
                onChange={(value) => setPlayerField("touch", { ...player.touch, opacity: value })}
            />
        )}
        {wantsTouchControls() && ["viewA", "viewB"].map((field) => (
            <SelectOption
                key={field}
                title={field === "viewA" ? t("\"View\" button: first view") : t("\"View\" button: second view")}
                value={String(player.touch[field])}
                options={ZOOM_LEVEL_OPTIONS}
                defaultValue={String(playerDefaultValues.touch[field])}
                onChange={(value) => setPlayerField("touch", { ...player.touch, [field]: Number(value) })}
            />
        ))}
        <div className="settings-group-title">{t("Mouse and cursor")}</div>
        <Toggle
            title={t("Auto-hide interface and request pointer lock")}
            help={t("The game interface reappears when you move or press a key, then hides again after a short pause. The client also requests pointer lock while you play.")}
            value={player.chat.alwaysHide}
            defaultValue={playerDefaultValues.chat.alwaysHide}
            onChange={(value) => chatChanged("alwaysHide", value)}
        />
        <Toggle
            title={t("Never hide cursor")}
            value={player.cursor.neverHide}
            defaultValue={playerDefaultValues.cursor.neverHide}
            onChange={(value) => cursorChanged("neverHide", value)}
        />
        <div className="settings-group-title">{t("Key bindings")}</div>
        {Object.keys(keys).map((action) => (
            <div key={action} className="inputrow">
                <div>
                    {t(actionLabel(action))}
                </div>
                {keys[action].map((key) => {
                    return (
                    <div key={key}>
                        {t(formatKeyLabel(key))}
                        {<i onClick={()=>handleRemoveKey(action, key)} className="icon-cancel"></i>}
                    </div>
                )})}

                <i onClick={()=>setWaitingForKey(action)} className="icon-plus"/>
            </div>
        ))}
    </div>
  );    
}