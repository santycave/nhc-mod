import { Component, useState } from "react";
import { usePlayerData } from "../hooks/usePlayerData.jsx";
import SoundContent from "./settingsTabs/SoundContent.jsx";
import DisplayContent from "./settingsTabs/DisplayContent.jsx";
import GameViewContent from "./settingsTabs/GameViewContent.jsx";
import InputContent from "./settingsTabs/InputContent.jsx";
import ClipsContent from "./settingsTabs/ClipsContent.jsx";
import AccountContent from "./settingsTabs/AccountContent.jsx";
import GeneralContent from "./settingsTabs/GeneralContent.jsx";
import KitsContent from "./settingsTabs/KitsContent.jsx";
import HudChatContent from "./settingsTabs/HudChatContent.jsx";
import ThemeContent from "./settingsTabs/ThemeContent.jsx";
import PluginsContent from "./settingsTabs/PluginsContent.jsx";
import DiscordContent from "./settingsTabs/DiscordContent.jsx";
import DebugContent from "./settingsTabs/DebugContent.jsx";
import { useCallback, useEffect, useRef } from "react";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { t, useT } from "../i18n/index.js";
import "../assets/css/settings.css";

// The sections of the settings, in the order and groups the sidebar shows them.
// label/hint: functions, so they are translated into the language in use when shown.
const GROUPS = [
  { id: "player", label: () => t("Player"), sections: [
    { id: "account", label: () => t("Profile"), hint: () => t("Profile, auth, country and avatar") },
    { id: "kits", label: () => t("Kits"), hint: () => t("Manage your saved team kits") },
  ] },
  { id: "game", label: () => t("Game"), sections: [
    { id: "display", label: () => t("Video"), hint: () => t("Window, resolution and performance") },
    { id: "gameView", label: () => t("Field & players"), hint: () => t("Field, players, backgrounds and lines") },
    { id: "hudChat", label: () => t("HUD & chat"), hint: () => t("HUD layout, stats and chat display") },
    { id: "sound", label: () => t("Sound"), hint: () => t("Volume of each sound and your own sound files") },
    { id: "controls", label: () => t("Controls"), hint: () => t("Key bindings, touch controls and cursor behavior") },
    { id: "clips", label: () => t("Clips"), hint: () => t("Save the last seconds of the game as a replay") },
  ] },
  { id: "client", label: () => t("Client"), sections: [
    { id: "general", label: () => t("General"), hint: () => t("Language and general client preferences") },
    { id: "appearance", label: () => t("Appearance"), hint: () => t("Theme, background and custom CSS") },
    { id: "plugins", label: () => t("Plugins"), hint: () => t("Installed plugins and the catalog") },
    { id: "discord", label: () => t("Discord"), hint: () => t("What your Discord profile shows while you play") },
    { id: "debug", label: () => t("Advanced"), hint: () => t("Logs, crash reports and advanced diagnostics") },
  ] },
];
const SECTIONS = GROUPS.flatMap((group) => group.sections);
const OLD_TAB_NAMES = { video: "display", input: "controls", misc: "account", theme: "appearance", interface: "hudChat" };

// The section shown last: the settings open there again while the app runs.
let lastSection = "account";

// Sections that change how the field is drawn: they also apply to a view that is not a room.
const VIEW_SECTIONS = ["display", "gameView", "hudChat"];

// A section that fails to render shows the error instead of taking the whole app down.
class SectionBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error("Settings section failed", error, info?.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="section selected">
        <p className="settings-error">{t("This section could not be shown: {error}", { error: this.state.error?.message ?? String(this.state.error) })}</p>
      </div>
    );
  }
}

