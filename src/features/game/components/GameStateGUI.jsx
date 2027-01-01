import React, { useState, useEffect, useRef, useLayoutEffect, useMemo } from "react";
import { t, useT } from "../../../i18n/index.js";
import { usePlayerData } from "../../../hooks/usePlayerData.jsx";
import { hudBarPlacement } from "../hudLayout.js";
import { useHudLayout } from "../hudPreview.js";
import { scoreboardKit } from "../../kits/kits.js";
import "../../../assets/css/hud.css";

const noElementProps = () => undefined;
const classes = (...names) => names.filter(Boolean).join(" ");

// The scoreboard, placed as the HUD layout says (hudLayout.js): grouped, the classic top bar;
// ungrouped, the goals and teams, "OVERTIME!" and the timer floating each on its own. Also drawn by
// HudLayoutEditor, which passes elementProps(id) to make them draggable, and measures the parts by
// their data-hud-part.
// The timer's className must not change once mounted: GameStateGUI toggles "time-warn" and
// "blink" on it.
export function HudBar({ hud, red, blue, kits, overtime, m1, m2, s1, s2, timerRef, elementProps = noElementProps }) {
  const anchorRef = useRef(null);
  const placement = useMemo(() => hudBarPlacement(hud), [hud]);
  const { grouped, parts } = placement;
  // Anything out of the classic place is placed over the whole game area: stretch the bar's
  // container to it.
  useLayoutEffect(() => {
    const container = anchorRef.current?.closest(".bar-container");
    if (!container || !placement.free) return;
    container.classList.add("hud-free");
    return () => container.classList.remove("hud-free");
  }, [placement.free]);

  // A team's square, painted with its kit (scoreboardKit) when the room gives it one.
  const teamIcon = (side) => {
    const kit = kits?.[side];
    return (
      <div
        className={classes("teamicon", side, kit?.dark && "kit-dark")}
        style={kit ? { [`--team-${side}`]: kit.color, "--kit-stripes": kit.image } : undefined}
        data-kit={kit ? "" : undefined}
      />
    );
  };

  const score = (
    <>
      {teamIcon("red")}
      <div className="score">{red}</div>
      <div className="-">-</div>
      <div className="score">{blue}</div>
      {teamIcon("blue")}
    </>
  );
  const overtimeOn = overtime && parts.overtime.visible;
  // In the bar without a timer, "OVERTIME!" has its gap on the side of the goals.
  const overtimeGap = grouped && !parts.timer.visible ? { margin: "0 0 0 20px" } : undefined;
  const overtimeText = (
    <span className={`overtime ${overtimeOn ? 'on' : ''}`} style={overtimeGap} data-hud-part="overtime">
      {t("OVERTIME!")}
    </span>
  );
  const digit = (value, key, style) => (
    <span key={key} className="digit" data-value={value} data-hud-part="timer" style={style}>{value}</span>
  );
  const digits = (style) => [
    digit(m1, "m1", style),
    digit(m2, "m2", style),
    <span key="colon" className="null" data-value=":" data-hud-part="timer" style={style}>:</span>,
    digit(s1, "s1", style),
    digit(s2, "s2", style),
  ];
  // Keeps the page compositing (see game.css): it stays in whatever the layout shows.
  const fpsLimitFix = <div ref={anchorRef} className="fps-limit-fix" />;

  if (!grouped) {
    const floating = (id, name, ref, children) => {
      const props = elementProps(id);
      return (
        <div
          ref={ref}
          {...props}
          className={classes(name, "hud-float", props?.className)}
          style={parts[id].style}
        >
          {children}
        </div>
      );
    };
    return (
      <div className="bar" data-hud-ungrouped="">
        {floating("score", "scoreboard", undefined, score)}
        {fpsLimitFix}
        {floating("overtime", "game-overtime-view game-timer-view", undefined, overtimeText)}
        {floating("timer", "game-timer-view", timerRef, digits())}
      </div>
    );
  }

  const groupProps = elementProps("scoreboard");
  // Without a timer, only "OVERTIME!" while it shows takes room in the bar.
  const timerShown = parts.timer.visible || overtimeOn;
  return (
    <div
      {...groupProps}
      className={classes("bar", groupProps?.className)}
      style={placement.style}
      data-hud-free={placement.free || undefined}
      data-hud-empty={placement.empty || undefined}
    >
      <div className="scoreboard" style={parts.score.style} data-hud-part="score">
        {score}
      </div>
      {fpsLimitFix}
      <div ref={timerRef} className="game-timer-view" style={timerShown ? undefined : { display: "none" }}>
        {overtimeText}
        {digits(parts.timer.visible ? undefined : parts.timer.style)}
      </div>
    </div>
  );
}

