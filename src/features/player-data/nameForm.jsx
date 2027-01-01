import React, { useEffect, useState } from 'react';
import { usePlayerData } from '../../hooks/usePlayerData';
import { useNavigate } from "react-router-dom";
import { t, useT } from "../../i18n/index.js";
import Popup from "../../components/Popup.jsx";
import ConfirmDialog from "../../components/ConfirmDialog.jsx";
import ProfilesDialog from "../profiles/ProfilesDialog.jsx";
import "../../assets/css/profiles.css";
// With onClose it is a modal (Change Nick in the room list); without it, the first screen.
export default function NameForm({ onClose }) {
  useT();
  const { player, setPlayerField, profiles, profileActions } = usePlayerData();
  const [name, setName] = useState(player.name || '');
  const [showProfiles, setShowProfiles] = useState(false);
  const [switchError, setSwitchError] = useState(null);
  const navigate = useNavigate();

  // Another profile was picked: show its nick.
  useEffect(() => {
    setName(player.name || '');
  }, [player.name]);

  const handleSubmit = e => {
    e.preventDefault();
    setPlayerField('name', name);
    if (onClose) onClose();
    else navigate("/RoomList");
  };

  const switchProfile = (e) => {
    try {
      profileActions.switchTo(e.target.value);
    } catch (err) {
      console.error("Could not switch profiles", err);
      setSwitchError(err?.message ?? String(err));
    }
  };

  return (
    <div className="choose-nickname-view">
      <div className="dialog">
        <h1>{t("Choose nickname")}</h1>
        {profiles.list.length > 0 && (
          <div className="label-input profile-pick">
            <label>{t("Profile:")}</label>
            <select value={profiles.currentId ?? ""} onChange={switchProfile} data-hook="profile">
              {profiles.list.map((profile) => (
                <option key={profile.id} value={profile.id}>{profile.name}</option>
              ))}
            </select>
            <button onClick={() => setShowProfiles(true)} title={t("Manage profiles")} data-hook="profiles">
              <i className="icon-menu" />
            </button>
          </div>
        )}
        <div className="label-input">
          <label>{t("Nick:")}</label>
          <input
            data-hook="input"
            type="text"
            maxLength="25"
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </div>
        {onClose ? (
          <div className="confirm-buttons">
            <button onClick={onClose}>{t("Cancel")}</button>
            <button data-hook="ok" onClick={handleSubmit}>{t("Ok")}</button>
          </div>
        ) : (
          <button data-hook="ok" onClick={handleSubmit}>{t("Ok")}</button>
        )}
      </div>
      <Popup
        PopupComponent={showProfiles ? ProfilesDialog : null}
        closePopup={() => setShowProfiles(false)}
      />
      {switchError && (
        <ConfirmDialog
          title={t("Could not switch profiles")}
          message={switchError}
          buttons={[{ label: t("Ok"), onClick: () => setSwitchError(null) }]}
          onDismiss={() => setSwitchError(null)}
        />
      )}
    </div>
  );
}
