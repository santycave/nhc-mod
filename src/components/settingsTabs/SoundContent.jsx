import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t, useT } from "../../i18n/index.js";
import { SOUND_NAMES, normalizeSoundSettings, withMasterChange, withSoundChange } from "../../features/audio/soundSettings.js";
import { MAX_SOUND_BYTES, SOUND_FILE_ACCEPT, importSoundFile } from "../../features/audio/soundStore.js";
import { createSoundEngine } from "../../features/audio/soundEngine.js";
import "../../assets/css/audio.css";

const MAX_MB = MAX_SOUND_BYTES / (1024 * 1024);

function soundLabel(name) {
  switch (name) {
    case "goal": return t("Goal");
    case "kick": return t("Ball kick");
    case "chat": return t("Chat message");
    case "highlight": return t("Nick highlight");
    case "join": return t("Player joins");
    case "leave": return t("Player leaves");
    case "crowd": return t("Crowd");
    default: return name;
  }
}

function soundHelp(name) {
  if (name === "highlight") return t("When someone mentions you in the chat (@your_name)");
  if (name === "crowd") return t("Crowd ambience during games: silent in midfield, louder as the ball nears a goal, cheers on goals");
  return undefined;
}

const percent = (volume) => Math.round(volume * 100);

function volumeIcon(volume) {
  if (volume === 0) return "icon-volume-off";
  return volume <= 0.5 ? "icon-volume-down" : "icon-volume-up";
}

// Previews play in an engine of their own, created for the first one: the settings can be open
// outside a room too.
function createPreviewer() {
  let engine = null;
  let current = null; // { name, stop }
  const getEngine = () => {
    if (!engine) engine = createSoundEngine({ preload: false });
    return engine;
  };
  // A sound is previewed as it would be heard in a game (master volume × its volume), even with
  // its switch or the master switch off.
  const applyFor = (name, settings) => getEngine().applySettings({ ...settings, main: true, [name]: true });
  const stop = () => {
    current?.stop?.();
    current = null;
  };
  return {
    // Resolves to whether it plays; onEnd is called when it ends by itself.
    async play(name, settings, onEnd) {
      stop();
      const preview = { name };
      current = preview;
      applyFor(name, settings);
      await getEngine().reload(name);
      if (current !== preview) return false;
      const handle = getEngine().play(name);
      if (!handle) {
        current = null;
        return false;
      }
      preview.stop = handle.stop;
      handle.ended.then(() => {
        if (current !== preview) return;
        current = null;
        onEnd();
      });
      return true;
    },
    stop,
    // New settings (a volume being dragged) apply to the preview playing.
    update(settings) {
      if (current) applyFor(current.name, settings);
    },
    decode: (arrayBuffer) => getEngine().decode(arrayBuffer),
    dispose() {
      stop();
      engine?.dispose();
      engine = null;
    },
  };
}

function VolumeSlider({ value, label, onChange }) {
  return (
    <>
      <input
        className="slider"
        type="range"
        min="0"
        max="100"
        step="1"
        value={percent(value)}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
      />
      <span className="sound-volume">{percent(value)}%</span>
    </>
  );
}

