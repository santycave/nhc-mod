import { useState, useRef, useEffect, useMemo, memo, useCallback } from "react";
import PerfectScrollbar from "perfect-scrollbar";
import { getRooms } from "./rooms.service.js";
import { useNavigate } from "react-router-dom";
import SettingsPopup from "../../components/SettingsPopup.jsx";
import Popup from "../../components/Popup.jsx";
import InputDialog from "../../components/InputDialog.jsx";
import ConfirmDialog from "../../components/ConfirmDialog.jsx";
import ProfilesDialog from "../profiles/ProfilesDialog.jsx";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import { setPendingReplay } from "../replay/replayStore.js";
import {
  DISTANCE_LIMITS, defaultDescending, filterAndSortRooms, hasActiveFilters, roomInfoOf, roomListTotals, showsRooms,
  sortColumn,
} from "./roomListView.js";
import {
  formatVisitTime, getFavoritesStore, getRecentStore, isFavorite, matchSavedRoom, toggleFavorite, updateFavoriteIds,
  useSavedRooms,
} from "./savedRooms.js";
import { autoJoinMode, normalizeAutoJoin } from "./autoJoin.js";
import CountryFilter from "./components/CountryFilter.jsx";
import PluginButtons from "../plugins/PluginButtons.jsx";
import { emit as emitClientEvent } from "../plugins/clientPlugins.js";
import { t, useT } from "../../i18n/index.js";
import ClipsDialog from "../clips/ClipsDialog.jsx";
import { getClipStore } from "../clips/clipFiles.js";
import "../../assets/css/flags.css";
import "../../assets/css/roomList.css";

// The lists the room list can show: every room, the favorites, the last rooms visited.
const VIEWS = ["all", "favorites", "recent"];

const nameCollator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

// A row of the list. room: the room as the room list has it now (null when it is not listed);
// entry: the saved favorite or visit it comes from; info: what joining it passes on (roomInfo).
function liveRow(room, key = room.id, entry = null) {
  return {
    key,
    id: room.id,
    room,
    entry,
    info: roomInfoOf(room),
    name: room.data.name,
    flag: String(room.data.flag ?? "").toLowerCase(),
    players: room.data.players,
    maxPlayers: room.data.maxPlayers,
    password: !!room.data.password,
    dist: room.dist,
    offline: false,
    at: entry?.at ?? null,
  };
}

function savedRow(entry, rooms, prefix) {
  const key = `${prefix}:${entry.id}:${entry.name}`;
  const room = matchSavedRoom(entry, rooms);
  if (room) return liveRow(room, key, entry);
  return {
    key,
    id: entry.id,
    room: null,
    entry,
    info: { id: entry.id, name: entry.name, maxPlayers: entry.maxPlayers, players: null, password: entry.password, flag: entry.flag || null },
    name: entry.name,
    flag: entry.flag,
    players: null,
    maxPlayers: entry.maxPlayers,
    password: !!entry.password,
    dist: null,
    offline: true,
    at: entry.at ?? null,
  };
}

const stop = (e) => e.stopPropagation();

const RoomListItem = memo(({ row, view, favorite, isSelected, onClick, onDoubleClick, onToggleFavorite, onRemoveVisit }) => {
  useT();
  const click = useCallback(() => onClick(row.key), [onClick, row.key]);
  const doubleClick = useCallback(() => onDoubleClick(row.key), [onDoubleClick, row.key]);

  return (
    <tr
      onClick={click}
      onDoubleClick={doubleClick}
      className={`${isSelected ? "selected" : ""}${row.offline ? " offline" : ""}`}
    >
      <td>
        <div className="room-name">
          <i
            className={`room-fav icon-star${favorite ? " on" : "-empty"}`}
            title={favorite ? t("Remove from favorites") : t("Add to favorites")}
            onClick={(e) => { stop(e); onToggleFavorite(row); }}
            onDoubleClick={stop}
          />
          {row.password && <i className="room-lock icon-lock" title={t("Password")} />}
          <span data-hook="name">{row.name}</span>
          {view === "recent" && (
            <i
              className="room-remove icon-cancel"
              title={t("Remove from history")}
              onClick={(e) => { stop(e); onRemoveVisit(row.entry); }}
              onDoubleClick={stop}
            />
          )}
        </div>
      </td>
      <td data-hook="players">
        {row.offline ? <span className="room-offline">{t("offline")}</span> : `${row.players}/${row.maxPlayers}`}
      </td>
      <td>
        {row.flag ? <div data-hook="flag" className={`flagico f-${row.flag}`}></div> : null}
        {view === "recent"
          ? <span data-hook="when" title={row.at ? new Date(row.at).toLocaleString() : undefined}>{row.at ? formatVisitTime(row.at) : ""}</span>
          : <span data-hook="distance">{row.dist != null ? `${Math.round(row.dist)}km` : "–"}</span>}
      </td>
    </tr>
  );
});

