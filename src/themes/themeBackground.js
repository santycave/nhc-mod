// The page background of a theme (behind the menus), saved with the theme:
//   theme.background = { type, url, data, size }
//   type: "default" (HaxBall's picture), "none" (only the background color), "url" (an online
//         picture, `url`) or "file" (a picture from the player's computer, kept in the theme
//         itself as a data: URL in `data`, so it is exported and imported with it)
//   size: "cover" (fills the window), "contain" (whole picture, fit in) or "tile" (repeated)
// It becomes the CSS variables --bg-body-image, --bg-body-size and --bg-body-repeat. Themes saved
// before had only --bg-body-image in their variables: it is read back as one of the types.

export const BACKGROUND_TYPES = ["default", "none", "url", "file", "video", "theme"];
export const BACKGROUND_SIZES = ["cover", "contain", "tile"];

// Pictures from the computer bigger than this are shrunk before they are kept in the theme.
export const MAX_BACKGROUND_BYTES = 4 * 1024 * 1024;
export const MAX_BACKGROUND_SIDE = 2560;

const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

export function isImageDataUrl(value) {
  return typeof value === "string" && DATA_IMAGE.test(value);
}

// An online picture: http(s) only.
export function isOnlineImageUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

// A video: an http(s) address, or the full path of a video file on this computer.
export function isVideoSource(value) {
  return isOnlineImageUrl(value) || (typeof value === "string" && /^([A-Za-z]:[\\/]|\/).*\.(mp4|webm|ogv)$/i.test(value));
}

// The url("...") of a CSS value, or null.
function cssUrlOf(value) {
  const match = /^\s*url\(\s*(['"]?)(.*?)\1\s*\)\s*$/i.exec(String(value ?? ""));
  return match ? match[2] : null;
}

// A complete background, whatever was saved (or hand-edited). Without `background`, the old
// --bg-body-image variable tells which one it is.
export function themeBackground(theme) {
  const raw = theme?.background;
  if (raw && typeof raw === "object" && BACKGROUND_TYPES.includes(raw.type)) {
    const size = BACKGROUND_SIZES.includes(raw.size) ? raw.size : "cover";
    const url = typeof raw.url === "string" ? raw.url.trim() : "";
    const data = isImageDataUrl(raw.data) ? raw.data : null;
    if (raw.type === "url" && !isOnlineImageUrl(url)) return { type: "none", url, data: null, size };
    if (raw.type === "file" && !data) return { type: "none", url: "", data: null, size };
    if (raw.type === "video") return { type: isVideoSource(url) ? "video" : "none", url, data: null, size };
    return { type: raw.type, url: raw.type === "url" ? url : "", data: raw.type === "file" ? data : null, size };
  }
  const legacy = theme?.variables?.["--bg-body-image"];
  const legacyUrl = cssUrlOf(legacy);
  if (legacyUrl == null) {
    return { type: legacy == null ? "default" : "none", url: "", data: null, size: "cover" };
  }
  if (/images\/bg\.png$/.test(legacyUrl) || /\/bg(-[\w-]+)?\.png$/.test(legacyUrl)) return { type: "default", url: "", data: null, size: "cover" };
  if (isOnlineImageUrl(legacyUrl)) return { type: "url", url: legacyUrl, data: null, size: "cover" };
  if (isImageDataUrl(legacyUrl)) return { type: "file", url: "", data: legacyUrl, size: "cover" };
  return { type: "none", url: "", data: null, size: "cover" };
}

export const sameBackground = (a, b) =>
  a.type === b.type && a.size === b.size && a.url === b.url && a.data === b.data;

const quote = (url) => `url("${String(url).replace(/["\\\n\r]/g, (c) => encodeURIComponent(c))}")`;

// The CSS variables of a background. defaultImageUrl: HaxBall's picture (bundled, so its URL is
// only known at runtime); fileUrl(data): a short URL for a picture from the computer (a blob: URL
// in the app), the data: URL itself when not given.
export function backgroundVariables(background, { defaultImageUrl, themeImageUrl, fileUrl = (data) => data } = {}) {
  const bg = themeBackground({ background });
  let image = "none";
  if (bg.type === "default" && defaultImageUrl) image = quote(defaultImageUrl);
  else if (bg.type === "theme" && themeImageUrl) image = quote(themeImageUrl);
  else if (bg.type === "url") image = quote(bg.url);
  else if (bg.type === "file") image = quote(fileUrl(bg.data));
  return {
    "--bg-body-image": image,
    "--bg-body-size": bg.size === "tile" ? "auto" : bg.size,
    "--bg-body-repeat": bg.size === "tile" ? "repeat" : "no-repeat",
  };
}

// The new size of a w x h picture so its longest side is at most `max` (the same when it fits).
export function fitSize(width, height, max = MAX_BACKGROUND_SIDE) {
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}
