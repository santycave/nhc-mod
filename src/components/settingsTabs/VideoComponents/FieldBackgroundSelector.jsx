import { useEffect, useMemo, useRef, useState } from "react";
import { t, useT } from "../../../i18n/index.js";
import {
  FIELD_VARIANTS,
  MAX_SCALE,
  MIN_SCALE,
  SLOT_IMAGE_KEYS,
  changedSlots,
  defaultSlotSettings,
  isDefaultSlot,
  normalizeFieldSettings,
  normalizeScale,
} from "../../../features/game/fieldAssets.js";
import { loadFieldAssets, loadPreviewImage } from "../../../features/game/fieldAssetsLoader.js";
import { FIELD_IMAGE_TYPES, saveFieldImage } from "../../../features/game/fieldImageStore.js";
import { drawFieldPreview } from "../../../features/game/fieldPreview.js";
import { imagePattern, prepareCanvas } from "../../../utils/canvas.js";
import "../../../assets/css/fieldBackground.css";

const THUMB_WIDTH = 56, THUMB_HEIGHT = 36;
const PREVIEW_HEIGHT = 110;

function variantName(slot, id) {
  switch (id) {
    // Around the grass field nothing is drawn by default: the stadium's own color shows.
    case "default": return slot === "grassOutside" ? t("Stadium color") : t("Default");
    case "dark": return t("Dark");
    case "striped": return t("Striped");
    case "flat": return t("Flat");
    case "grass": return t("Grass");
    case "concrete": return t("Concrete");
    default: return id;
  }
}

function slotTitle(slot) {
  switch (slot) {
    case "grass": return t("Grass field");
    case "grassOutside": return t("Around the grass field");
    case "hockey": return t("Hockey field");
    default: return t("Around the hockey field");
  }
}

// The picture of one slot (a variant id or a "custom:" reference) once loaded, or null meanwhile.
function usePreviewImage(slot, image) {
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    let cancelled = false;
    loadPreviewImage(slot, image).then((img) => { if (!cancelled) setLoaded({ image, img }); }, () => {});
    return () => { cancelled = true; };
  }, [slot, image]);
  return loaded?.image === image ? loaded.img : null;
}

function Thumb({ slot, image, label, selected, onSelect }) {
  const ref = useRef(null);
  const img = usePreviewImage(slot, image);
  useEffect(() => {
    if (!ref.current) return;
    const ctx = prepareCanvas(ref.current, THUMB_WIDTH, THUMB_HEIGHT);
    if (!img) return;
    // Small, so a few repetitions (and the stripes) show.
    ctx.fillStyle = imagePattern(ctx, img, { scale: 0.4 });
    ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
  }, [img]);
  return (
    <div className={`field-bg-thumb${selected ? " selected" : ""}`} title={label} onClick={onSelect}>
      <canvas ref={ref} style={{ width: THUMB_WIDTH, height: THUMB_HEIGHT }} />
      <span>{label}</span>
    </div>
  );
}

// A field drawn with the chosen pictures (kind "grass": both grass slots; "hockey": both hockey slots).
function FieldPreview({ kind, field }) {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  const grass = usePreviewImage("grass", field.grass.image);
  const grassOutside = usePreviewImage("grassOutside", field.grassOutside.image);
  const hockey = usePreviewImage("hockey", field.hockey.image);
  const hockeyOutside = usePreviewImage("hockeyOutside", field.hockeyOutside.image);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof ResizeObserver === "undefined") {
      setWidth(320);
      return undefined;
    }
    const observer = new ResizeObserver((entries) => setWidth(Math.round(entries[0].contentRect.width)));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!ref.current || width <= 0) return;
    const ctx = prepareCanvas(ref.current, width, PREVIEW_HEIGHT);
    drawFieldPreview(ctx, kind, {
      width,
      height: PREVIEW_HEIGHT,
      images: { grass, grassOutside, hockey, hockeyOutside },
      scales: { grass: field.grass.scale, grassOutside: field.grassOutside.scale, hockey: field.hockey.scale, hockeyOutside: field.hockeyOutside.scale },
    });
  }, [kind, width, grass, grassOutside, hockey, hockeyOutside, field.grass.scale, field.grassOutside.scale, field.hockey.scale, field.hockeyOutside.scale]);

  return <canvas ref={ref} className="field-bg-preview" style={{ height: PREVIEW_HEIGHT }} />;
}

// The scale typed as text, applied with Enter or on leaving the field (so "0.", "1," can be typed).
function ScaleInput({ value, onCommit }) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const typed = text.trim().replace(",", ".");
    const n = Number(typed);
    if (typed === "" || !Number.isFinite(n)) return setText(String(value));
    const scale = normalizeScale(n);
    setText(String(scale));
    if (scale !== value) onCommit(scale);
  };
  return (
    <input
      className="field-bg-scale-input"
      type="text"
      inputMode="decimal"
      title={`${MIN_SCALE} - ${MAX_SCALE}`}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
    />
  );
}