function RoomList() {
  useT();
  const { player, setPlayerField } = usePlayerData();
  const [rooms, setRooms] = useState([]);
  const [searchTerm, setSearchTerm] = useState("");
  const containerRef = useRef(null);
  const psRef = useRef(null);
  const [roomSelected, setRoomSelected] = useState(null);
  const [popupComponent, setPopupComponent] = useState(null);
  const [popupProps, setPopupProps] = useState({});
  const [confirmClear, setConfirmClear] = useState(false);
  const navigate = useNavigate();
  const closePopup = useCallback(()=>{
    setPopupComponent(null);
    setPopupProps({});
  }, []);
  const isMountedRef = useRef(true);
  const favoritesStore = getFavoritesStore();
  const recentStore = getRecentStore();
  const favorites = useSavedRooms(favoritesStore);
  const recents = useSavedRooms(recentStore);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  /** Opens the InputDialog popup with a promise-based API */
  const promptUser = useCallback((dialogProps) => {
    return new Promise((resolve) => {
      setPopupProps({
        ...dialogProps,
        onSubmit: (value) => {
          setPopupComponent(null);
          setPopupProps({});
          resolve(value);
        },
        onCancel: () => {
          setPopupComponent(null);
          setPopupProps({});
          resolve(null);
        },
      });
      setPopupComponent(() => InputDialog);
    });
  }, []);

  const handleSearchChange = useCallback((e) => setSearchTerm(e.target.value), []);

  const listView = player.roomList;
  const view = VIEWS.includes(listView.view) ? listView.view : "all";
  const sortedBy = sortColumn(listView.sortBy);
  const setListView = useCallback((changes) => setPlayerField("roomList", { ...listView, ...changes }), [listView, setPlayerField]);
  const filteredRooms = useMemo(
    () => filterAndSortRooms(rooms, { ...listView, search: searchTerm }),
    [rooms, searchTerm, listView]
  );

  // The rows of the list being shown. The filters are for the whole list; the search is for all.
  const rows = useMemo(() => {
    if (view === "all") return filteredRooms.map((room) => liveRow(room));
    const term = searchTerm.trim().toLowerCase();
    const searched = (row) => !term || row.name.toLowerCase().includes(term);
    if (view === "favorites") {
      return favorites.map((entry) => savedRow(entry, rooms, "fav")).filter(searched)
        .sort((a, b) => Number(a.offline) - Number(b.offline) || nameCollator.compare(a.name, b.name));
    }
    return recents.map((entry) => savedRow(entry, rooms, "recent")).filter(searched);
  }, [view, filteredRooms, favorites, recents, rooms, searchTerm]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  // Clicking a column header sorts by it; clicking it again reverses the order.
  const sortBy = useCallback((column) => {
    const sameColumn = sortedBy === column;
    setListView({
      sortBy: column,
      descending: sameColumn ? !listView.descending : defaultDescending(column),
    });
  }, [listView, sortedBy, setListView]);
  const handleMaxDistanceChange = useCallback((e) => setListView({ maxDistance: Number(e.target.value) }), [setListView]);
  const header = (column, label) => view !== "all" ? <td>{label}</td> : (
    <td
      className={`sortable${sortedBy === column ? " sorted" : ""}`}
      onClick={() => sortBy(column)}
    >
      {label}
      {sortedBy === column && <span className="sort-arrow">{listView.descending ? "▼" : "▲"}</span>}
    </td>
  );
  // Haxball's "Show locked ✔" filters under the list: a click shows or hides those rooms.
  const boolFilter = (field, hook, label) => {
    const shown = showsRooms(listView[field]);
    return (
      <span className="bool" data-hook={hook} onClick={() => setListView({ [field]: !shown })}>
        {label} <i className={shown ? "icon-ok" : "icon-cancel"} />
      </span>
    );
  };

  const handleRowClick = useCallback((key) => setRoomSelected(key), [setRoomSelected]);

  const autoJoin = normalizeAutoJoin(player.autoJoin);
  // Opens the room (asking its password first); roomInfo goes on to the room view.
  const joinRow = useCallback(async (row) => {
    if (!row) return;
    let password = null;
    if (row.password) {
      password = await promptUser({
        title: t("Password required"),
        message: t("This room requires a password:"),
        placeholder: t("Enter password…"),
        inputType: "password",
        submitText: t("Join"),
      });
      if (password === null) return;
    }
    navigate(`/JoinRoom/${row.id}`, { state: { password, roomInfo: row.info, autoJoin: autoJoinMode(player.autoJoin) } });
  }, [navigate, promptUser, player.autoJoin]);

  const handleRowDoubleClick = useCallback(
    (key) => joinRow(rowsRef.current.find((row) => row.key === key)),
    [joinRow]
  );
  const handleJoinClick = useCallback(
    () => joinRow(rows.find((row) => row.key === roomSelected)),
    [joinRow, rows, roomSelected]
  );

  const handleToggleFavorite = useCallback((row) => {
    favoritesStore.set(toggleFavorite(favoritesStore.get(), row.room ?? row.entry));
  }, [favoritesStore]);
  const handleRemoveVisit = useCallback((entry) => {
    recentStore.set(recentStore.get().filter((visit) => visit.id !== entry.id));
  }, [recentStore]);
  const clearHistory = useCallback(() => {
    setConfirmClear(false);
    recentStore.set([]);
  }, [recentStore]);

  const handleJoinHidden = useCallback(async () => {
    const input = await promptUser({
      title: t("Join hidden room"),
      message: t("Enter the room link or ID:"),
      placeholder: "https://www.haxball.com/play?c=… or ID",
      submitText: t("Next"),
    });
    if (!input) return;
    const trimmed = input.trim();
    const idMatch = trimmed.match(/\?c=([^&]+)/);
    const passwordMatch = trimmed.match(/&p=([^&]+)/);
    const roomId = idMatch ? idMatch[1] : trimmed;
    if (!roomId) return;

    let password = null;
    if (passwordMatch && passwordMatch.length > 0 &&passwordMatch[1]) {
      password = await promptUser({
        title: t("Room password"),
        message: t("Enter password below.\nLeave empty if none."),
        placeholder: t("Password"),
        inputType: "password",
        submitText: t("Join"),
      });
    }

    navigate(`/JoinRoom/${roomId}`, { state: { password: password || null, autoJoin: autoJoinMode(player.autoJoin) } });
  }, [navigate, promptUser, player.autoJoin]);

  const showCreateRoom = useCallback(() => navigate("/CreateRoom"), [navigate]);
  const handleSettings = useCallback(() => {
    setPopupProps({});
    setPopupComponent(()=>SettingsPopup);
  }, []);
  const refresh = useCallback(() => {
    setRooms([]);
    if (player.geo) {
      getRooms(player.geo).then((data) => {
        if (isMountedRef.current) {
          setRooms(data);
          // Favorites that came back with another id are followed by their name.
          const favs = favoritesStore.get();
          const updated = updateFavoriteIds(favs, data);
          if (updated !== favs) favoritesStore.set(updated);
          emitClientEvent("roomListLoaded", { rooms: data });
        }
      });
    }
  }, [player.geo, favoritesStore]);
  const goToNameForm = useCallback(() => navigate('/'), [navigate]);
  const handleProfiles = useCallback(() => {
    setPopupProps({});
    setPopupComponent(() => ProfilesDialog);
  }, []);
  const [replayError, setReplayError] = useState(null);
  const closeReplayError = useCallback(() => setReplayError(null), []);
  const openReplay = useCallback(async (e) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = ""; // lets the same file be picked again
    if (!file) return;
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      window.API.Replay.readAll(data); // throws on files that are not version 3 replays
      setPendingReplay(file.name, data);
      navigate("/Replay");
    } catch (err) {
      if (isMountedRef.current) setReplayError(t("\"{file}\" is not a valid .hbr2 replay ({error}).", { file: file.name, error: err?.message ?? err }));
    }
  }, [navigate]);
  // Saved clips are files in a folder, so they can only be listed on desktop.
  const showClips = useCallback(() => {
    setPopupProps({});
    setPopupComponent(() => ClipsDialog);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (roomSelected && !rows.some((row) => row.key === roomSelected)) {
      setRoomSelected(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const ps = new PerfectScrollbar(container);
    psRef.current = ps;

    return () => {
      psRef.current = null;
      if (ps) {
        ps.destroy();
      }
    };
  }, []);

  useEffect(() => {
    psRef.current?.update();
  }, [rows]);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    psRef.current?.update();
  }, [searchTerm, listView]);

  useEffect(() => {
    if (!player.geo) {
      window.API.Utils.getGeo().then(geo => {
        setPlayerField('geo', geo);
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totals = useMemo(() => roomListTotals(rooms), [rooms]);
  const filtered = view === "all" && (hasActiveFilters(listView) || searchTerm.trim() !== "");
  const setAutoJoin = (changes) => setPlayerField("autoJoin", { ...autoJoin, ...changes });
  const emptyText = view === "favorites"
    ? (favorites.length ? t("No favorite matches the search.") : t("No favorite rooms yet. Mark rooms with the star."))
    : view === "recent"
      ? (recents.length ? t("No visited room matches the search.") : t("No rooms visited yet."))
      : rooms.length > 0 ? t("No rooms match the search or the filters.") : null;

  return (
    <div className="container flexRow">
      <div className="flexCol flexGrow">
        <div className="roomlist-view">
          <Popup
            PopupComponent={popupComponent}
            popupComponentProps={popupProps}
            closePopup={closePopup}
          />
          {replayError && (
            <ConfirmDialog
              title={t("Can't open replay")}
              message={replayError}
              buttons={[{ label: t("Ok"), onClick: closeReplayError }]}
              onDismiss={closeReplayError}
            />
          )}
          {confirmClear && (
            <ConfirmDialog
              title={t("Clear the history?")}
              message={t("The list of the rooms you visited is emptied.")}
              onDismiss={() => setConfirmClear(false)}
              buttons={[
                { label: t("Clear history"), onClick: clearHistory, className: "confirm-danger" },
                { label: t("Cancel"), onClick: () => setConfirmClear(false) },
              ]}
            />
          )}
          <div className="dialog">
            <div>
              <h1>{t("Room list")}</h1>
              <div className="room-search">
                <input
                  type="text"
                  placeholder={t("Search room...")}
                  value={searchTerm}
                  onChange={handleSearchChange}
                />
                <div className="distance-filter">
                  <select
                    value={listView.maxDistance}
                    className={listView.maxDistance > 0 ? "active" : ""}
                    onChange={handleMaxDistanceChange}
                    title={t("Maximum distance")}
                  >
                    {DISTANCE_LIMITS.map((km) => (
                      <option key={km} value={km}>{km ? t("Up to {km} km", { km }) : t("Any distance")}</option>
                    ))}
                  </select>
                  <i className="icon-down-dir" />
                </div>
                <CountryFilter
                  rooms={rooms}
                  selected={Array.isArray(listView.flags) ? listView.flags : []}
                  onChange={(flags) => setListView({ flags })}
                />
              </div>
            </div>
            <p>{t("Tip: Join rooms near you to reduce lag.")}</p>
            <div className="splitter">
              <div className="list">
                <div className="roomlist-tabs">
                  {VIEWS.map((name) => (
                    <button
                      key={name}
                      data-hook={`view-${name}`}
                      className={view === name ? "active" : ""}
                      onClick={() => setListView({ view: name })}
                    >
                      {name === "all" && t("All rooms")}
                      {name === "favorites" && <><i className="icon-star" />{t("Favorites ({count})", { count: favorites.length })}</>}
                      {name === "recent" && t("Recent ({count})", { count: recents.length })}
                    </button>
                  ))}
                  <div className="spacer" />
                  {view === "recent" && recents.length > 0 && (
                    <button className="roomlist-clear" onClick={() => setConfirmClear(true)}>{t("Clear history")}</button>
                  )}
                </div>
                <table className="header">
                  <colgroup>
                    <col></col>
                    <col></col>
                    <col></col>
                  </colgroup>
                  <thead>
                    <tr>
                      {header("name", t("Name"))}
                      {header("players", t("Players"))}
                      {view === "recent" ? <td>{t("Visited")}</td> : header("distance", t("Distance"))}
                    </tr>
                  </thead>
                </table>
                <div className="separator"></div>
                <div
                  ref={containerRef}
                  className="content"
                  data-hook="listscroll"
                >
                  <table>
                    <colgroup>
                      <col></col>
                      <col></col>
                      <col></col>
                    </colgroup>
                    <tbody data-hook="list">
                      {rows.length === 0 && emptyText ? (
                        <tr>
                          <td colSpan={3} data-hook="no-results">{emptyText}</td>
                        </tr>
                      ) : (
                        rows.map((row) => (
                          <RoomListItem
                            key={row.key}
                            row={row}
                            view={view}
                            favorite={view === "favorites" || isFavorite(favorites, row.room ?? row.entry)}
                            isSelected={roomSelected === row.key}
                            onClick={handleRowClick}
                            onDoubleClick={handleRowDoubleClick}
                            onToggleFavorite={handleToggleFavorite}
                            onRemoveVisit={handleRemoveVisit}
                          />
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="filters">
                  {boolFilter("password", "fil-pass", t("Show locked"))}
                  {boolFilter("full", "fil-full", t("Show full"))}
                  {boolFilter("empty", "fil-empty", t("Show empty"))}
                </div>
              </div>
              <div className="buttons">
                <button data-hook="refresh" onClick={refresh}>
                  <i className="icon-cw"></i>
                  <div>{t("Refresh")}</div>
                </button>
                <button
                  data-hook="join"
                  onClick={handleJoinClick}
                  disabled={!roomSelected}
                >
                  <i className="icon-login"></i>
                  <div>{t("Join Room")}</div>
                </button>
                <button
                  data-hook="join-hidden"
                  onClick={handleJoinHidden}
                >
                  <i className="icon-login"></i>
                  <div>{t("Link Join")}</div>
                </button>
                <button data-hook="create" onClick={showCreateRoom}>
                  <i className="icon-plus"></i>
                  <div>{t("Create Room")}</div>
                </button>
                <PluginButtons place="roomList" />
                <div className="spacer"></div>
                <div className="file-btn">
                  <label htmlFor="replayfile">
                    <i className="icon-play"></i>
                    <div>{t("Replays")}</div>
                  </label>
                  <input
                    id="replayfile"
                    type="file"
                    accept=".hbr2"
                    data-hook="replayfile"
                    onChange={openReplay}
                  ></input>
                </div>
                {getClipStore().hasFolder && (
                  <button onClick={showClips} data-hook="clips">
                    <i className="icon-star"></i>
                    <div>{t("Clips")}</div>
                  </button>
                )}
                <button onClick={handleSettings} data-hook="settings">
                  <i className="icon-cog"></i>
                  <div>{t("Settings")}</div>
                </button>
                <button onClick={goToNameForm} data-hook="changenick">
                  <i className="icon-cw"></i>
                  <div>{t("Change Nick")}</div>
                </button>
                <button onClick={handleProfiles} data-hook="profiles">
                  <i className="icon-menu"></i>
                  <div>{t("Profiles")}</div>
                </button>
              </div>
            </div>
            <div className="roomlist-footer">
              <div
                className="autojoin-option"
                title={t("When a room is full: wait until the room list shows a free slot, or join again right after each rejection to win the slot.")}
              >
                <span className="toggle" data-hook="autojoin" onClick={() => setAutoJoin({ enabled: !autoJoin.enabled })}>
                  <i className={`icon-${autoJoin.enabled ? "ok" : "cancel"}`} />
                  {t("Autojoin")}
                </span>
                <select
                  value={autoJoin.mode}
                  disabled={!autoJoin.enabled}
                  onChange={(e) => setAutoJoin({ mode: e.target.value })}
                >
                  <option value="wait">{t("Wait for a free slot")}</option>
                  <option value="retry">{t("Retry without delay")}</option>
                </select>
              </div>
              <div className="roomlist-count" data-hook="total">
                {t("{players} players in {rooms} rooms", { players: totals.players, rooms: totals.rooms })}
                {filtered && <span className="roomlist-shown">· {t("{count} shown", { count: rows.length })}</span>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default RoomList;
