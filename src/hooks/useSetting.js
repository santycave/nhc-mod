import { useCallback } from "react";
import { usePlayerData } from "./usePlayerData.jsx";
import { getAtPath } from "./settingsPath.js";

// A small, React-state-like accessor for one setting. It keeps the existing playerData paths and
// delegates persistence to PlayerDataProvider, so this does not migrate or rename stored data.
export function useSetting(path) {
  const { player, setPlayerPath } = usePlayerData();
  const value = getAtPath(player, path);
  const setValue = useCallback((nextValue) => {
    setPlayerPath(path, nextValue);
  }, [path, setPlayerPath]);

  return [value, setValue];
}
