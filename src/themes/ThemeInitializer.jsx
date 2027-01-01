import { useEffect, useLayoutEffect } from 'react';
import { ThemeProvider, useTheme } from './ThemeContext.jsx';
import { usePlayerData } from '../hooks/usePlayerData.jsx';
import { DEFAULT_THEME_ID } from './themes.js';
import '../assets/css/animations.css';
import { activeCustomCss, setSavedCustomCss } from './customCss.js';

// Applies the saved theme when it changes from outside the theme settings: another profile.
function ThemeFollower({ themeId }) {
  const { switchTheme } = useTheme();
  useEffect(() => {
    switchTheme(themeId);
  }, [themeId, switchTheme]);
  return null;
}

/**
 * Bridge component that reads the saved theme ID from player data
 * and passes it into the ThemeProvider as its initial theme.
 * Must be rendered inside PlayerDataProvider.
 */
export default function ThemeInitializer({ children }) {
  const { player } = usePlayerData();
  const themeId = player?.theme || DEFAULT_THEME_ID;
  const customCss = player?.customCss;
  // The player's custom CSS: before the first paint, and again whenever it changes (also when the
  // whole player data is replaced, e.g. by another profile).
  useLayoutEffect(() => {
    setSavedCustomCss(activeCustomCss(customCss));
  }, [customCss]);
  const animations = player?.animations !== false;
  const animationSpeed = Number(player?.animationSpeed) || 2;
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-animations', animations);
    document.documentElement.style.setProperty('--animation-speed', animationSpeed);
  }, [animations, animationSpeed]);
  return (
    <ThemeProvider initialThemeId={themeId}>
      <ThemeFollower themeId={themeId} />
      {children}
    </ThemeProvider>
  );
}
