/**
 * Built-in theme definitions.
 * Each theme provides the full set of CSS variable values.
 * Hover/active variants are included explicitly for built-in themes
 * to ensure pixel-perfect fidelity.
 */

export const BUILTIN_THEMES = {
  default: {
    id: 'default',
    name: 'Default',
    // Which extra rules it has (default.css). Copies of it keep them.
    base: 'default',
    builtIn: true,
    background: { type: 'theme', size: 'cover' },
    variables: {
      '--bg-primary': '#000000',
      '--bg-primary-rgb': '0, 0, 0',
      '--bg-secondary': '#0c0c0c',
      '--bg-body': '#000000',
      '--bg-body-color': '#000000',
      '--bg-hover': '#1c1c1c',
      '--bg-selected': '#202020',
      '--bg-odd-row': '#080808',
      '--bg-header': '#000000',
      '--bg-restricted': '#171717',
      '--bg-player-hover': '#171717',
      '--bg-game-bar': '#000000',
      '--btn-primary': '#0c0c0c',
      '--btn-primary-hover': '#1c1c1c',
      '--btn-primary-active': '#262626',
      '--btn-disabled': '#202020',
      '--btn-info': '#0c0c0c',
      '--btn-info-hover': '#1c1c1c',
      '--btn-info-active': '#262626',
      '--btn-danger': '#8f3030',
      '--btn-danger-hover': '#ad3b3b',
      '--btn-danger-active': '#702626',
      '--btn-success': '#286b49',
      '--btn-success-hover': '#32845a',
      '--btn-success-active': '#20563a',
      '--btn-cancel': '#8f3030',
      '--btn-cancel-hover': '#ad3b3b',
      '--btn-cancel-active': '#702626',
      '--text-primary': '#f5f5f5',
      '--text-secondary': '#a0a0a0',
      '--text-link': '#6c6cd7',
      '--text-admin': '#f2c14e',
      '--text-notice': '#83cda3',
      '--text-muted': '#777777',
      '--text-rec-active': '#ff6b6b',
      '--theme-radius': '4px',
      '--theme-font': "'Noto Sans', 'Segoe UI', sans-serif",
      '--text-dark': '#000000',
      '--team-red': '#e56e56',
      '--team-blue': '#5689e5',
      '--team-red-text': '#ff9292',
      '--team-blue-text': '#a9c1ff',
      '--border-accent': '#6c6cd7',
      '--border-input-focus': '#6c6cd7',
      '--separator-color': '#292929',
      '--scrollbar-thumb': '#303030',
      '--scrollbar-thumb-hover': '#454545',
      '--scrollbar-alt': '#555555',
      '--slider-thumb': '#6c6cd7',
      '--slider-track': 'rgba(255, 255, 255, .22)',
      '--sound-slider-bar': '#777777',
      '--sound-slider-bar-hover': '#b5b5b5',
      '--autocomplete-bg': '#101010',
      '--autocomplete-hover': '#242424',
      '--autocomplete-selected': '#303030',
      '--timebar-bg': '#1b1b1b',
      '--timebar-progress': '#555555',
      '--timebar-marker': '#f0f0f0',
      '--game-popup-overlay': 'rgba(0, 0, 0, .72)',
      '--overlay-dark': 'rgba(0, 0, 0, .78)',
      '--theme-blur': '0px'
    }
  },

  classic: {
    id: 'classic',
    name: 'Classic',
    builtIn: true,
    // The page background behind the menus (themeBackground.js): HaxBall's own picture.
    background: { type: 'default', size: 'tile' },
    variables: {
      '--bg-primary': '#1a2125',
      '--bg-primary-rgb': '26, 33, 37',
      '--bg-secondary': '#111619',
      '--bg-body': '#73885c',
      '--bg-body-color': '#939e7f',
      '--bg-hover': '#2f3c43',
      '--bg-selected': '#3a4952',
      '--bg-odd-row': '#222c31',
      '--bg-header': '#000',
      '--bg-restricted': '#2e343c',
      '--bg-player-hover': '#1b2328',
      '--btn-primary': '#244967',
      '--btn-primary-hover': '#2f5e85',
      '--btn-primary-active': '#193449',
      '--btn-disabled': '#3e3e3e',
      '--btn-danger': '#c13535',
      '--btn-danger-hover': '#cf5050',
      '--btn-danger-active': '#a12c2c',
      '--btn-success': '#3a9933',
      '--btn-success-hover': '#46b83d',
      '--btn-success-active': '#2e7a29',
      '--btn-cancel': '#db2a2a',
      '--btn-cancel-hover': '#e14d4d',
      '--btn-cancel-active': '#bc2020',
      '--btn-info': '#4444dd',
      '--btn-info-hover': '#6767e3',
      '--btn-info-active': '#2626d2',
      '--text-primary': '#fff',
      '--text-secondary': '#bfbfbf',
      '--text-link': '#ffe7cc',
      '--text-admin': '#ffdb72',
      '--text-notice': '#8ed2ab',
      '--text-muted': '#888',
      '--text-rec-active': '#d33',
      '--text-dark': '#000',
      '--team-red': '#e56e56',
      '--team-blue': '#5689e5',
      '--team-red-text': '#ff8686',
      '--team-blue-text': '#b7b7ff',
      '--border-accent': '#c13535',
      '--border-input-focus': '#244967',
      '--separator-color': 'gray',
      '--scrollbar-thumb': '#445661',
      '--scrollbar-thumb-hover': '#59717f',
      '--scrollbar-alt': '#708b9b',
      '--slider-thumb': '#389cdb',
      '--slider-track': 'rgba(255, 255, 255, .3)',
      '--sound-slider-bar': '#cad4da',
      '--sound-slider-bar-hover': '#f7f9f9',
      '--autocomplete-bg': '#fff',
      '--autocomplete-hover': '#d1e2fe',
      '--autocomplete-selected': '#b3c6ff',
      '--timebar-bg': '#393737',
      '--timebar-progress': '#5c5c5c',
      '--timebar-marker': '#cecece',
      '--game-popup-overlay': 'rgba(115, 136, 92, .5)',
      '--overlay-dark': 'rgba(0, 0, 0, .7)',
      '--theme-blur': '0px',
      '--bg-game-bar': '#1a2125'
    }
  }
};

export const DEFAULT_THEME_ID = 'default';

/** Get a built-in theme by its ID */
export function getBuiltInTheme(id) {
  return BUILTIN_THEMES[id] || null;
}

/** Get all built-in theme IDs and names */
export function getBuiltInThemeList() {
  return Object.values(BUILTIN_THEMES).map(t => ({ id: t.id, name: t.name }));
}
