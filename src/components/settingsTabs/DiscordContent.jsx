// Settings > Discord: the Discord Rich Presence options (src/features/discord).
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Toggle from "../Toggle";
import { DISCORD_DEFAULTS, MAX_IMAGE_URL, isValidImageUrl, normalizeDiscordSettings } from "../../features/discord/activity.js";
import { getDiscordClient } from "../../features/discord/discordPresence.js";
import { isNW } from "../../platform/index.js";
import { t, useT } from "../../i18n/index.js";
import "../../assets/css/discord.css";

// Always the same object: useSyncExternalStore re-renders forever when the snapshot is a new one each time.
const OFF = { code: "off" };
const noStatus = () => OFF;
const subscribeNothing = () => () => {};

function statusText(status) {
  switch (status.code) {
    case "connected": return status.user ? t("Connected to Discord as {user}.", { user: status.user }) : t("Connected to Discord.");
    case "connecting": return t("Looking for Discord...");
    case "not-found": return t("Discord was not found. Open the Discord app (the desktop one): the client keeps looking for it.");
    case "invalid-id": return t("Discord did not accept NHCmod's application. Turn the presence off and on to try again.");
    case "error": return t("Discord closed the connection: {error}", { error: status.message || "?" });
    default: return t("Off.");
  }
}

// Saves the link typed in the box if it changed: "" (the logo) when it is not a usable one.
function saveLink({ text, value, onChange }) {
  const link = text.trim();
  const next = isValidImageUrl(link) ? link : "";
  if (next !== value) onChange(next);
  return next;
}

// The link to an image of the player's own, shown instead of NHCmod's logo. Saved when it loses the
// focus or with Enter, so the presence is not sent while typing; also when the settings close while
// typing in it (Escape closes them without a blur). A text that is not a usable link is saved as ""
// (the logo) but stays in the box, with a hint, until it is fixed.
function ImageLinkSetting({ value, onChange }) {
  const [text, setText] = useState(value);
  const [checked, setChecked] = useState(false); // committed since it was last edited
  const [shownValue, setShownValue] = useState(value); // the saved value the box is in step with
  const latestRef = useRef({ text, value, onChange });
  latestRef.current = { text, value, onChange };

  // Another profile, or the settings were reset: show what is saved now.
  if (value !== shownValue) {
    setShownValue(value);
    setText(value);
    setChecked(false);
  }

  const commit = () => {
    setShownValue(saveLink(latestRef.current)); // keeps what was typed in the box, usable or not
    setText((prev) => prev.trim());
    setChecked(true);
  };
  useEffect(() => () => {
    saveLink(latestRef.current);
  }, []);

  const invalid = checked && text !== "" && !isValidImageUrl(text);
  return (
    <div className="discord-text">
      <div className="label-input">
        <label>{t("Image link")}</label>
        <input
          type="text"
          value={text}
          placeholder="https://..."
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            setChecked(false);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            e.stopPropagation(); // keep game keys from firing while typing
          }}
        />
      </div>
      <div className={`discord-help${invalid ? " invalid" : ""}`} data-hook="discord-image-hint">
        {invalid
          ? t("Not a usable link (https://, up to {max} characters): the NHCmod logo is shown instead.", { max: MAX_IMAGE_URL })
          : t("Optional: a link to an image of your own, shown instead of the NHCmod logo.")}
      </div>
    </div>
  );
}

export default function DiscordContent({ player, setPlayerField }) {
  useT();
  const settings = useMemo(() => normalizeDiscordSettings(player.discord), [player.discord]);
  const client = getDiscordClient();
  const status = useSyncExternalStore(client?.subscribe ?? subscribeNothing, client?.getStatus ?? noStatus);
  const change = (field, value) => setPlayerField("discord", { ...settings, [field]: value });

  if (!isNW) {
    return (
      <div className="section selected discord-tab">
        <div className="discord-note">{t("Discord Rich Presence works in the desktop app only.")}</div>
      </div>
    );
  }

  const toggle = (field, title, help) => (
    <Toggle
      title={title}
      help={help}
      value={settings[field]}
      defaultValue={DISCORD_DEFAULTS[field]}
      onChange={(value) => change(field, value)}
    />
  );

  return (
    <div className="section selected discord-tab">
      {toggle("enabled", t("Show what I'm doing on Discord"), t("Your Discord profile shows the room you are in, the players and the time played (Rich Presence). Needs the Discord desktop app open."))}
      <div className={`discord-status ${status.code}`} data-hook="discord-status">
        <i className={status.code === "connected" ? "icon-ok" : status.code === "off" ? "icon-cancel" : "icon-attention"} />
        <span>{statusText(status)}</span>
        {status.code === "connected" && status.error && (
          <span className="discord-error">{t("Discord refused the presence: {error}", { error: status.error })}</span>
        )}
      </div>

      <div className="discord-group-title">{t("What to show")}</div>
      {toggle("showRoomName", t("Room name"))}
      {toggle("showPlayers", t("Players in the room"))}
      {toggle("showElapsed", t("Time played"))}
      {toggle("showScore", t("Score"))}
      {toggle("showJoinButton", t("\"Join\" button"), t("Others see a button that opens the room link. Only in rooms without password whose link is known. Discord does not show your own buttons to you."))}

      <div className="discord-group-title">{t("Image")}</div>
      <ImageLinkSetting value={settings.largeImage} onChange={(value) => change("largeImage", value)} />
    </div>
  );
}
