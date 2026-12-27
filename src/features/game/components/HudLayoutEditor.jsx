import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismissable } from "../../../components/layerStack.js";
import ConfirmDialog from "../../../components/ConfirmDialog.jsx";
import Toggle from "../../../components/Toggle.jsx";
import SliderOption from "../../../components/SliderOption.jsx";
import SelectOption from "../../../components/SelectOption.jsx";
import { t, useT } from "../../../i18n/index.js";
import { HudBar } from "./GameStateGUI.jsx";
import { useAreaSize } from "./useAreaSize.js";
import { setHudPreview } from "../hudPreview.js";
import { GRAPH } from "../statsBox.js";
import { drawStatsGraph, statsTexts } from "../statsView.js";
import {
  ANCHORS,
  CHAT_ANCHORS,
  HUD_ELEMENTS,
  HUD_GROUPS,
  STATS_PART_TOGGLES,
  STATS_TOGGLES,
  anchorFractions,
  defaultHudElement,
  groupHud,
  hudChatPlacement,
  hudFreeStyle,
  hudGroupOf,
  hudLayoutIds,
  isHudGroup,
  placeHudBox,
  resetHudElement,
  resetHudLayout,
  resolveHudLayout,
  sameHudElement,
  setStatsToggles,
  snapHudBox,
  stackHudBoxes,
  syncHudLayout,
  ungroupHud,
} from "../hudLayout.js";
import "../../../assets/css/hud.css";

const SNAP_PX = 6;
// The stats box with a good connection: 32 pings (the graph's width), one of them with no answer.
const SAMPLE_PINGS = [32, 35, 31, 38, 44, 36, 33, 30, 41, 52, 47, 39, 35, 34, 36, -1, 58, 42, 37, 33, 31, 35, 38, 36, 34, 40, 45, 39, 35, 33, 36, 48];
const drawSampleGraph = (canvas) => canvas && drawStatsGraph(canvas, SAMPLE_PINGS);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const classes = (...names) => names.filter(Boolean).join(" ");

function elementLabel(id) {
  switch (id) {
    case "scoreboard": return t("Scoreboard");
    case "score": return t("Goals and teams");
    case "overtime": return t("Overtime text");
    case "timer": return t("Timer");
    case "stats": return t("Stats box");
    case "ping": return t("Ping and network graph");
    case "fps": return t("FPS");
    case "inputLag": return t("Input lag");
    case "packetLoss": return t("Packet loss");
    case "chat": return t("Chat");
    default: return id;
  }
}

function anchorLabel(anchor) {
  switch (anchor) {
    case "top-left": return t("Top left");
    case "top": return t("Top");
    case "top-right": return t("Top right");
    case "left": return t("Left");
    case "center": return t("Center");
    case "right": return t("Right");
    case "bottom-left": return t("Bottom left");
    case "bottom": return t("Bottom");
    case "bottom-right": return t("Bottom right");
    default: return anchor;
  }
}

function statsToggleTitle(toggle) {
  switch (toggle) {
    case "showNetGraph": return t("Show Network Graph (ping)");
    case "showFPS": return t("Show FPS counter");
    case "showInputLag": return t("Show Input Lag");
    case "showPacketLoss": return t("Show packet loss");
    default: return toggle;
  }
}

function statsToggleHelp(toggle) {
  switch (toggle) {
    case "showNetGraph": return t("Ping: the median and the highest of your last pings, in ms, as HaxBall shows them. Under it the network graph: a column per ping (one a second), red for a ping that got no answer. Only in rooms you join.");
    case "showInputLag": return t("Time from a key or mouse press to the client drawing the frame that includes it, in ms, averaged over the last 10 presses. The screen takes a little longer to show that frame.");
    case "showPacketLoss": return t("Pings with no answer (or answered after a newer one) among the last 32, the red columns of the network graph. Only in rooms you join.");
    default: return undefined;
  }
}

function barPartTitle(id) {
  switch (id) {
    case "score": return t("Show goals and teams");
    case "overtime": return t("Show overtime text");
    case "timer": return t("Show timer");
    default: return id;
  }
}

// The switches of the parts of the scoreboard, for Settings > Game view and the HUD editor.
// layout: a resolved layout; onChange(part, value).
export function BarPartToggles({ layout, onChange }) {
  useT();
  return HUD_GROUPS.scoreboard.map((id) => (
    <Toggle
      key={id}
      title={barPartTitle(id)}
      value={layout[id].visible}
      defaultValue={defaultHudElement(id).visible}
      onChange={(value) => onChange(id, value)}
    />
  ));
}

