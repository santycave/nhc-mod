import { useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Popup from "../../components/Popup.jsx";
import { t, useT } from "../../i18n/index.js";
import KitManagerPopup from "./KitManagerPopup.jsx";

// Settings > Player > Kits: opens the manager, also outside rooms (to manage saved kits).
// room: the current room, if any. The manager opens over the whole window, not inside the
// settings dialog.
export default function KitsLauncher({ room = null }) {
  useT();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const props = useMemo(() => ({ room }), [room]);

  return (
    <div className="label-input" style={{ flexDirection: "column", gap: "8px", padding: "8px" }}>
      <label style={{ fontWeight: "bold" }}>{t("Kits")}</label>
      <span style={{ color: "var(--text-secondary)", fontSize: "12px", textAlign: "center", whiteSpace: "normal" }}>
        {t("Save team kits, share them as /colors commands and put them on a team in your rooms (also with /kits).")}
      </span>
      <button type="button" onClick={() => setOpen(true)}>{t("Manage kits")}</button>
      {open && createPortal(
        <Popup PopupComponent={KitManagerPopup} popupComponentProps={props} closePopup={close} />,
        document.body,
      )}
    </div>
  );
}
