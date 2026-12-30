import FlagSelector from "./MiscComponents/FlagSelector.jsx";
import AuthSetter from "./MiscComponents/AuthSetter.jsx";
import AvatarSelector from "./MiscComponents/AvatarSelector.jsx";
import { resolveAvatarUrl, saveAvatar } from "../../features/avatar/avatarStore.js";
import { emit } from "../../features/plugins/clientPlugins.js";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import { t, useT } from "../../i18n/index.js";

export default function AccountContent({ player, setPlayerField, roomRef }) {
  useT();
  const { profiles } = usePlayerData();
  const selectedFlag = (flag) => {
    setPlayerField("geo", { ...player.geo, flag });
  };

  // The previous picture is deleted once no profile uses it (PlayerDataProvider).
  const selectedAvatar = async (file) => {
    const ref = file ? await saveAvatar(file) : null;
    const url = await resolveAvatarUrl(ref);
    setPlayerField("renderer", { ...player.renderer, playerAvatarTexturePath: ref });
    if (roomRef?.renderer) roomRef.renderer.playerAvatarTexturePath = url;
    emit("avatarChanged", { avatar: ref });
  };

  return (
    <div className="section selected account-settings">
      <div className="settings-group-title">{t("Profile and auth")}</div>
      <AuthSetter inRoom={!!roomRef} />
      <div className="settings-group-title">{t("Country")}</div>
      <FlagSelector key={`flag-${profiles.currentId}`} onSelect={selectedFlag} />
      <div className="settings-group-title">{t("Avatar")}</div>
      <AvatarSelector onSelect={selectedAvatar} selected={player.renderer.playerAvatarTexturePath || null} />
    </div>
  );
}