// The switches of the lines of the stats box, for Settings > Game view and the HUD editor.
// values: anything with showNetGraph, showFPS, showInputLag and showPacketLoss (player.renderer, or
// the stats element of a layout); onChange(toggle, value); only: the switches to show.
export function StatsToggles({ values, onChange, only = STATS_TOGGLES }) {
  useT();
  const defaults = defaultHudElement("stats");
  return only.map((toggle) => (
    <Toggle
      key={toggle}
      title={statsToggleTitle(toggle)}
      help={statsToggleHelp(toggle)}
      value={values?.[toggle] ?? defaults[toggle]}
      defaultValue={defaults[toggle]}
      onChange={(value) => onChange(toggle, value)}
    />
  ));
}

// The stats box with sample values, as the renderer shows it (statsView.js): one box, or one per
// part when ungrouped. Hidden (no line on, or the part's), it shows faded, so it can still be placed.
function StatsSample({ layout, elementProps }) {
  const group = layout.stats;
  const line = (id) => {
    const text = {
      ping: () => statsTexts.ping(35, 48),
      fps: () => statsTexts.fps(60),
      inputLag: () => statsTexts.inputLag(4.2),
      packetLoss: () => statsTexts.packetLoss(3),
    }[id]();
    return <p key={id} data-hud-part={id}>{text}</p>;
  };
  const graph = (
    <div className="graph" data-hud-part="ping">
      <canvas ref={drawSampleGraph} width={GRAPH.columns} height={GRAPH.height} />
    </div>
  );
  const box = (id, item, ids) => {
    const props = elementProps(id);
    return (
      <div
        key={id}
        {...props}
        className={classes("stats-view-container", id !== "stats" && "stats-part", props.className)}
        style={hudFreeStyle(item)}
      >
        <div className="stats-view">
          {ids.map(line)}
          {ids.includes("ping") && graph}
        </div>
      </div>
    );
  };
  if (!group.grouped) return HUD_GROUPS.stats.map((id) => box(id, layout[id], [id]));
  return box("stats", group, HUD_GROUPS.stats.filter((id) => !group.visible || layout[id].visible));
}

// The chat with sample messages, where the HUD layout puts it.
function ChatSample({ layout, chat, elementProps }) {
  const height = chat?.height ?? 200;
  const place = hudChatPlacement(layout, false, height);
  const props = elementProps("chat");
  return (
    <div
      {...props}
      className={classes("chatbox-view", "hud-chat-sample", !place.free && "docked", props.className)}
      style={{
        height: `${height}px`,
        "--chat-opacity": chat?.opacity,
        ...place.style,
        // Docked it is centered at the bottom, as the game's chat is.
        ...(!place.free && { transform: `translateX(-50%) scale(${place.scale})` }),
      }}
    >
      <div className="chatbox-view-contents" style={{ opacity: place.opacity }}>
        <div className="log">
          <div className="log-contents">
            <p>{t("This is how your chat looks.")}</p>
            <p>{t("Drag it to place it.")}</p>
          </div>
        </div>
        <div className="input">
          <input type="text" readOnly tabIndex={-1} />
        </div>
      </div>
    </div>
  );
}

// The box around some elements, from the area's corner (px); null if none of them is drawn.
function boxAround(elements, areaEl) {
  const rects = [...elements].map((el) => el.getBoundingClientRect()).filter((rect) => rect.width > 0 || rect.height > 0);
  if (!areaEl || rects.length === 0) return null;
  const areaRect = areaEl.getBoundingClientRect();
  const left = Math.min(...rects.map((r) => r.left)), top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right)), bottom = Math.max(...rects.map((r) => r.bottom));
  return { left: left - areaRect.left, top: top - areaRect.top, width: right - left, height: bottom - top };
}

