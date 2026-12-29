// Camera zoom levels, as the 1-7 keys select them.
export const ZOOM_LEVELS = {
  1: 1.0,
  2: 1.25,
  3: 1.5,
  4: 1.75,
  5: 2,
  6: 2.25,
  7: 2.5,
};

const MIN_ZOOM = ZOOM_LEVELS[1];
const MAX_ZOOM = ZOOM_LEVELS[7];
// Lowest value the wheel can store; the renderer already stops zooming out once the field fits.
const MIN_STORED_ZOOM = 0.1;

// The zoom limit the player can choose (Settings > Game view).
export const DEFAULT_MAX_ZOOM = MAX_ZOOM;
export const MAX_ZOOM_SETTING = { min: MIN_ZOOM, max: 10, step: 0.25 };

// Keeps any zoom (wheel, keys or a saved profile) within a usable range. maxZoom: the player's limit.
export function clampZoom(zoom, maxZoom = DEFAULT_MAX_ZOOM) {
  const limit = Number.isFinite(maxZoom)
    ? Math.min(MAX_ZOOM_SETTING.max, Math.max(MAX_ZOOM_SETTING.min, maxZoom))
    : DEFAULT_MAX_ZOOM;
  if (!Number.isFinite(zoom)) return MIN_ZOOM;
  return Math.min(limit, Math.max(MIN_STORED_ZOOM, zoom));
}

// The level (1-7) whose zoom is closest to `zoom`.
export function nearestZoomLevel(zoom) {
  let best = 1;
  for (const [level, value] of Object.entries(ZOOM_LEVELS)) {
    if (Math.abs(value - zoom) < Math.abs(ZOOM_LEVELS[best] - zoom)) best = Number(level);
  }
  return best;
}

// Zoom while pinching: scales the zoom the pinch started with by how much the fingers spread.
export function pinchZoom(startZoom, startDistance, distance) {
  if (!(startDistance > 0) || !(distance > 0)) return startZoom;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, startZoom * (distance / startDistance)));
}

// The level the two-view button switches to: viewA, unless the camera is already there.
export function nextViewLevel(currentZoom, viewA, viewB) {
  return nearestZoomLevel(currentZoom) === viewA ? viewB : viewA;
}
