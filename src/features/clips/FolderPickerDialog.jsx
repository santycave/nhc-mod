import { useEffect, useMemo, useState } from "react";
import Popup from "../../components/Popup.jsx";
import InputDialog from "../../components/InputDialog.jsx";
import { createFolderBrowser } from "./folderBrowser.js";
import { getNodeModules } from "./clipFiles.js";
import { folderError } from "./folderErrors.js";
import { t, useT } from "../../i18n/index.js";
import "../../assets/css/clips.css";

function placeName(place) {
  switch (place.id) {
    case "home": return t("Home");
    case "desktop": return t("Desktop");
    case "documents": return t("Documents");
    case "videos": return t("Videos");
    case "downloads": return t("Downloads");
    case "root": return "/";
    default: return place.path; // a drive: "D:\"
  }
}

// The nearest folder of `dir` (or above it) that can be listed, else the first place.
function startFolder(browser, dir, places) {
  let current = typeof dir === "string" && dir ? dir : null;
  while (current) {
    const listing = browser.list(current);
    if (!listing.error) return listing;
    current = listing.parent;
  }
  return browser.list(places[0]?.path ?? "/");
}

// Picks a folder of the computer inside the app (the system's folder dialog could crash it), laid
// out like HaxBall's stadium picker: places on the left, the folders of the current one in the
// middle. Double click (or Enter) opens a folder; Select uses the highlighted folder, or the open
// one when none is. onSelect(path) gets a folder clips can be saved in.
export default function FolderPickerDialog({ title, initialPath, onSelect, onClose }) {
  useT();
  const node = useMemo(() => getNodeModules(), []);
  const browser = useMemo(() => (node ? createFolderBrowser(node) : null), [node]);
  const localPlaces = useMemo(() => browser?.places() ?? [], [browser]);
  // The other drives (Windows) are added once they answered.
  const [drives, setDrives] = useState([]);
  useEffect(() => {
    let mounted = true;
    browser?.drives().then((list) => {
      if (mounted) setDrives(list);
    }, () => {});
    return () => {
      mounted = false;
    };
  }, [browser]);
  const places = useMemo(
    () => [...localPlaces, ...drives.filter((drive) => !localPlaces.some((place) => place.path === drive.path))],
    [localPlaces, drives],
  );
  const [listing, setListing] = useState(() => (browser ? startFolder(browser, initialPath, localPlaces) : null));
  const [typed, setTyped] = useState(listing?.path ?? "");
  const [highlighted, setHighlighted] = useState(null);
  const [error, setError] = useState(null);
  const [naming, setNaming] = useState(false);

  useEffect(() => {
    setTyped(listing?.path ?? "");
    setHighlighted(null);
  }, [listing?.path]);

  if (!browser) {
    return (
      <div className="dialog basic-dialog">
        <h1>{title}</h1>
        <p>{t("Folders can only be chosen in the desktop app.")}</p>
        <button onClick={onClose}>{t("Close")}</button>
      </div>
    );
  }

  const open = (dir) => {
    const next = browser.list(dir);
    if (next.error) {
      setError(folderError(next.error));
      return;
    }
    setError(null);
    setListing(next);
  };

  const target = highlighted ?? listing?.path ?? null;
  const select = () => {
    const result = browser.check(target);
    if (!result.ok) {
      setError(folderError(result.error));
      return;
    }
    onSelect(result.path);
  };

  const createFolder = (name) => {
    setNaming(false);
    if (name == null) return;
    const result = browser.create(listing.path, name);
    if (!result.ok) {
      setError(folderError(result.error));
      return;
    }
    open(result.path);
  };

  return (
    <div className="dialog pick-stadium-view folder-picker-view">
      <h1>{title}</h1>
      <div className="folder-picker-path">
        <button
          type="button"
          disabled={!listing?.parent}
          onClick={() => open(listing.parent)}
          title={t("Up one folder")}
          data-hook="up"
        >
          <i className="icon-up-dir" />
        </button>
        <input
          type="text"
          value={typed}
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation(); // keep game keys from firing while typing
            if (e.key === "Enter") open(typed.trim());
          }}
          title={t("Write a path and press Enter to go there")}
        />
      </div>
      <div className="splitter">
        <div className="list folder-picker-places thin-scrollbar" data-hook="places">
          {places.map((place) => (
            <div
              key={place.path}
              className={`elem${listing?.path === place.path ? " selected" : ""}`}
              title={place.path}
              onClick={() => open(place.path)}
            >
              {placeName(place)}
            </div>
          ))}
        </div>
        <div
          className="list folder-picker-folders thin-scrollbar"
          data-hook="folders"
          tabIndex={0}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && highlighted) open(highlighted);
            if (e.key === "Backspace" && listing?.parent) open(listing.parent);
          }}
        >
          {listing?.folders.map((folder) => (
            <div
              key={folder.path}
              className={`elem${highlighted === folder.path ? " selected" : ""}`}
              title={folder.path}
              onClick={() => setHighlighted(highlighted === folder.path ? null : folder.path)}
              onDoubleClick={() => open(folder.path)}
            >
              <i className="icon-right-dir" />{folder.name}
            </div>
          ))}
          {listing && listing.folders.length === 0 && <div className="folder-picker-empty">{t("No folders here.")}</div>}
        </div>
        <div className="buttons">
          <button disabled={!highlighted} onClick={() => open(highlighted)} data-hook="open">{t("Open")}</button>
          <button onClick={() => setNaming(true)} data-hook="new-folder">{t("New folder")}</button>
          <div className="spacer" />
          <button onClick={select} data-hook="select">{t("Select")}</button>
          <button onClick={onClose} data-hook="cancel">{t("Cancel")}</button>
        </div>
      </div>
      <p className="folder-picker-target" title={target ?? ""}>
        {t("Clips will be saved in: {folder}", { folder: target ?? "" })}
      </p>
      {error && <p className="folder-picker-error">{error}</p>}
      <Popup
        PopupComponent={naming ? InputDialog : null}
        popupComponentProps={{
          title: t("New folder"),
          message: t("Name of the folder to create in {folder}:", { folder: listing?.path ?? "" }),
          placeholder: t("NHCmod Clips"),
          submitText: t("Create"),
          onSubmit: createFolder,
          onCancel: () => setNaming(false),
        }}
        closePopup={() => setNaming(false)}
      />
    </div>
  );
}