// layout: a resolved HUD layout to use instead of the player's (and of the one being edited).
export default function GameStateGUI({ roomRef, layout }) {
  useT();
  const { player } = usePlayerData();
  const playerLayout = useHudLayout(player);
  const hud = layout ?? playerLayout;
  const [roomScore, setRoomScore] = useState({ red: 0, blue: 0 });
  const [overtime, setOvertime] = useState(false);
  const [m1, setM1] = useState("0");
  const [m2, setM2] = useState("0");
  const [s1, setS1] = useState("0");
  const [s2, setS2] = useState("0");
  const timerView = useRef(null);
  const [kits, setKits] = useState({});
  // With team colors off (Settings > Game view) the players show the default ones: so does this.
  const showKits = player.renderer?.showTeamColors !== false;

  // Polled like the score: it also follows /colors during a match, and the seeking of a replay.
  useEffect(() => {
    let last = "";
    const sync = () => {
      const colors = showKits ? roomRef.current?.state?.teamColors : null;
      const next = { red: scoreboardKit(colors?.[1], 1), blue: scoreboardKit(colors?.[2], 2) };
      const key = JSON.stringify(next);
      if (key !== last) { last = key; setKits(next); }
    };
    sync();
    const interval = setInterval(sync, 500);
    return () => clearInterval(interval);
  }, [roomRef, showKits]);

  useEffect(() => {
    // We poll gameState to avoid binding re-renders to the 60fps renderer
    let oldGUIValues = {};
    let interval = setInterval(() => {
      const room = roomRef.current;
      if (!room || !room.gameState) return;
      const gameState = room.gameState;
      
      const _redScore = gameState.redScore, _blueScore = gameState.blueScore;
      if (oldGUIValues.redScore !== _redScore || oldGUIValues.blueScore !== _blueScore) {
        setRoomScore({ red: _redScore, blue: _blueScore });
        oldGUIValues.redScore = _redScore;
        oldGUIValues.blueScore = _blueScore;
      }
      const totalGameTime = 60 * gameState.timeLimit;
      const elapsedGameTime = gameState.timeElapsed | 0;
      const s = elapsedGameTime % 60, m = (elapsedGameTime / 60) | 0;
      // Last 30 seconds: the timer blinks red. It is a class switched on and off by this poll, not
      // a CSS animation: an endless animation over the game canvas made the game stutter. The
      // timer's element changes when the scoreboard is grouped or ungrouped, so it is asked every time.
      const timer = timerView.current;
      if (elapsedGameTime < totalGameTime && elapsedGameTime > totalGameTime - 30) {
        timer?.classList.add("time-warn");
        timer?.classList.toggle("blink");
      } else if (timer?.classList.contains("time-warn")) {
        timer.classList.remove("time-warn", "blink");
      }
      if (totalGameTime !== 0 && elapsedGameTime > totalGameTime) {
        if (!oldGUIValues.overtimeActive) { setOvertime(true); oldGUIValues.overtimeActive = true; }
      } else if (oldGUIValues.overtimeActive) { setOvertime(false); oldGUIValues.overtimeActive = false; }

      const mm1 = ((m / 10) | 0) % 10, mm2 = m % 10, ss1 = ((s / 10) | 0) % 10, ss2 = s % 10;
      if (oldGUIValues.m1 !== mm1) { setM1("" + mm1); oldGUIValues.m1 = mm1; }
      if (oldGUIValues.m2 !== mm2) { setM2("" + mm2); oldGUIValues.m2 = mm2; }
      if (oldGUIValues.s1 !== ss1) { setS1("" + ss1); oldGUIValues.s1 = ss1; }
      if (oldGUIValues.s2 !== ss2) { setS2("" + ss2); oldGUIValues.s2 = ss2; }
    }, 500); // Check twice a second

    return () => {
      oldGUIValues = null;
      clearInterval(interval)
      interval = null
    };
  }, [roomRef]);

  return (
    <HudBar
      hud={hud}
      red={roomScore.red}
      blue={roomScore.blue}
      kits={kits}
      overtime={overtime}
      m1={m1}
      m2={m2}
      s1={s1}
      s2={s2}
      timerRef={timerView}
    />
  );
}