// viewRef: { renderer } of a view that draws a game without being in a room (a replay).
// initialSection: a section id to open (also the old tab names: "video", "input", "misc", "theme").
function SettingsPopup({onClose, setCloseGuard, roomRef, viewRef, initialSection /*PlayerDataProvider*/}) {
  useT();
  const { player, setPlayerField } = usePlayerData();
  const setPlayerFieldCb = useCallback((field, value) => {
    setPlayerField(field, value);
  }, [setPlayerField]);

  const [activeTab, setActiveTab] = useState(() => {
    const wanted = OLD_TAB_NAMES[initialSection] ?? initialSection;
    return SECTIONS.some((s) => s.id === wanted) ? wanted : lastSection;
  });
  useEffect(() => {
    lastSection = activeTab;
  }, [activeTab]);
  const contentRef = useRef(null);

  // A tab with unsaved changes (the theme editor) sets { save, discard } here.
  const unsavedRef = useRef(null);
  const setUnsavedGuard = useCallback((guard) => {
    unsavedRef.current = guard;
  }, []);
  const [pendingAction, setPendingAction] = useState(null);

  // Runs `action` (closing, switching tab) right away, or after asking about unsaved changes.
  const requestLeave = useCallback((action) => {
    if (unsavedRef.current) setPendingAction(() => action);
    else action();
  }, []);
  const requestClose = useCallback(() => requestLeave(() => onClose?.()), [requestLeave, onClose]);
  const selectTab = (tab) => {
    if (tab !== activeTab) requestLeave(() => {
      setActiveTab(tab);
      if (contentRef.current) contentRef.current.scrollTop = 0;
    });
  };

  useEffect(() => {
    setCloseGuard?.(requestClose);
    return () => setCloseGuard?.(null);
  }, [setCloseGuard, requestClose]);

  const resolvePending = (choice) => {
    const action = pendingAction;
    const guard = unsavedRef.current;
    setPendingAction(null);
    if (choice === "cancel") return;
    if (choice === "save") guard?.save();
    else guard?.discard();
    unsavedRef.current = null;
    action?.();
  };

  const renderContent = () => {
    const target = roomRef ?? (VIEW_SECTIONS.includes(activeTab) ? viewRef : undefined);
    const props = { player, setPlayerField: setPlayerFieldCb, roomRef: target };
    switch (activeTab) {
      case "account": return <AccountContent {...props} />;
      case "kits": return <KitsContent {...props} />;
      case "general": return <GeneralContent {...props} />;
      case "display": return <DisplayContent {...props} />;
      case "gameView": return <GameViewContent {...props} />;
      case "hudChat": return <HudChatContent {...props} />;
      case "sound": return <SoundContent {...props} />;
      case "controls": return <InputContent {...props} />;
      case "clips": return <ClipsContent {...props} />;
      case "appearance": return <ThemeContent setUnsavedGuard={setUnsavedGuard} />;
      case "plugins": return <PluginsContent {...props} />;
      case "discord": return <DiscordContent {...props} />;
      case "debug": return <DebugContent />;
      default: return null;
    }
  };
  const current = SECTIONS.find((s) => s.id === activeTab);

  return (
    <div className="view-wrapper">
      <div className="dialog settings-view">
        <h1>{t("Settings")}</h1>
        <button onClick={requestClose} data-hook="close">{t("Close")}</button>
        <div className="settings-body">
          <nav className="settings-nav thin-scrollbar" data-hook="sections">
            {GROUPS.map((group) => (
              <div key={group.id} className="settings-nav-group">
                <div className="settings-nav-title">{group.label()}</div>
                {group.sections.map((section) => (
                  <button
                    key={section.id}
                    onClick={() => selectTab(section.id)}
                    data-hook={`${section.id}btn`}
                    className={activeTab === section.id ? "active" : ""}
                    title={section.hint()}
                  >
                    {section.label()}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="tabcontents" ref={contentRef}>
            {current && (
              <div className="settings-section-header">
                <h2>{current.label()}</h2>
                <p>{current.hint()}</p>
              </div>
            )}
            <SectionBoundary key={activeTab}>{renderContent()}</SectionBoundary>
          </div>
        </div>
        {pendingAction && (
          <ConfirmDialog
            title={t("Unsaved changes")}
            message={t("Your theme has changes that were not saved. Save them?")}
            onDismiss={() => resolvePending("cancel")}
            buttons={[
              { label: t("Save"), onClick: () => resolvePending("save"), className: "confirm-primary" },
              { label: t("Discard"), onClick: () => resolvePending("discard"), className: "confirm-danger" },
              { label: t("Cancel"), onClick: () => resolvePending("cancel") },
            ]}
          />
        )}
      </div>
    </div>
  );
}

export default SettingsPopup;
