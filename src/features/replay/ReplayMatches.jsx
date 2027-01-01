import React from "react";
import { useDismissable } from "../../components/layerStack.js";
import { t, useT } from "../../i18n/index.js";
import { goalLabel } from "./goalLabel.js";
import { formatReplayTime } from "./replayTimeline.js";

// The matches found in the replay (each game started and stopped). Picking one restricts the
// time bar to it, so it can be watched on its own; "Full replay" goes back to the whole file.
// "Stats" opens the statistics of the selected match (or of the whole replay).
export default function ReplayMatches({ index, totalFrames, selectedId, watchingId, onSelect, onGoal, onExport, onStats, exportError, onClose }) {
  useT();
  useDismissable(onClose);
  const matches = index?.matches ?? [];
  const selected = matches.find((match) => match.id === selectedId) ?? null;
  const percent = Math.floor((index?.progress ?? 0) * 100);

  return (
    <div className="dialog replay-matches-view">
      <h1>{t("Matches")}</h1>
      {index && !index.done ? (
        <div className="analysis">
          <span>{t("Analyzing replay... {percent}%", { percent })}</span>
          <div className="barbg"><div className="bar" style={{ width: `${percent}%` }} /></div>
        </div>
      ) : null}
      {index?.error ? <p className="error">{t("The replay could not be fully analyzed: {error}", { error: index.error })}</p> : null}
      <div className="list thin-scrollbar" data-hook="list">
        <div className={`elem${selectedId == null ? " selected" : ""}`} onClick={() => onSelect(null)}>
          <div className="title">
            <span className="name">{t("Full replay")}</span>
            <span className="duration">{formatReplayTime(totalFrames)}</span>
          </div>
        </div>
        {matches.map((match) => {
          const ready = match.end != null;
          return (
            <div
              key={match.id}
              className={`elem${match.id === selectedId ? " selected" : ""}${match.id === watchingId ? " watching" : ""}${ready ? "" : " pending"}`}
              onClick={ready ? () => onSelect(match.id) : undefined}
            >
              <div className="title">
                <span className="name">{t("Match {n}", { n: match.id })}</span>
                <span className="stadium">{match.stadium}</span>
                <span className="duration">{ready ? formatReplayTime(match.end - match.start) : "..."}</span>
              </div>
              <div className="score">
                <span className="red">{t("Red")}</span>
                <span className="goals">{match.redScore} - {match.blueScore}</span>
                <span className="blue">{t("Blue")}</span>
                <span className="start">{t("at {time}", { time: formatReplayTime(match.start) })}</span>
              </div>
              {match.red.length || match.blue.length ? (
                <div className="players">
                  <span className="red">{match.red.join(", ")}</span>
                  <span className="blue">{match.blue.join(", ")}</span>
                </div>
              ) : null}
              {ready && match.goals.length ? (
                <div className="goal-list">
                  {match.goals.map((goal) => (
                    <button
                      key={goal.frame}
                      className={goal.team === 1 ? "red" : "blue"}
                      title={goalLabel(goal)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onGoal(match.id, goal);
                      }}
                    >
                      {formatReplayTime(goal.frame - match.start)}{goal.scorer ? ` ${goal.scorer}` : ""}{goal.ownGoal ? " ↩" : ""}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        {index?.done && matches.length === 0 ? <div className="empty">{t("No games were played in this replay.")}</div> : null}
      </div>
      {matches.length && !selected ? <p className="hint">{t("Pick a match to export it")}</p> : null}
      {exportError ? <p className="error">{exportError}</p> : null}
      <div className="buttons">
        <button data-hook="export" disabled={!selected || selected.end == null} onClick={() => onExport(selected)}>
          {t("Export match")}<span className="tooltip">{t("Save this match alone as a replay file")}</span>
        </button>
        <button data-hook="stats" onClick={() => onStats(selected?.id ?? null)}>
          {t("Stats")}<span className="tooltip">{selected ? t("Statistics of this match") : t("Statistics of the whole replay")}</span>
        </button>
        <div className="spacer" />
        <button data-hook="close" onClick={onClose}>
          {t("Close")}<span className="tooltip">[M]</span>
        </button>
      </div>
    </div>
  );
}
