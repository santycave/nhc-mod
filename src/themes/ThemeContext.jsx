import { createContext, useContext, useState, useLayoutEffect, useCallback, useMemo } from 'react';
import { BUILTIN_THEMES, DEFAULT_THEME_ID } from './themes.js';
import { expandThemeVariables } from './themeUtils.js';
import { parseThemeFile, planThemeImport, sanitizeThemeVariables, uniqueThemeId } from './themeIds.js';
import { backgroundVariables, themeBackground } from './themeBackground.js';
import defaultBackgroundUrl from '../assets/images/bg.png';
import themeImageUrl from '../assets/images/bg-default.png';
import defaultThemeCss from './default.css?raw';
import { setVideoBackground } from './videoBackground.js';
import { shapeCss } from './shape.js';
import { CUSTOM_CSS_STYLE_ID } from './customCss.js';

const ThemeContext = createContext(null);

// ── File-based storage helpers (NW.js) ──

function getThemesDir() {
  try {
    const path = window.require('path');
    let isDev = false;
    try { isDev = window.nw.App.argv.includes('development'); } catch { /* not NW.js */ }
    let processPath = '';
    try { processPath = window.process.cwd(); } catch { /* no process */ }
    if (!isDev) {
      try { processPath = path.dirname(window.process.execPath); } catch { /* no process */ }
    }
    return path.join(processPath, 'themes');
  } catch {
    return null;
  }
}

function ensureThemesDir() {
  try {
    const fs = window.require('fs');
    const dir = getThemesDir();
    if (dir && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  } catch {
    return null;
  }
}

function loadCustomThemesFromDisk() {
  try {
    const fs = window.require('fs');
    const path = window.require('path');
    const dir = getThemesDir();
    if (!dir || !fs.existsSync(dir)) return {};
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
    const themes = {};
    for (const file of files) {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        // The same checks as an imported theme: a file put in the folder by hand is not trusted more.
        const variables = sanitizeThemeVariables(data?.variables);
        if (data && data.id && variables) {
          themes[data.id] = { ...data, variables, builtIn: false };
        }
      } catch (e) {
        console.warn(`Failed to load theme file ${file}:`, e);
      }
    }
    return themes;
  } catch (e) {
    console.warn('Failed to load custom themes:', e);
    return {};
  }
}