// Full-screen editor for the in-game HUD: drag the elements to move them (they snap to the edges,
// the center and each other), and set each one's visibility, size and opacity in the panel.
// The scoreboard and the stats box can be ungrouped into their parts, and grouped again.
// Over a live game (room with a game running) the game shows the changes as they are made.
// hud: player.hud; renderer: player.renderer (the show* toggles of the stats box); chat:
// player.chat; room: the room, if any. onSave(layout) gets the resolved layout (see hudLayout.js savedHudLayout / hudToggles).
export default function HudLayoutEditor({ hud, renderer, chat, room, onSave, onClose }) {
  useT();
  const [areaRef, area] = useAreaSize();
  const [initialLayout] = useState(() => resolveHudLayout(hud, renderer));
  const [layout, setLayout] = useState(initialLayout);
  const [selected, setSelected] = useState("scoreboard");
  const [guides, setGuides] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [panelOffset, setPanelOffset] = useState({ x: 0, y: 0 });
  const [revision, setRevision] = useState(0); // remounts the sliders after a reset
  const boxesRef = useRef({});
  const dragRef = useRef(null);
  const panelDragRef = useRef(null);

  const live = !!room?.renderer && !!room?.gameState;
  const isHost = !!room?.isHost;
  const dirty = useMemo(
    () => HUD_ELEMENTS.some((id) => !sameHudElement(layout[id], initialLayout[id])),
    [layout, initialLayout],
  );

  // The game shows the layout being edited until the editor closes.
  useEffect(() => {
    setHudPreview(layout);
  }, [layout]);
  useEffect(() => () => setHudPreview(null), []);

  // The settings window it is opened from (and the room view over a live game) would cover it.
  useEffect(() => {
    document.body.classList.add("hud-editing");
    document.body.classList.toggle("hud-editing-live", live);
    return () => document.body.classList.remove("hud-editing", "hud-editing-live");
  }, [live]);

  useDismissable(() => (dirty ? setConfirming(true) : onClose()));

  const save = () => {
    onSave(layout);
    onClose();
  };

  const update = (id, patch) => setLayout((prev) => syncHudLayout({ ...prev, [id]: { ...prev[id], ...patch } }));
  const setStatsToggle = (toggle, value) => setLayout((prev) => syncHudLayout({ ...prev, stats: setStatsToggles(prev.stats, { [toggle]: value }) }));

  // What is on screen, and the selected one of them (grouping and ungrouping change which there are).
  const ids = hudLayoutIds(layout);
  const current = ids.includes(selected) ? selected : hudGroupOf(selected) ?? HUD_GROUPS[selected][0];

  // An element's box on the editor area (px), as drawn now; null while it is not drawn.
  const boxOf = (id) => {
    const el = boxesRef.current[id];
    return el ? boxAround([el], areaRef.current) : null;
  };

  // The element placed to cover box (editor px), with that anchor or the one for where it is.
  const placed = (item, box, anchor) => placeHudBox(item, box, area.width, area.height, anchor);

  // Moves the element's box to box: snapped to the edges, the center and the other elements
  // (others: their boxes; null to not snap), and kept inside the area.
  const moveTo = (id, box, others) => {
    let { left, top } = box, guideX = null, guideY = null;
    if (others) ({ left, top, guideX, guideY } = snapHudBox(box, area.width, area.height, others, SNAP_PX));
    left = clamp(left, 0, Math.max(0, area.width - box.width));
    top = clamp(top, 0, Math.max(0, area.height - box.height));
    setGuides(others ? { x: guideX, y: guideY } : null);
    setLayout((prev) => ({ ...prev, [id]: placed(prev[id], { ...box, left, top }) }));
  };

  const startDrag = (id, e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setSelected(id);
    e.currentTarget.focus({ preventScroll: true });
    const box = boxOf(id);
    if (!box) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const others = ids.filter((other) => other !== id).map(boxOf).filter(Boolean);
    dragRef.current = { id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, box, others, moved: false };
  };

  const moveDrag = (e) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return; // a tap only selects
    drag.moved = true;
    moveTo(drag.id, { ...drag.box, left: drag.box.left + dx, top: drag.box.top + dy }, drag.others);
  };

  const endDrag = (e) => {
    if (dragRef.current?.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setGuides(null);
  };

  // Arrow keys move the focused element 1 px (10 with Shift), without snapping.
  const nudge = (id, e) => {
    const step = e.shiftKey ? 10 : 1;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!delta) return;
    e.preventDefault();
    const box = boxOf(id);
    if (box) moveTo(id, { ...box, left: box.left + delta[0], top: box.top + delta[1] }, null);
  };

  // Over a live game the real scoreboard shows under its box: the box only outlines it. "OVERTIME!"
  // shows in the game only in overtime, so here its text stays. The real stats box and chat hide
  // while the editor is open (hud.css): these, with sample values, take their place.
  const isGhost = (id) => live && layout[id].visible && (id === "scoreboard" || id === "score" || id === "timer");

  const editableProps = (id) => {
    const item = layout[id];
    return {
      ref: (el) => {
        boxesRef.current[id] = el;
      },
      tabIndex: 0,
      "data-label": elementLabel(id),
      className: classes(
        "hud-editable",
        current === id && "selected",
        !item.visible && "hud-hidden",
        isGhost(id) && "ghost",
        !item.docked && anchorFractions(item.anchor).ay === 0 && "label-below",
      ),
      onPointerDown: (e) => startDrag(id, e),
      onPointerMove: moveDrag,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onKeyDown: (e) => nudge(id, e),
    };
  };

  // Hidden parts of the scoreboard still show (faded) here, so they can be placed: each one when
  // ungrouped, the whole bar when it shows nothing.
  const barLayout = useMemo(() => {
    const { grouped, visible } = layout.scoreboard;
    if (grouped && visible) return layout;
    const result = { ...layout };
    for (const id of HUD_GROUPS.scoreboard) result[id] = { ...layout[id], visible: true };
    return syncHudLayout(result);
  }, [layout]);

  // A new anchor that keeps the element where it is.
  const reanchor = (id, anchor) => {
    const box = boxOf(id);
    setLayout((prev) => ({ ...prev, [id]: box ? placed(prev[id], box, anchor) : { ...prev[id], anchor } }));
  };

  const setDocked = (docked) => {
    if (docked) return update("chat", { docked: true, anchor: "bottom", x: 0, y: 0 });
    const box = boxOf("chat");
    setLayout((prev) => ({ ...prev, chat: box ? placed(prev.chat, box) : { ...prev.chat, docked: false } }));
  };

  // The parts of the scoreboard stay where they show in it; those of the stats box are stacked
  // where it is (stackHudBoxes).
  const ungroup = (group) => {
    const el = boxesRef.current[group];
    const found = (part) => [...(el?.querySelectorAll(`[data-hud-part="${part}"]`) ?? [])];
    let boxes = {};
    for (const part of HUD_GROUPS[group]) boxes[part] = boxAround(found(part), areaRef.current);
    if (group === "stats") {
      const shown = HUD_GROUPS.stats.filter((part) => boxes[part]);
      const sizes = Object.fromEntries(shown.map((part) => [part, {
        width: boxes[part].width,
        height: found(part).reduce((sum, node) => sum + node.getBoundingClientRect().height, 0),
      }]));
      const first = boxes[shown[0]];
      boxes = first ? stackHudBoxes(sizes, first.left, first.top) : {};
    }
    setLayout((prev) => syncHudLayout(ungroupHud(prev, group, boxes, area.width, area.height)));
    setSelected(HUD_GROUPS[group][0]);
  };

  const regroup = (group) => {
    setLayout((prev) => groupHud(prev, group));
    setSelected(group);
  };

  const resetSelected = () => {
    setLayout((prev) => syncHudLayout({ ...prev, [current]: resetHudElement(current, prev[current]) }));
    setRevision((n) => n + 1);
  };

  const resetAll = () => {
    setLayout((prev) => resetHudLayout(prev));
    setRevision((n) => n + 1);
  };

  const endPanelDrag = (e) => {
    if (panelDragRef.current?.pointerId === e.pointerId) panelDragRef.current = null;
  };
  const panelDragHandlers = {
    onPointerDown: (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      panelDragRef.current = { pointerId: e.pointerId, x: e.clientX - panelOffset.x, y: e.clientY - panelOffset.y };
    },
    onPointerMove: (e) => {
      const drag = panelDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      setPanelOffset({
        x: clamp(e.clientX - drag.x, -area.width / 2, area.width / 2),
        y: clamp(e.clientY - drag.y, -area.height / 2, area.height / 2),
      });
    },
    onPointerUp: endPanelDrag,
    onPointerCancel: endPanelDrag,
  };

  const item = layout[current];
  const defaults = defaultHudElement(current);
  const isChat = current === "chat";
  const group = isHudGroup(current) ? current : hudGroupOf(current);

  const switches = () => {
    if (current === "stats") return <StatsToggles values={item} onChange={setStatsToggle} />;
    if (current === "scoreboard") {
      return <BarPartToggles layout={layout} onChange={(id, value) => update(id, { visible: value })} />;
    }
    if (group === "stats") {
      return <StatsToggles values={layout.stats} only={[STATS_PART_TOGGLES[current]]} onChange={setStatsToggle} />;
    }
    return (
      <Toggle
        key={current}
        title={t("Visible")}
        value={item.visible}
        defaultValue={defaults.visible}
        onChange={(value) => update(current, { visible: value })}
      />
    );
  };

  return createPortal(
    // Clicks and keys here must not reach the game (a mouse button can be bound to kick, Tab
    // opens the chat...). Escape still closes the editor: the layer stack sees it first.
    <div
      className={classes("hud-editor", live && "live")}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div ref={areaRef} className="game-state-view hud-edit-area">
        <div className="bar-container">
          <HudBar hud={barLayout} red={0} blue={0} overtime={!layout.scoreboard.grouped} m1="0" m2="0" s1="0" s2="0" elementProps={editableProps} />
        </div>
        <ChatSample layout={layout} chat={chat} elementProps={editableProps} />
        <StatsSample layout={layout} elementProps={editableProps} />
        {guides?.x != null && <div className="hud-guide x" style={{ left: guides.x }} />}
        {guides?.y != null && <div className="hud-guide y" style={{ top: guides.y }} />}
      </div>

      <div
        className="dialog settings-view hud-editor-panel"
        style={{ transform: `translate(calc(-50% + ${panelOffset.x}px), calc(-50% + ${panelOffset.y}px))` }}
      >
        <h1 {...panelDragHandlers}>{t("Edit HUD")}</h1>
        <div className="section selected">
          <p className="hud-editor-hint">
            {t("Drag the elements to move them: they snap to the edges, the center and each other. The arrow keys move the selected one.")}
          </p>
          <div className="option-row">
            <div style={{ flex: 1 }}>{t("Element")}</div>
            <select value={current} onChange={(e) => setSelected(e.target.value)}>
              {ids.map((id) => (
                <option key={id} value={id}>
                  {layout[id].visible ? elementLabel(id) : t("{name} (hidden)", { name: elementLabel(id) })}
                </option>
              ))}
            </select>
          </div>
          {group && (
            <button type="button" onClick={() => (isHudGroup(current) ? ungroup(group) : regroup(group))}>
              {isHudGroup(current) ? t("Ungroup") : t("Group again: {name}", { name: elementLabel(group) })}
            </button>
          )}
          {switches()}
          {isChat && (
            <Toggle
              title={t("Docked at the bottom")}
              value={item.docked}
              defaultValue={defaults.docked}
              onChange={setDocked}
            />
          )}
          {!item.docked && (
            <SelectOption
              title={t("Anchor")}
              value={item.anchor}
              options={(isChat ? CHAT_ANCHORS : ANCHORS).map((anchor) => ({ value: anchor, label: anchorLabel(anchor) }))}
              defaultValue={defaults.anchor}
              onChange={(anchor) => reanchor(current, anchor)}
            />
          )}
          <SliderOption
            key={`size-${current}-${revision}`}
            title={t("Size (%)")}
            min={50}
            max={300}
            step={5}
            value={Math.round(item.scale * 100)}
            defaultValue={100}
            onChange={(value) => update(current, { scale: value / 100 })}
          />
          <SliderOption
            key={`opacity-${current}-${revision}`}
            title={t("Opacity (%)")}
            min={10}
            max={100}
            step={5}
            value={Math.round(item.opacity * 100)}
            defaultValue={100}
            onChange={(value) => update(current, { opacity: value / 100 })}
          />
          {group === "stats" && isHost && (
            <p className="hud-editor-note">{t("Ping, packet loss and the network graph are not shown in rooms you host.")}</p>
          )}
          <div className="hud-editor-buttons">
            <button type="button" onClick={resetSelected} disabled={sameHudElement(item, resetHudElement(current, item))}>
              {t("Reset element")}
            </button>
            <button type="button" onClick={resetAll}>{t("Reset all")}</button>
          </div>
        </div>
        <div className="hud-editor-actions">
          {dirty && <span className="theme-editor-unsaved">{t("Unsaved changes")}</span>}
          <button type="button" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="confirm-primary" onClick={save}>{t("Save")}</button>
        </div>
      </div>

      {confirming && (
        <ConfirmDialog
          title={t("Unsaved changes")}
          message={t("Your HUD has changes that were not saved. Save them?")}
          onDismiss={() => setConfirming(false)}
          buttons={[
            { label: t("Save"), onClick: save, className: "confirm-primary" },
            { label: t("Discard"), onClick: onClose, className: "confirm-danger" },
            { label: t("Cancel"), onClick: () => setConfirming(false) },
          ]}
        />
      )}
    </div>,
    document.body,
  );
}