function SoundRow({ name, settings, playing, busy, onChange, onPreview, onPick }) {
  const enabled = settings[name];
  const custom = !!settings.files[name];
  const help = soundHelp(name);
  const [showHelp, setShowHelp] = useState(false);
  const inputId = `sound-file-${name}`;

  const handleFileChange = (event) => {
    const file = event.target.files[0];
    event.target.value = ""; // picking the same file again still fires change
    if (file) onPick(name, file);
  };

  return (
    <div className={`sound-row${settings.main && enabled ? "" : " off"}`}>
      <div className="toggle sound-row-name" onClick={() => onChange(name, { enabled: !enabled })}>
        <i className={`icon-${enabled ? "ok" : "cancel"}`} />
        <span className="sound-name">{soundLabel(name)}</span>
        {help && (
          <i
            className="icon-help sound-help"
            title={help}
            onClick={(e) => {
              // Shown under the row too: touch screens have no tooltips.
              e.stopPropagation();
              setShowHelp((shown) => !shown);
            }}
          />
        )}
        <span className={`addon-badge${custom ? " sound-custom" : ""}`}>{custom ? t("Custom file") : t("Default")}</span>
      </div>
      <div className="sound-row-controls">
        <button type="button" title={playing ? t("Stop") : t("Play")} onClick={() => onPreview(name)}>
          <i className={playing ? "icon-stop" : "icon-play"} />
        </button>
        <div className={`file-btn${busy ? " busy" : ""}`}>
          <label htmlFor={inputId}>{t("Change")}</label>
          <input id={inputId} type="file" accept={SOUND_FILE_ACCEPT} disabled={busy} onChange={handleFileChange} />
        </div>
        {/* Hidden rather than removed with the default sound, so the sliders stay in a column. */}
        <button
          type="button"
          className={custom ? "" : "sound-hidden"}
          disabled={!custom || busy}
          title={t("Use the default sound")}
          onClick={() => onChange(name, { file: null })}
        >
          {t("Reset")}
        </button>
        <VolumeSlider value={settings.volumes[name]} label={t("Volume")} onChange={(volume) => onChange(name, { volume })} />
      </div>
      {showHelp && <div className="sound-hint sound-row-help">{help}</div>}
    </div>
  );
}

export default function SoundContent({ player, setPlayerField }) {
  useT();
  const settings = useMemo(() => normalizeSoundSettings(player.sound), [player.sound]);
  const [playing, setPlaying] = useState(null); // the sound being previewed
  const [busy, setBusy] = useState(null); // the sound whose file is being checked and saved
  const [error, setError] = useState(null);
  const [previewer] = useState(createPreviewer);
  useEffect(() => () => previewer.dispose(), [previewer]);

  // Each change is made on the latest settings: the previous one may not be rendered yet (a
  // dragged slider), or a file was being saved meanwhile.
  const latestRef = useRef(player.sound);
  useEffect(() => {
    latestRef.current = player.sound;
  }, [player.sound]);
  const update = useCallback((change) => {
    const next = change(latestRef.current);
    latestRef.current = next;
    setPlayerField("sound", next);
    previewer.update(next);
  }, [setPlayerField, previewer]);

  const changeSound = (name, change) => update((current) => withSoundChange(current, name, change));
  const changeMaster = (change) => update((current) => withMasterChange(current, change));

  const preview = async (name) => {
    if (playing === name) {
      previewer.stop();
      setPlaying(null);
      return;
    }
    setPlaying(name);
    const clear = () => setPlaying((p) => (p === name ? null : p));
    if (!(await previewer.play(name, settings, clear))) clear();
  };

  const pick = async (name, file) => {
    setError(null);
    setBusy(name);
    try {
      const ref = await importSoundFile(file, previewer.decode);
      changeSound(name, { file: ref });
    } catch (e) {
      console.error("Could not use the sound file", e);
      setError(
        e?.code === "tooBig" ? t("The file is too big ({max} MB max).", { max: MAX_MB })
          : e?.code === "notSound" ? t("That file is not a sound the client can play (OGG, MP3, WAV or WebM).")
          : t("Could not save the sound.")
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="section selected sound-settings">
      <div className={`sound-row sound-master${settings.main ? "" : " off"}`}>
        <div className="toggle sound-row-name" onClick={() => changeMaster({ main: !settings.main })}>
          <i className={`icon-${settings.main ? "ok" : "cancel"}`} />
          <span className="sound-name">{t("Sounds enabled")}</span>
        </div>
        <div className="sound-row-controls">
          <i className={volumeIcon(settings.main ? settings.gain : 0)} title={t("Master volume")} />
          <VolumeSlider value={settings.gain} label={t("Master volume")} onChange={(gain) => changeMaster({ gain })} />
        </div>
      </div>
      {SOUND_NAMES.map((name) => (
        <SoundRow
          key={name}
          name={name}
          settings={settings}
          playing={playing === name}
          busy={busy === name}
          onChange={changeSound}
          onPreview={preview}
          onPick={pick}
        />
      ))}
      {error && <div className="sound-error">{error}</div>}
      <div className="sound-hint">{t("Change: use a sound file of yours (OGG, MP3, WAV or WebM, up to {max} MB).", { max: MAX_MB })}</div>
    </div>
  );
}
