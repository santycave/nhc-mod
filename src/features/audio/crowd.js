// Crowd ambience that follows the play: silent at the kick-off and while the ball is around the
// middle of the field, growing as the ball gets near either goal, and a cheer for a goal that calms
// down by the next kick-off. These functions turn the game state into the level of the crowd loop
// (0-1, times the crowd volume) and how the loop sounds at that level; soundEngine.js plays it.
// They allocate nothing: the engine calls them 10 times a second during games.

// The ball on a goal line, and the cheer of a goal (twice as loud, and brighter: crowdCutoff()).
export const CROWD_NEAR = 0.5;
export const CROWD_GOAL = 1;
// Below this level the loop is not played at all.
export const CROWD_SILENT = 0.005;

// The middle of the field is silent: the crowd reacts once the ball is past this part (0-1) of the
// way from the center of the field (0, 0 in HaxBall's stadiums) to a goal. On the classic map
// (goals at x = ±370) that leaves the ~167 map units around the center, its middle 45%, silent.
export const MIDFIELD = 0.45;
// How far a goal at (or near) the center can be heard from, in map units.
const MIN_SPAN = 100;
// A moving ball counts as being where it will be in 12 ticks (0.2 s) too: the crowd reacts to a
// shot while it flies, not only when it gets there.
export const LOOKAHEAD_TICKS = 12;

// A goal: goalTickCounter is set to 150 (2.5 s) and counts down to the kick-off reset. The crowd
// cheers at full for the first 60 ticks (1 s), then calms down to CHEER_END by the reset, from
// where it fades out (CROWD_FALL): barely audible ~2 s after the reset, silent by ~3.5 s.
export const GOAL_TICKS = 150;
const CHEER_HOLD_TICKS = 60;
export const CHEER_END = 0.1;

// Time constants (seconds) of the level getting louder with the danger, cheering a goal and
// calming down.
export const CROWD_RISE = 0.4;
export const CROWD_CHEER = 0.15;
export const CROWD_FALL = 0.8;

// How the loop sounds at a level: a low-pass filter opens up (a distant, muffled murmur becomes a
// bright roar on a goal) and it plays a little faster (higher, more excited).
export const CUTOFF_MIN = 500; // Hz, at level 0
export const CUTOFF_MAX = 16000; // at level 1: open
export const RATE_MAX = 1.06; // at level 1 (one semitone up)

const clamp01 = (value) => (value > 0 ? (value < 1 ? value : 1) : 0);
const smoothstep = (t) => t * t * (3 - 2 * t);

// The distance from the point (px, py) to the segment (ax, ay)-(bx, by).
export function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const along = lengthSq > 0 ? clamp01(((px - ax) * dx + (py - ay) * dy) / lengthSq) : 0;
  return Math.hypot(px - (ax + along * dx), py - (ay + along * dy));
}

// How dangerous a ball at (x, y) is, 0-1: 0 in the middle of the field, rising smoothly (without a
// sudden start) to 1 on the line of any goal (stadium.goals). Always 0 in stadiums without goals.
export function dangerAt(x, y, goals) {
  const count = goals?.length ?? 0;
  let closest = 0;
  for (let i = 0; i < count; i++) {
    const p0 = goals[i]?.p0, p1 = goals[i]?.p1;
    if (!p0 || !p1) continue;
    const span = Math.max(MIN_SPAN, segmentDistance(0, 0, p0.x, p0.y, p1.x, p1.y));
    closest = Math.max(closest, 1 - segmentDistance(x, y, p0.x, p0.y, p1.x, p1.y) / span);
  }
  return smoothstep(clamp01((closest - MIDFIELD) / (1 - MIDFIELD)));
}

// The danger of the ball (a disc: pos, speed per tick): where it is or where it is heading,
// whichever is closer to a goal.
export function ballDanger(ball, goals) {
  const pos = ball?.pos;
  if (!pos) return 0;
  const here = dangerAt(pos.x, pos.y, goals);
  const speed = ball.speed;
  if (!speed) return here;
  return Math.max(here, dangerAt(pos.x + speed.x * LOOKAHEAD_TICKS, pos.y + speed.y * LOOKAHEAD_TICKS, goals));
}

// The cheer of a goal, `ticksLeft` (goalTickCounter) ticks before the kick-off reset.
export function goalCheer(ticksLeft) {
  const t = clamp01((GOAL_TICKS - CHEER_HOLD_TICKS - ticksLeft) / (GOAL_TICKS - CHEER_HOLD_TICKS));
  return CHEER_END + (CROWD_GOAL - CHEER_END) * (1 - smoothstep(t));
}

// The level the crowd heads to for a game state (null when no game is on).
export function crowdTarget(gameState) {
  // No game, paused, or counting down to resume.
  if (!gameState || gameState.pauseGameTickCounter > 0) return 0;
  switch (gameState.state) {
    case 1: // playing (the ball is disc 0)
      return CROWD_NEAR * ballDanger(gameState.physicsState?.discs?.[0], gameState.stadium?.goals);
    case 2: // a goal was scored, the ball is still in the net
      return goalCheer(gameState.goalTickCounter);
    default: // before the kick-off, and the end of the game
      return 0;
  }
}

// The level after `seconds` heading from `level` to `target`, smoothly (exponentially): quick to
// cheer a goal, slower to rise with the danger and to calm down, so it never jumps or pumps.
export function stepCrowd(level, target, seconds) {
  if (!(seconds > 0)) return level;
  const tau = target <= level ? CROWD_FALL : target > CROWD_NEAR ? CROWD_CHEER : CROWD_RISE;
  return target + (level - target) * Math.exp(-seconds / tau);
}

// The low-pass cutoff (Hz) and playback rate of the loop at a level.
export const crowdCutoff = (level) => CUTOFF_MIN * (CUTOFF_MAX / CUTOFF_MIN) ** clamp01(level);
export const crowdRate = (level) => 1 + (RATE_MAX - 1) * clamp01(level) ** 2;