function saveCustomThemeToDisk(theme) {
  try {
    const fs = window.require('fs');
    const path = window.require('path');
    const dir = ensureThemesDir();
    if (!dir) return false;
    const filename = theme.id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json';
    const data = { id: theme.id, name: theme.name, variables: theme.variables, background: themeBackground(theme), base: theme.base };
    fs.writeFileSync(path.join(dir, filename), JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (e) {
    console.error('Failed to save theme:', e);
    return false;
  }
}

function deleteCustomThemeFromDisk(themeId) {
  try {
    const fs = window.require('fs');
    const path = window.require('path');
    const dir = getThemesDir();
    if (!dir) return false;
    const filename = themeId.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json';
    const filePath = path.join(dir, filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return true;
  } catch (e) {
    console.error('Failed to delete theme:', e);
    return false;
  }
}

// ── Apply theme to DOM ──

// Pictures from the computer are kept in the theme as data: URLs; the page gets a short blob: URL
// for each (the last few are kept, so switching themes back and forth doesn't redo them).
const blobUrls = new Map();
function blobUrlFor(data) {
  if (blobUrls.has(data)) return blobUrls.get(data);
  let url = data;
  try {
    const [head, base64] = data.split(',');
    const type = /^data:([^;]+)/.exec(head)?.[1] ?? 'image/png';
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    url = URL.createObjectURL(new Blob([bytes], { type }));
  } catch (e) {
    console.warn('Could not prepare the theme background', e);
  }
  blobUrls.set(data, url);
  while (blobUrls.size > 3) {
    const [oldData, oldUrl] = blobUrls.entries().next().value;
    blobUrls.delete(oldData);
    if (oldUrl.startsWith('blob:')) URL.revokeObjectURL(oldUrl);
  }
  return url;
}

// variables: the theme's colors; background: its page background (themeBackground.js).
function applyThemeToDOM(variables, background) {
  const root = document.documentElement;
  const bg = themeBackground({ background });
  setVideoBackground(bg.type === 'video' ? bg.url : '', bg.size);
  const all = { ...variables, ...backgroundVariables(background, { defaultImageUrl: defaultBackgroundUrl, themeImageUrl, fileUrl: blobUrlFor }) };
  for (const [key, value] of Object.entries(all)) {
    root.style.setProperty(key, value);
  }
}

const THEME_CSS_STYLE_ID = 'hbclient-theme-css';

// The extra rules of a built-in theme. Before the player's custom CSS, so that one still wins.
function setThemeCss(css) {
  let style = document.getElementById(THEME_CSS_STYLE_ID);
  if (!css) {
    style?.remove();
    return;
  }
  if (!style) {
    style = document.createElement('style');
    style.id = THEME_CSS_STYLE_ID;
    document.head.insertBefore(style, document.getElementById(CUSTOM_CSS_STYLE_ID));
  }
  style.textContent = css;
}

function applyTheme(theme) {
  setThemeCss(theme.base === 'default' ? defaultThemeCss : shapeCss(theme.variables));
  const expanded = theme.builtIn ? theme.variables : expandThemeVariables(theme.variables);
  applyThemeToDOM(expanded, themeBackground(theme));
}

// ── Provider ──

export function ThemeProvider({ children, initialThemeId }) {
  const [customThemes, setCustomThemes] = useState(() => loadCustomThemesFromDisk());
  const [activeThemeId, setActiveThemeId] = useState(initialThemeId || DEFAULT_THEME_ID);

  // Build the full map of available themes
  const allThemes = useMemo(() => ({
    ...customThemes,
    ...BUILTIN_THEMES,
  }), [customThemes]);

  // Apply theme on mount and when active theme changes
  useLayoutEffect(() => {
    applyTheme(allThemes[activeThemeId] ?? BUILTIN_THEMES[DEFAULT_THEME_ID]);
  }, [activeThemeId, allThemes]);

  const switchTheme = useCallback((themeId) => {
    setActiveThemeId(themeId);
  }, []);

  // A theme being edited, shown before it is saved. background: its page background.
  const previewTheme = useCallback((variables, background, base) => {
    setThemeCss(base === 'default' ? defaultThemeCss : shapeCss(variables));
    const expanded = expandThemeVariables(variables);
    applyThemeToDOM(expanded, background ?? themeBackground({ variables }));
  }, []);

  const cancelPreview = useCallback(() => {
    const theme = allThemes[activeThemeId];
    if (theme) applyTheme(theme);
  }, [activeThemeId, allThemes]);

  // Without an id (a new theme) a free one is generated, so it never replaces another theme.
  const saveCustomTheme = useCallback((theme) => {
    const editable = theme.id && customThemes[theme.id];
    const themeData = {
      id: editable ? theme.id : uniqueThemeId(theme.name, Object.keys(allThemes)),
      name: theme.name,
      builtIn: false,
      variables: theme.variables,
      background: themeBackground(theme),
      base: theme.base,
    };
    saveCustomThemeToDisk(themeData);
    setCustomThemes(prev => ({ ...prev, [themeData.id]: themeData }));
    return themeData;
  }, [allThemes, customThemes]);

  const deleteCustomTheme = useCallback((themeId) => {
    if (BUILTIN_THEMES[themeId]) return false; // Can't delete built-in
    deleteCustomThemeFromDisk(themeId);
    setCustomThemes(prev => {
      const copy = { ...prev };
      delete copy[themeId];
      return copy;
    });
    if (activeThemeId === themeId) {
      setActiveThemeId(DEFAULT_THEME_ID);
    }
    return true;
  }, [activeThemeId]);

  const exportTheme = useCallback((themeId) => {
    const theme = allThemes[themeId];
    if (!theme) return null;
    // The background goes with it, a picture from the computer included.
    return JSON.stringify({ id: theme.id, name: theme.name, variables: theme.variables, background: themeBackground(theme), base: theme.base }, null, 2);
  }, [allThemes]);

  // Never replaces an existing theme: an identical one is reused, anything else is added
  // with a free id (and a free name if it clashes). Throws with a readable message if invalid.
  // Returns { status: 'existing' | 'imported', theme, renamed }.
  const importTheme = useCallback((jsonString) => {
    const plan = planThemeImport(parseThemeFile(jsonString), allThemes);
    if (plan.status === 'imported') {
      saveCustomThemeToDisk(plan.theme);
      setCustomThemes(prev => ({ ...prev, [plan.theme.id]: plan.theme }));
    }
    return plan;
  }, [allThemes]);

  const getThemeList = useCallback(() => {
    return Object.values(allThemes).map(t => ({
      id: t.id,
      name: t.name,
      builtIn: !!t.builtIn,
    }));
  }, [allThemes]);

  const getTheme = useCallback((id) => {
    return allThemes[id] || null;
  }, [allThemes]);

  const contextValue = useMemo(() => ({
    activeThemeId,
    switchTheme,
    previewTheme,
    cancelPreview,
    saveCustomTheme,
    deleteCustomTheme,
    exportTheme,
    importTheme,
    getThemeList,
    getTheme,
  }), [
    activeThemeId,
    switchTheme,
    previewTheme,
    cancelPreview,
    saveCustomTheme,
    deleteCustomTheme,
    exportTheme,
    importTheme,
    getThemeList,
    getTheme,
  ]);

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
