// A video behind the menus: muted, looping, paused when nobody can see it.
// `src` is an http(s) address or, in the desktop app, the path of a file on this computer.
const ID = "hbclient-bg-video";
let current = "";
let timer = null;
let objectUrl = null;

// A local file is read into a blob: URL, which works whatever the page's own address is.
function playableUrl(src) {
  if (/^https?:/i.test(src)) return src;
  try {
    const bytes = window.require("fs").readFileSync(src);
    const type = /\.webm$/i.test(src) ? "video/webm" : /\.ogv$/i.test(src) ? "video/ogg" : "video/mp4";
    objectUrl = URL.createObjectURL(new Blob([bytes], { type }));
    return objectUrl;
  } catch {
    return ""; // moved or deleted, or not the desktop app: only the background color shows
  }
}

// Not while the tab is hidden, nor during a match with the room menu closed.
function sync() {
  const video = document.getElementById(ID);
  if (!video) return;
  const menu = document.querySelector(".room-view");
  const playing = document.querySelector(".game-view") && !menu?.checkVisibility();
  if (document.hidden || playing) video.pause();
  else if (video.paused) video.play().catch(() => {});
}

export function setVideoBackground(src, size) {
  let video = document.getElementById(ID);
  if (src !== current) {
    video?.remove();
    video = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    clearInterval(timer);
    document.getElementById(`${ID}-style`)?.remove();
    current = src;
    if (!src) return;
    video = document.createElement("video");
    Object.assign(video, { id: ID, muted: true, loop: true, autoplay: true, playsInline: true, src: playableUrl(src) });
    video.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none";
    document.body.prepend(video);
    // The color goes on html only, so body does not paint over the video
    const style = document.createElement("style");
    style.id = `${ID}-style`;
    style.textContent = "html { background: var(--bg-body-color) !important; } body { background: transparent !important; }";
    document.head.append(style);
    timer = setInterval(sync, 500);
  }
  if (video) video.style.objectFit = size === "contain" ? "contain" : "cover";
}
