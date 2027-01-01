import defaultRenderer from './renderer.js';
import typing from '../../assets/images/typing.png';
import { loadImage } from "../../utils/loadImage.js";
import { resolveAvatarUrl } from "../avatar/avatarStore.js";
import { drawScene3D, getDiscColor, getDiscTexture, getPlayerAvatarUrl, getView3D } from "../plugins/clientPlugins.js";
import { getFieldSettings } from "./fieldAssets.js";
import { loadFieldAssets } from "./fieldAssetsLoader.js";
import { resolveHudLayout } from "./hudLayout.js";
import { effectiveFpsLimit } from "../../utils/refreshRate.js";
import { currentMonitorRefreshRate } from "../../hooks/useMonitorRefreshRate.js";

// Player renderer settings copied onto every new renderer (rooms and replays).
const RENDERER_OPTIONS = ["webGPU", "discLineWidth", "generalLineWidth", "resolutionScale", "showTeamColors", "showAvatars", "showChatIndicators", "showFPS", "showInputLag", "showNetGraph", "showPacketLoss", "maxZoom", "displayMode", "resolution", "playerAvatarTexturePath"];

// Builds the default renderer with the player's settings and zoom applied.
// It is not initialized: hand it to room.setRenderer(), or set .room and call initialize().
// Resolves to null if isCancelled() turns true while the images load.
// The field background pictures come from the player's field settings (Settings > Video), or
// from `field` when given.
// hud: the player's HUD layout (player.hud, see hudLayout.js); without it, the classic one.
export async function createGameRenderer(API, canvas, settings, { isCancelled, field, hud, ...params } = {}) {
  const [typingImg, fieldAssets] = await Promise.all([
    loadImage(typing),
    // Read the settings after a tick: App publishes them in an effect, which runs after the effects
    // of the page creating this renderer when both mount at once.
    Promise.resolve().then(() => loadFieldAssets(field ?? getFieldSettings())),
  ]);
  if (isCancelled?.()) return null;
  const rendererObj = new defaultRenderer(API, {
    canvas,
    paintGame: true,
    images: { ...fieldAssets.images, typing: typingImg },
    fieldScales: fieldAssets.scales,
    ...params,
  });
  for (const option of RENDERER_OPTIONS) rendererObj[option] = settings[option];
  // The monitor's refresh rate by default (Settings > Display > FPS limit); Game keeps it current.
  rendererObj.targetFPS = effectiveFpsLimit(settings, currentMonitorRefreshRate().hz);
  rendererObj.setHudLayout(resolveHudLayout(hud, settings));
  // The settings keep a reference to the stored avatar; the renderer needs a URL it can load.
  rendererObj.playerAvatarTexturePath = await resolveAvatarUrl(settings.playerAvatarTexturePath);
  if (isCancelled?.()) return null;
  // Pictures that client plugins give to other players (app.setPlayerAvatar).
  rendererObj.playerAvatarProvider = getPlayerAvatarUrl;
  // Colors that client plugins give to discs on this screen only (app.setDiscColor).
  rendererObj.discColorProvider = getDiscColor;
  // 3D that client plugins turn on and draw (app.setView3D, app.add3D).
  rendererObj.view3DProvider = getView3D;
  rendererObj.scene3DProvider = drawScene3D;
  rendererObj.discTextureProvider = getDiscTexture;
  rendererObj.setZoom(canvas.width / 2, canvas.height / 2, settings.zoomCoeff);
  return rendererObj;
}