function SlotEditor({ slot, settings, busy, onChange, onUpload, onReset }) {
  const inputId = `field-bg-file-${slot}`;
  return (
    <div className="field-bg-slot">
      <div className="field-bg-slot-head">
        <span>{slotTitle(slot)}</span>
        {!isDefaultSlot(settings) && <a onClick={onReset}>{t("Reset")}</a>}
      </div>
      <div className="field-bg-thumbs">
        {FIELD_VARIANTS[slot].map(({ id }) => (
          <Thumb key={id} slot={slot} image={id} label={variantName(slot, id)} selected={settings.image === id} onSelect={() => onChange({ image: id })} />
        ))}
        {settings.custom && (
          <Thumb slot={slot} image={settings.custom} label={t("Custom")} selected={settings.image === settings.custom} onSelect={() => onChange({ image: settings.custom })} />
        )}
        <div className="file-btn field-bg-upload">
          <label htmlFor={inputId}>{busy ? t("Saving...") : t("Upload image")}</label>
          <input id={inputId} type="file" accept={FIELD_IMAGE_TYPES.join(",")} disabled={busy} onChange={onUpload} />
        </div>
      </div>
      <div className="option-row field-bg-scale">
        <div>{t("Scale")}</div>
        <ScaleInput key={settings.scale} value={settings.scale} onCommit={(scale) => onChange({ scale })} />
      </div>
    </div>
  );
}

// Settings > Game view: the pictures the field is painted with. Changes apply to the room being played
// right away (roomRef is the current room, if any), and to every later room and replay.
export default function FieldBackgroundSelector({ player, setPlayerField, roomRef }) {
  useT();
  const field = useMemo(() => normalizeFieldSettings(player.field), [player.field]);
  // The latest settings, also right after a change in the same event.
  const fieldRef = useRef(field);
  useEffect(() => {
    fieldRef.current = field;
  }, [field]);
  const loadTokens = useRef({});
  const [busySlot, setBusySlot] = useState(null);
  const [error, setError] = useState(null);

  // Updates the running room's renderer: scales right away, new pictures once loaded (only the
  // latest picture asked for each slot is applied).
  const applyLive = (before, next) => {
    const renderer = roomRef?.renderer;
    if (!renderer?.setFieldAssets) return;
    const slots = changedSlots(before, next);
    const scaleSlots = slots.filter((slot) => before[slot].image === next[slot].image);
    if (scaleSlots.length)
      renderer.setFieldAssets({ scales: Object.fromEntries(scaleSlots.map((slot) => [SLOT_IMAGE_KEYS[slot], next[slot].scale])) });
    for (const slot of slots.filter((s) => before[s].image !== next[s].image)) {
      const token = (loadTokens.current[slot] ?? 0) + 1;
      loadTokens.current[slot] = token;
      loadFieldAssets(next, [slot]).then(({ images }) => {
        if (loadTokens.current[slot] !== token) return;
        const key = SLOT_IMAGE_KEYS[slot];
        renderer.setFieldAssets({ images, scales: { [key]: fieldRef.current[slot].scale } });
      }).catch((e) => console.warn("Could not load the field picture", e));
    }
  };

  const update = (changes) => {
    const before = fieldRef.current;
    const next = { ...before };
    for (const [slot, slotChanges] of Object.entries(changes)) next[slot] = { ...before[slot], ...slotChanges };
    fieldRef.current = next;
    setPlayerField("field", next);
    applyLive(before, next);
  };

  const upload = async (slot, e) => {
    const file = e.target.files[0];
    e.target.value = ""; // picking the same file again still fires change
    if (!file) return;
    setError(null);
    setBusySlot(slot);
    try {
      const ref = await saveFieldImage(file);
      update({ [slot]: { image: ref, custom: ref } });
    } catch (err) {
      console.error("Could not save the field picture", err);
      setError(
        err?.code === "tooBig" ? t("The file is too big (5 MB max).")
          : err?.code === "notImage" ? t("That file is not a picture.")
          : t("Could not save the picture.")
      );
    } finally {
      setBusySlot(null);
    }
  };

  // Back to the bundled picture at the game's scale (the uploaded picture stays available).
  const reset = (slot) => update({ [slot]: { ...defaultSlotSettings(), custom: fieldRef.current[slot].custom } });

  const slotEditor = (slot) => (
    <SlotEditor
      slot={slot}
      settings={field[slot]}
      busy={busySlot === slot}
      onChange={(changes) => update({ [slot]: changes })}
      onUpload={(e) => upload(slot, e)}
      onReset={() => reset(slot)}
    />
  );

  return (
    <div className="field-bg">
      <div className="settings-group-title">{t("Field background")}</div>
      <span className="field-bg-help">
        {roomRef?.renderer ? t("Changes show right away.") : t("Changes show in the next room or replay.")}
        {" "}{t("Pictures: PNG, JPEG, WebP or GIF, 5 MB max. They repeat over the field.")}
      </span>
      {error && <span className="field-bg-error">{error}</span>}
      <FieldPreview kind="grass" field={field} />
      {slotEditor("grass")}
      {slotEditor("grassOutside")}
      <FieldPreview kind="hockey" field={field} />
      {slotEditor("hockey")}
      {slotEditor("hockeyOutside")}
    </div>
  );
}
