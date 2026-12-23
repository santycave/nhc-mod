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
  BAR_ELEMENTS,
  HUD_ELEMENTS,
  STATS_TOGGLES,
  anchorFractions,
  defaultHudElement,
  hudFreeStyle,
  isBarElement,
  placeHudBox,
  resetHudElement,
  resetHudLayout,
  resolveHudLayout,
  sameHudElement,
  setStatsToggles,
  snapHudBox,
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
    case "timer": return t("Timer");
    case "stats": return t("Stats box");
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

// The switches of the lines of the stats box, for Settings > Game view and the HUD editor.
// values: anything with showNetGraph, showFPS, showInputLag and showPacketLoss (player.renderer, or
// the stats element of a layout); onChange(toggle, value).
export function StatsToggles({ values, onChange }) {
  useT();
  const defaults = defaultHudElement("stats");
  return STATS_TOGGLES.map((toggle) => (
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

// The stats box with sample values, as the renderer shows it (statsView.js). Hidden (no line on),
// it shows every line, faded, so it can still be placed.
function StatsSample({ item, elementProps }) {
  const shows = (toggle) => !item.visible || item[toggle];
  return (
    <div {...elementProps} className={classes("stats-view-container", elementProps.className)} style={hudFreeStyle(item)}>
      <div className="stats-view">
        {shows("showNetGraph") && <p>{statsTexts.ping(35, 48)}</p>}
        {shows("showFPS") && <p>{statsTexts.fps(60)}</p>}
        {shows("showInputLag") && <p>{statsTexts.inputLag(4.2)}</p>}
        {shows("showPacketLoss") && <p>{statsTexts.packetLoss(3)}</p>}
        {shows("showNetGraph") && (
          <div className="graph">
            <canvas ref={drawSampleGraph} width={GRAPH.columns} height={GRAPH.height} />
          </div>
        )}
      </div>
    </div>
  );
}

// Full-screen editor for the in-game HUD: drag the elements to move them (they snap to the edges,
// the center and each other), and set each one's visibility, size and opacity in the panel.
// Over a live game (room with a game running) the game shows the changes as they are made.
// hud: player.hud; renderer: player.renderer (the show* toggles of the stats box); room: the room,
// if any. onSave(layout) gets the resolved layout (see hudLayout.js savedHudLayout / hudToggles).
export default function HudLayoutEditor({ hud, renderer, room, onSave, onClose }) {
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

  const update = (id, patch) => setLayout((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  const setStatsToggle = (toggle, value) => setLayout((prev) => ({ ...prev, stats: setStatsToggles(prev.stats, { [toggle]: value }) }));

  // An element's box on the editor area (px), as drawn now; null while it is not drawn.
  const boxOf = (id) => {
    const el = boxesRef.current[id], areaEl = areaRef.current;
    if (!el || !areaEl) return null;
    const rect = el.getBoundingClientRect(), areaRect = areaEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    return { left: rect.left - areaRect.left, top: rect.top - areaRect.top, width: rect.width, height: rect.height };
  };

  // Out of the bar, the scoreboard or timer gets the bar's padding around it: keep that in place.
  const outOfBarBox = (id, box) => {
    const padding = 5 * layout[id].scale;
    return { left: box.left - padding, top: box.top - padding, width: box.width + 2 * padding, height: box.height + 2 * padding };
  };
  const dragBox = (id) => {
    const box = boxOf(id);
    return box && isBarElement(id) && layout[id].inBar ? outOfBarBox(id, box) : box;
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
    const box = dragBox(id);
    if (!box) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const others = HUD_ELEMENTS.filter((other) => other !== id).map(boxOf).filter(Boolean);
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
    const box = dragBox(id);
    if (box) moveTo(id, { ...box, left: box.left + delta[0], top: box.top + delta[1] }, null);
  };

  // Over a live game the real top bar shows under its box: the box only outlines it. The real
  // stats box hides while the editor is open (hud.css): this one, with sample values, takes its place.
  const isGhost = (id) => live && layout[id].visible && isBarElement(id);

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
        selected === id && "selected",
        !item.visible && "hud-hidden",
        isGhost(id) && "ghost",
        (item.inBar || anchorFractions(item.anchor).ay === 0) && "label-below",
      ),
      onPointerDown: (e) => startDrag(id, e),
      onPointerMove: moveDrag,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onKeyDown: (e) => nudge(id, e),
    };
  };

  // Hidden elements out of the bar still show (faded) here, so they can be placed.
  const barLayout = useMemo(() => {
    const result = { ...layout };
    for (const id of BAR_ELEMENTS) {
      if (!layout[id].visible && !layout[id].inBar) result[id] = { ...layout[id], visible: true };
    }
    return result;
  }, [layout]);

  // A new anchor that keeps the element where it is.
  const reanchor = (id, anchor) => {
    const box = boxOf(id);
    setLayout((prev) => ({ ...prev, [id]: box ? placed(prev[id], box, anchor) : { ...prev[id], anchor } }));
  };

  const setInBar = (id, inBar) => {
    if (inBar) return update(id, { inBar: true });
    const box = dragBox(id);
    setLayout((prev) => ({ ...prev, [id]: box ? placed(prev[id], box) : { ...prev[id], inBar: false } }));
  };

  const resetSelected = () => {
    setLayout((prev) => ({ ...prev, [selected]: resetHudElement(selected, prev[selected]) }));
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

  const item = layout[selected];
  const defaults = defaultHudElement(selected);
  const isBar = isBarElement(selected);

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
          <HudBar hud={barLayout} red={0} blue={0} overtime={false} m1="0" m2="0" s1="0" s2="0" elementProps={editableProps} />
        </div>
        <StatsSample item={layout.stats} elementProps={editableProps("stats")} />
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
            <select value={selected} onChange={(e) => setSelected(e.target.value)}>
              {HUD_ELEMENTS.map((id) => (
                <option key={id} value={id}>
                  {layout[id].visible ? elementLabel(id) : t("{name} (hidden)", { name: elementLabel(id) })}
                </option>
              ))}
            </select>
          </div>
          {isBar ? (
            <>
              <Toggle
                title={t("Visible")}
                value={item.visible}
                defaultValue={defaults.visible}
                onChange={(value) => update(selected, { visible: value })}
              />
              <Toggle
                title={t("In the top bar")}
                value={item.inBar}
                defaultValue={defaults.inBar}
                onChange={(value) => setInBar(selected, value)}
              />
            </>
          ) : (
            <StatsToggles values={item} onChange={setStatsToggle} />
          )}
          {!item.inBar && (
            <SelectOption
              title={t("Anchor")}
              value={item.anchor}
              options={ANCHORS.map((anchor) => ({ value: anchor, label: anchorLabel(anchor) }))}
              defaultValue={defaults.anchor}
              onChange={(anchor) => reanchor(selected, anchor)}
            />
          )}
          <SliderOption
            key={`size-${selected}-${revision}`}
            title={t("Size (%)")}
            min={50}
            max={300}
            step={5}
            value={Math.round(item.scale * 100)}
            defaultValue={100}
            onChange={(value) => update(selected, { scale: value / 100 })}
          />
          <SliderOption
            key={`opacity-${selected}-${revision}`}
            title={t("Opacity (%)")}
            min={10}
            max={100}
            step={5}
            value={Math.round(item.opacity * 100)}
            defaultValue={100}
            onChange={(value) => update(selected, { opacity: value / 100 })}
          />
          {isHost && !isBar && (
            <p className="hud-editor-note">{t("Ping, packet loss and the network graph are not shown in rooms you host.")}</p>
          )}
          <div className="hud-editor-buttons">
            <button type="button" onClick={resetSelected} disabled={sameHudElement(item, resetHudElement(selected, item))}>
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
