import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import { getLanguage, subscribeLanguage } from "../../i18n/index.js";
import { buildActivity, normalizeDiscordSettings, presenceScreen } from "./activity.js";
import { getDiscordClient, getRoomPresence, subscribeRoomPresence } from "./discordPresence.js";

// Keeps the Discord presence in step with where the player is: the screen comes from the route,
// the room from what Game publishes. App mounts it once; it draws nothing.
export default function DiscordPresenceHost() {
  const { player } = usePlayerData();
  const { pathname } = useLocation();
  const room = useSyncExternalStore(subscribeRoomPresence, getRoomPresence);
  const language = useSyncExternalStore(subscribeLanguage, getLanguage);
  const settings = useMemo(() => normalizeDiscordSettings(player?.discord), [player?.discord]);
  const client = getDiscordClient();
  const screen = presenceScreen(pathname, !!room);
  // When the player got to the current screen: the elapsed time shown outside rooms.
  const sinceRef = useRef({ screen: null, at: 0 });

  useEffect(() => {
    client?.configure({ enabled: settings.enabled });
  }, [client, settings.enabled]);

  useEffect(() => {
    if (!client) return;
    if (sinceRef.current.screen !== screen) sinceRef.current = { screen, at: Date.now() };
    client.setActivity(settings.enabled ? buildActivity({ screen, since: sinceRef.current.at, room }, settings) : null);
  }, [client, screen, room, settings, language]);

  return null;
}
