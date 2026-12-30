import { mergeDefaults, useLocalStorageState } from "./useLocalStorageState";
import { PlayerDataContext } from "./PlayerDataContext";
import playerDataDefaultValues from "./PlayerDataDefaultValues";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createProfileStore } from "../features/profiles/profileStore.js";
import { pruneAvatars } from "../features/avatar/avatarStore.js";
import { emit } from "../features/plugins/clientPlugins.js";
import { t } from "../i18n/index.js";
import { migrateResolutionSettings } from "../utils/resolutions.js";
import { upgradeSettings } from "./settingsMigration.js";
import { setAtPath } from "./settingsPath.js";

// Settings saved by an older version (this profile's or another one's), brought up to date: new
// defaults once (settingsMigration.js), and old window/renderer resolutions.
function upgradePlayerData(data) {
  const upgraded = upgradeSettings(data);
  if (!upgraded || typeof upgraded !== "object" || !upgraded.renderer) return upgraded;
  return { ...upgraded, renderer: migrateResolutionSettings(upgraded.renderer) };
}

const avatarOf = (data) => data?.renderer?.playerAvatarTexturePath ?? null;

export default function PlayerDataProvider({ children }) {
  // Before the settings are read: the first time, the settings the player has become the first
  // profile; and a profile switch the app was closed in the middle of is finished.
  const [store] = useState(() => {
    const profileStore = createProfileStore(window.localStorage);
    try {
      profileStore.init(t("Default"));
    } catch (e) {
      console.error("Could not load the profiles", e);
    }
    return profileStore;
  });
  const [player, setPlayer] = useLocalStorageState("playerData", playerDataDefaultValues, upgradePlayerData);
  const [profiles, setProfiles] = useState(() => store.getIndex());
  // The settings of the profile in use, newer than what localStorage has for a moment after a change.
  const playerRef = useRef(player);
  playerRef.current = player;

  const setPlayerField = useCallback((field, value) => {
    setPlayer((prev) => ({ ...prev, [field]: value }));
  }, [setPlayer]);
  const setPlayerPath = useCallback((path, value) => {
    setPlayer((prev) => setAtPath(prev, path, value));
  }, [setPlayer]);

  // Replaces all the settings (another profile's). Everything derived from them follows: language
  // (App), theme (ThemeInitializer), window mode (useWindowSettings), addons (ClientPluginsHost).
  const replacePlayer = useCallback((data) => {
    setPlayer(mergeDefaults(upgradePlayerData(data ?? {}), playerDataDefaultValues));
  }, [setPlayer]);

  // Avatars live outside the settings and can be shared by several profiles: when one stops being
  // used, the ones no profile uses any more are deleted. Not on start: an old avatar may be moving
  // into the store then (ClientPluginsHost).
  const deleteUnusedAvatars = useCallback((live) => {
    const entries = store.entries(live);
    // Without a usable index (the profiles could not be saved, e.g. localStorage full) the keep
    // list would be empty and every avatar would go: never prune then.
    if (!entries.some((entry) => entry.current)) return;
    pruneAvatars([avatarOf(live), ...entries.map((entry) => avatarOf(entry.data))]);
  }, [store]);
  const avatar = avatarOf(player);
  const lastAvatarRef = useRef(avatar);
  // Set when another profile brought another avatar: client plugins are told once it is in place
  // (Settings → Profile tells them about the avatars picked there).
  const profileAvatarRef = useRef(false);
  useEffect(() => {
    if (lastAvatarRef.current === avatar) return;
    lastAvatarRef.current = avatar;
    deleteUnusedAvatars(playerRef.current);
    if (profileAvatarRef.current) {
      profileAvatarRef.current = false;
      emit("avatarChanged", { avatar });
    }
  }, [avatar, deleteUnusedAvatars]);

  // Profile operations. They throw (an Error with a `code` for the expected cases); the UI shows it.
  // Switching is only offered outside rooms: a room keeps the settings it started with.
  const profileActions = useMemo(() => {
    const refresh = () => setProfiles(store.getIndex());
    const load = (data) => {
      const next = mergeDefaults(upgradePlayerData(data ?? {}), playerDataDefaultValues);
      profileAvatarRef.current = avatarOf(next) !== avatarOf(playerRef.current);
      // Right away, not on the next render: the same action may keep using it.
      playerRef.current = next;
      setPlayer(next);
    };
    return {
      // [{ id, name, createdAt, current, data }]
      entries: (live = playerRef.current) => store.entries(live),
      switchTo: (id) => {
        const data = store.switchTo(id, playerRef.current);
        load(data);
        refresh();
        return data;
      },
      // A profile with the default settings. It keeps the language: it is the player's, and a new
      // profile should not show the menus in a language they may not read.
      create: (name) => {
        const profile = store.create(name, { ...playerDataDefaultValues, language: playerRef.current?.language });
        refresh();
        return profile;
      },
      // file: an exported profile, as parseProfileFile() reads it. Added as a new profile.
      importFile: (file) => {
        const profile = store.importProfile(file);
        refresh();
        return profile;
      },
      duplicate: (id) => {
        const profile = store.duplicate(id, playerRef.current);
        refresh();
        return profile;
      },
      rename: (id, name) => {
        store.rename(id, name);
        refresh();
      },
      remove: (id) => {
        const switched = store.remove(id, playerRef.current);
        if (switched) load(switched.data);
        refresh();
        deleteUnusedAvatars(playerRef.current);
        return switched;
      },
      // One setting of any profile: the one in use goes through the app's state.
      setField: (id, field, value) => {
        if (id === store.getIndex().currentId) setPlayerField(field, value);
        else store.setField(id, field, value);
        refresh();
      },
    };
  }, [store, setPlayer, setPlayerField, deleteUnusedAvatars]);

  const contextValue = useMemo(
    () => ({ player, setPlayerField, setPlayerPath, replacePlayer, profiles, profileActions }),
    [player, setPlayerField, setPlayerPath, replacePlayer, profiles, profileActions]
  );

  return (
    <PlayerDataContext.Provider value={contextValue}>
      {children}
    </PlayerDataContext.Provider>
  );
}
