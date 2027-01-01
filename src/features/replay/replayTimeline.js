// Pure helpers for the replay timeline: frames <-> time, ranges, goals.
// A replay runs at 60 frames per second of game time.
export const FRAMES_PER_SECOND = 60;

// Previous/next goal jumps land a little before the goal so it can be watched.
const GOAL_LEAD_FRAMES = 3 * FRAMES_PER_SECOND;
// "Previous goal" pressed shortly after a jump goes to the goal before, like a "previous track" button.
const GOAL_REPEAT_FRAMES = FRAMES_PER_SECOND;

const pad2 = (n) => String(n).padStart(2, "0");

export function formatReplayTime(frames) {
  const total = Math.max(0, Math.floor(frames / FRAMES_PER_SECOND));
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

// The goal markers of a replay file name the team that conceded; goals here name the scorer.
export function goalsFromMarkers(goalMarkers) {
  return (goalMarkers ?? []).map(({ frameNo, teamId }) => ({ frame: frameNo, team: teamId === 1 ? 2 : 1 }));
}

// game.css colors .marker.k1 blue and .marker.k2 red (the original markers' conceding team).
export function goalMarkerClass(team) {
  return `marker k${team === 1 ? 2 : 1}`;
}

// The frames a match can be watched in: from its first frame with the game on to its last one.
// Null while the match is still being analyzed.
export function matchRange(match) {
  if (!match || match.end == null) return null;
  return { start: match.start, end: Math.max(match.start, match.end - 1) };
}

export function rangeFraction(frame, { start, end }) {
  if (end <= start) return 0;
  return Math.max(0, Math.min(1, (frame - start) / (end - start)));
}

export function frameAtFraction(fraction, { start, end }) {
  return Math.round(start + Math.max(0, Math.min(1, fraction)) * (end - start));
}

// Where previous (direction -1) or next (+1) goal jumps from `frame`, or null if there is none.
export function goalJumpTarget(goals, frame, direction, { start, end }) {
  const targets = goals
    .filter((goal) => goal.frame >= start && goal.frame <= end)
    .map((goal) => Math.max(start, goal.frame - GOAL_LEAD_FRAMES));
  if (direction > 0) return targets.find((target) => target > frame) ?? null;
  for (let i = targets.length - 1; i >= 0; i--) {
    if (targets[i] < frame - GOAL_REPEAT_FRAMES) return targets[i];
  }
  return null;
}

// Where watching a goal starts: a little before it, inside the range.
export function goalLeadFrame(goal, { start }) {
  return Math.max(start, goal.frame - GOAL_LEAD_FRAMES);
}
