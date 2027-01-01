// Match statistics of a replay, collected frame by frame while the replay engine analyzes it.
// The engine feeds every analyzed frame of a match (frame()), the kicks and goals of that frame
// (kick(), goal()) and where matches begin and end; results come out per match or for the whole
// replay (summarize()). Everything is computed from the discs alone, so the definitions below are
// estimates of what happened, tuned to HaxBall's physics (60 frames per second, the default
// player and ball physics of the official stadiums).
//
// Definitions (a "player" is someone in the red or blue team with a disc on the field):
// - touch: a player's disc reaching the ball (closer than TOUCH_GAP beyond both radii), or a kick.
//   The player with the last touch has the ball (possession). The "touches" counter is not one per
//   contact but one per possession, however many contacts and kicks it has, plus one per dribble.
// - release: the moment the ball leaves the player with it (or is kicked). What happens next
//   decides what that release was:
// - shot: a kick in the attacking half whose straight path heads to the opponent goal line and is
//   fast enough to reach it, or any release that scores. On target: the path crosses the goal
//   mouth. Outcomes: goal, saved (on target, first touched by the defending player nearest his own
//   goal: the keeper; a wide one he collects is off target), blocked (touched by another opponent
//   before reaching the goal line, while headed between the posts or wide by less than a ball:
//   cut out further away, it was a ball played forward and intercepted), off target, or post
//   (headed between the posts but it did not go in, untouched: the woodwork; like off target, it
//   is not a shot on target). A teammate touching it on its way makes it a pass (a cross) instead.
// - xG: chance of a shot like that going in, from the angle the goal mouth covers from the ball,
//   the ball speed, and how much of that angle opponents cover (a logistic model, see expectedGoal).
//   xGOT (shots on target only): chance of going in once its path is known, from how far the
//   nearest defender is from where it crosses the goal line, minus how far he can run until the
//   ball gets there, and how close to a post it goes.
// - pass: a kick, or a push that sends the ball PASS_MIN_TRAVEL or more, next touched by another
//   player: completed if a teammate (within PASS_MAX_FRAMES), failed if an opponent.
// - key pass: a completed pass whose receiver shoots before anyone else touches the ball (within
//   CHANCE_FRAMES). Big chance created (BCC): a key pass for a shot of xG >= BIG_CHANCE_XG.
//   xA: the xG of the shots a player's passes set up. Assist: a key pass whose shot scores.
// - players: one row per name and team (who left and joined again is still one player; the same
//   name in both teams is two). In the whole replay there is one row per name, whatever team he
//   was in (team 0 when he played matches in both).
// - interception: the first touch of an opponent's pass (within INTERCEPT_FRAMES).
// - clearance: a kick from the player's own defensive third, sent away from his goal, that does
//   not reach a teammate (it is a pass when it does).
// - recovery: getting the ball after an opponent had it (other than by an interception, a
//   tackle, a save or a block), or a loose ball nobody touched for LOOSE_FRAMES.
// - duel: the nearest player of each team both next to the ball (CONTEST_GAP), until one of them
//   is away from it for CONTEST_END frames; whoever's team has the ball then wins it. The player
//   whose team had the ball when it started attacks, the other one challenges. Tackle: a duel won
//   by the challenger (however short). Dribble: a duel (of MIN_CONTEST frames or more) won by the
//   attacker that ends with him past his opponent, who is "dribbled past".
// - block: an opponent's shot touched on its way to goal by a player who is not the keeper.
// - save: a shot on target touched first by the keeper (a deflection that still goes in within
//   GOAL_AFTER_SAVE_FRAMES is the shooter's goal, not a save).
// - own goal: the ball goes in the goal of the team of its last toucher.
// - possession: frames in play with each team (or player) having the last touch.
// - conversion: goals / shots. Rating: see playerRating.
//
// Positions are kept normalized to the field (x and y from -1 to 1 between the field's lines)
// and turned so that the player's team always attacks to the right (x = 1 is the goal they shoot
// at), so heatmaps and shot maps of both teams read the same way.
import { FRAMES_PER_SECOND } from "./replayTimeline.js";

const FPS = FRAMES_PER_SECOND;
const TOUCH_GAP = 1;
const CONTEST_GAP = 6;
const CONTEST_END = 12;
const MIN_CONTEST = 3;
const KICK_RELEASE_FRAMES = 3;
const PASS_MIN_TRAVEL = 35;
const PASS_MAX_FRAMES = 5 * FPS;
const LOOSE_FRAMES = 3 * FPS;
const INTERCEPT_FRAMES = 3 * FPS;
const CHANCE_FRAMES = 5 * FPS; // a pass sets up the shot (key pass) or the goal (assist) taken this soon
const GOAL_AFTER_SAVE_FRAMES = 2 * FPS;
const SHOT_MIN_SPEED = 1.5;
const SHOT_MISS_FRAMES = 6; // a shot is over this long after it would have reached the goal line
const AHEAD_DISTANCE = 12;
const DRIBBLE_FRAMES = 90; // after winning a duel, time to get past the opponent with the ball
const PLAYER_TOP_SPEED = 2.4; // units per frame with the default player physics
export const BIG_CHANCE_XG = 0.3;
const HEAT_EVERY = 6; // heatmap samples: 10 per second

export const HEAT_COLS = 32;
export const HEAT_ROWS = 16;

// Counted for each player and each team. Rates (pass %, conversion...) are derived from them.
export const COUNTERS = [
  "frames", "possessionFrames", "touches", "kicks",
  "goals", "ownGoals", "assists", "shots", "shotsOnTarget", "xG", "xGOT",
  "passes", "passesCompleted", "keyPasses", "bigChancesCreated", "xA",
  "recoveries", "interceptions", "clearances", "blocks", "tackles",
  "saves", "xGOTSaved", "duels", "duelsWon", "dribbles", "dribbledPast",
];

const sigmoid = (v) => 1 / (1 + Math.exp(-v));
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function createCounters() {
  const counters = {};
  for (const name of COUNTERS) counters[name] = 0;
  return counters;
}

function createRecord(name) {
  const record = createCounters();
  record.name = name;
  record.teamFrames = [0, 0, 0];
  record.heat = new Uint32Array(HEAT_COLS * HEAT_ROWS);
  return record;
}

// The field of a stadium, in the units the stats use: its half size (where the lines are), the
// direction each team attacks and the goals.
export function fieldOf(stadium) {
  const goals = (stadium?.goals ?? []).map((goal) => ({
    team: goal.team?.id ?? goal.team,
    x0: goal.p0.x, y0: goal.p0.y, x1: goal.p1.x, y1: goal.p1.y,
    cx: (goal.p0.x + goal.p1.x) / 2, cy: (goal.p0.y + goal.p1.y) / 2,
  }));
  const goalX = goals.reduce((max, goal) => Math.max(max, Math.abs(goal.cx)), 0);
  const width = stadium?.bgWidth > 0 ? stadium.bgWidth : goalX || stadium?.width || 400;
  const height = stadium?.bgHeight > 0 ? stadium.bgHeight : (stadium?.height ? stadium.height * 0.85 : width * 0.46);
  const ownGoal = (team) => {
    const own = goals.filter((goal) => goal.team === team);
    if (!own.length) return null;
    return { x: own.reduce((s, g) => s + g.cx, 0) / own.length, y: own.reduce((s, g) => s + g.cy, 0) / own.length };
  };
  const red = ownGoal(1), blue = ownGoal(2);
  // A team attacks away from its own goal (red from the left in the official stadiums).
  const directionOf = (own, fallback) => (own && own.x !== 0 ? -Math.sign(own.x) : fallback);
  const posts = goals.length ? goals.reduce((s, g) => s + Math.hypot(g.x1 - g.x0, g.y1 - g.y0) / 2, 0) / goals.length : 64;
  return {
    name: stadium?.name ?? "",
    width,
    height,
    goals,
    ownGoal: [null, red ?? { x: -width, y: 0 }, blue ?? { x: width, y: 0 }],
    direction: [0, directionOf(red, 1), directionOf(blue, -1)],
    // For drawing, in normalized units.
    goalLine: goalX ? goalX / width : 1,
    goalHalf: clamp(posts / height, 0.05, 1),
    kickOffRadius: clamp((stadium?.bgKickOffRadius ?? 0) / width, 0, 1),
  };
}

// The angle (radians) the segment a-b covers seen from (x, y).
function angleSeen(x, y, ax, ay, bx, by) {
  const ux = ax - x, uy = ay - y, vx = bx - x, vy = by - y;
  return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
}

// Chance (0-1) of a shot going in, from its position (x, y), speed and the opponents' discs:
// the angle the goal mouth covers from the ball, minus the share of it that opponents hide.
// Calibrated on the official stadiums (goal mouth of 128 units): about 0.9 from close range and
// 0.5 from 160 units into an empty goal, 0.3 from 100 units with the keeper covering part of the
// goal, a few percent from far away with the keeper in the way.
export function expectedGoal({ x, y, speed, goal, opponents = [], ballRadius = 10 }) {
  const theta = angleSeen(x, y, goal.x0, goal.y0, goal.x1, goal.y1);
  if (theta <= 0) return 0.01;
  // Directions to both posts; an opponent covers the part of that angle his disc hides.
  const a0 = Math.atan2(goal.y0 - y, goal.x0 - x), a1 = Math.atan2(goal.y1 - y, goal.x1 - x);
  let lo = Math.min(a0, a1), hi = Math.max(a0, a1);
  let wrap = false;
  if (hi - lo > Math.PI) { // the mouth straddles the -PI/PI line
    wrap = true;
    [lo, hi] = [hi, lo + 2 * Math.PI];
  }
  const goalDistance = Math.hypot(goal.cx - x, goal.cy - y);
  let covered = 0;
  for (const o of opponents) {
    const dx = o.x - x, dy = o.y - y;
    const d = Math.hypot(dx, dy);
    if (d < 1 || d > goalDistance + o.radius) continue;
    let a = Math.atan2(dy, dx);
    if (wrap && a < 0) a += 2 * Math.PI;
    const half = Math.asin(Math.min(1, (o.radius + ballRadius * 0.5) / d));
    covered += Math.max(0, Math.min(hi, a + half) - Math.max(lo, a - half));
  }
  const coverage = clamp(covered / theta, 0, 1);
  const logit = -1.15 + 1.8 * theta + 0.15 * (Math.min(speed, 14) - 6) - 3.9 * coverage;
  return clamp(sigmoid(logit), 0.01, 0.97);
}

// Chance (0-1) of a shot on target going in: how far the nearest defender is from the point
// where it crosses the goal line, minus what he can run until the ball gets there (keeperGap,
// units), and how close to a post it goes (placement: 0 middle, 1 post).
export function expectedGoalOnTarget({ keeperGap, placement }) {
  if (keeperGap == null) return 0.97;
  return clamp(sigmoid(0.3 + 1.5 * clamp(keeperGap / 40, -3, 3) + 0.7 * clamp(placement, 0, 1)), 0.02, 0.98);
}

// Frames a ball at `speed` with `damping` per frame takes to travel `distance`, or Infinity.
function framesToTravel(distance, speed, damping) {
  if (distance <= 0) return 0;
  if (speed <= 0) return Infinity;
  if (damping >= 1) return distance / speed;
  const reach = (speed * damping) / (1 - damping);
  if (distance >= reach) return Infinity;
  return Math.log(1 - (distance * (1 - damping)) / (speed * damping)) / Math.log(damping);
}

// Rating from 1 to 10 of a player in one match: 6.0 plus what he did, each action weighted by how
// much it decides a game (a bit less per action in long matches, so a 15 minute game does not give
// everybody a 10), squeezed so that only a great game gets near 10 or 1, and the result.
export function playerRating(s, result) {
  if (s.frames < 30 * FPS) return null; // too little time to judge
  const failedPasses = s.passes - s.passesCompleted;
  const passShare = s.passes >= 4 ? (s.passesCompleted / s.passes - 0.7) * 1.2 : 0;
  const actions =
    1.1 * s.goals + 0.75 * s.assists + 0.35 * s.xG + 0.35 * s.xA
    + 0.2 * s.keyPasses + 0.15 * s.bigChancesCreated
    + 0.03 * s.passesCompleted - 0.05 * failedPasses + passShare
    + 0.08 * s.shotsOnTarget - 0.04 * (s.shots - s.shotsOnTarget)
    + 0.06 * s.recoveries + 0.12 * s.interceptions + 0.12 * s.tackles + 0.06 * s.clearances
    + 0.2 * s.blocks + 0.35 * s.saves
    + 0.12 * s.dribbles - 0.1 * s.dribbledPast + 0.03 * s.duelsWon - 0.04 * (s.duels - s.duelsWon)
    - 0.8 * s.ownGoals;
  const seconds = s.frames / FPS;
  const value = actions * (seconds > 360 ? Math.sqrt(360 / seconds) : 1);
  const squeezed = value >= 0 ? 3.6 * Math.tanh(value / 3.6) : 4.5 * Math.tanh(value / 4.5);
  return Math.round(clamp(6 + squeezed + 0.35 * result, 1, 10) * 10) / 10;
}

// In the whole replay a rating from few minutes is pulled towards 6.0: it counts in full only as
// the time played grows (at RATING_HALF_MINUTES, half of its distance from 6.0 is kept).
const RATING_HALF_MINUTES = 10;
function replayRating(average, frames) {
  const minutes = frames / FPS / 60;
  return Math.round((6 + (average - 6) * (minutes / (minutes + RATING_HALF_MINUTES))) * 10) / 10;
}

// Rates and shares derived from the counters of a player or a team.
function withRates(s) {
  return {
    ...s,
    minutes: s.frames / FPS / 60,
    passAccuracy: s.passes ? s.passesCompleted / s.passes : null,
    conversion: s.shots ? s.goals / s.shots : null,
    duelShare: s.duels ? s.duelsWon / s.duels : null,
  };
}

// trace(counter, playerName, amount, frame): every counter change, for tests and debugging.
export function createStatsCollector({ trace = null } = {}) {
  const matches = new Map(); // id -> match stats
  let current = null;
  let version = 0;
  const kicks = [];
  let pendingGoal = 0;
  const active = []; // the entries of the players on the field this frame
  let activeCount = 0;
  const starts = []; // the players reaching the ball this frame, farthest first

  function createMatch(id, state, frame) {
    const gameState = state?.gameState;
    return {
      id,
      start: frame,
      end: frame,
      field: fieldOf(gameState?.stadium ?? state?.stadium),
      red: gameState?.redScore ?? 0,
      blue: gameState?.blueScore ?? 0,
      teams: [null, createRecord("red"), createRecord("blue")],
      players: new Map(), // "<id>|<name>" -> record (one person: merged by name and team in matchResult)
      presence: new Map(), // name -> { frames, last }: frames with someone of that name on the field
      byId: new Map(), // player id -> entry { id, rec, team, disc, gap, touching, wasTouching, seen, kickFrame }
      shots: [],
      possession: {
        entry: null, start: 0, lastContact: 0, lastKick: -Infinity, needRelease: false,
        lastBallX: 0, lastBallY: 0,
        release: { valid: false, frame: 0, x: 0, y: 0, vx: 0, vy: 0, kicked: false, shot: null },
        passFrom: null, passFrame: 0, nextPassFrom: null, fromShot: null,
      },
      contest: null,
      dribble: null, // a duel won by the attacker who may still get past his opponent
      ball: { x: 0, y: 0, radius: 10, damping: 0.99 },
    };
  }

  function entryFor(m, player, team) {
    let entry = m.byId.get(player.id);
    const name = player.name ?? `#${player.id}`;
    if (!entry || entry.rec.name !== name) {
      const key = `${player.id}|${name}`;
      let rec = m.players.get(key);
      if (!rec) {
        rec = createRecord(name);
        m.players.set(key, rec);
      }
      let presence = m.presence.get(name);
      if (!presence) {
        presence = { frames: 0, last: -1 };
        m.presence.set(name, presence);
      }
      entry = { id: player.id, rec, presence, team, disc: null, gap: Infinity, touching: false, wasTouching: false, seen: -1, kickFrame: -1 };
      m.byId.set(player.id, entry);
    }
    return entry;
  }

  // Adds to a player's counter and to his team's (the team he is in when he does it).
  function bump(m, entry, field, amount = 1) {
    entry.rec[field] += amount;
    m.teams[entry.team][field] += amount;
    trace?.(field, entry.rec.name, amount, m.end);
  }

  const attackX = (m, team, x) => (x / m.field.width) * m.field.direction[team];
  const attackY = (m, team, y) => (y / m.field.height) * m.field.direction[team];

  function sampleHeat(m, entry, x, y) {
    const col = clamp(Math.floor(((attackX(m, entry.team, x) + 1) / 2) * HEAT_COLS), 0, HEAT_COLS - 1);
    const row = clamp(Math.floor(((attackY(m, entry.team, y) + 1) / 2) * HEAT_ROWS), 0, HEAT_ROWS - 1);
    const cell = row * HEAT_COLS + col;
    entry.rec.heat[cell]++;
    m.teams[entry.team].heat[cell]++;
  }

  // The defending player nearest his own goal: the keeper of the moment.
  function keeperOf(m, team) {
    const goal = m.field.ownGoal[team];
    let best = null, bestDistance = Infinity;
    for (let i = 0; i < activeCount; i++) {
      const e = active[i];
      if (e.team !== team) continue;
      const d = Math.hypot(e.disc.pos.x - goal.x, e.disc.pos.y - goal.y);
      if (d < bestDistance) {
        bestDistance = d;
        best = e;
      }
    }
    return best;
  }

  function opponentsOf(team) {
    const list = [];
    for (let i = 0; i < activeCount; i++) {
      const e = active[i];
      if (e.team !== team) list.push({ x: e.disc.pos.x, y: e.disc.pos.y, radius: e.disc.radius, entry: e });
    }
    return list;
  }

  function makeShot(m, entry, frame, x, y, speed, goal, onTarget, along, arrival) {
    const opponents = opponentsOf(entry.team);
    const xG = expectedGoal({ x, y, speed, goal, opponents, ballRadius: m.ball.radius });
    const half = Math.hypot(goal.x1 - goal.x0, goal.y1 - goal.y0) / 2;
    let xGOT = 0;
    if (onTarget) {
      // The defender nearest the point where the ball crosses the goal line.
      const t = clamp(0.5 + along / Math.max(1, Math.hypot(goal.x1 - goal.x0, goal.y1 - goal.y0)), 0, 1);
      const px = goal.x0 + (goal.x1 - goal.x0) * t, py = goal.y0 + (goal.y1 - goal.y0) * t;
      let gap = null;
      for (const o of opponents) {
        const reach = Math.hypot(o.x - px, o.y - py) - o.radius - m.ball.radius - PLAYER_TOP_SPEED * (Number.isFinite(arrival) ? arrival : 0);
        if (gap == null || reach < gap) gap = reach;
      }
      xGOT = expectedGoalOnTarget({ keeperGap: gap, placement: half ? Math.abs(along) / half : 0 });
    }
    return {
      frame,
      entry,
      team: entry.team,
      x: attackX(m, entry.team, x),
      y: attackY(m, entry.team, y),
      xG,
      xGOT,
      onTarget,
      nearPost: Math.abs(along) <= half + m.ball.radius, // wide, but by less than a ball
      arrival: frame + (Number.isFinite(arrival) ? Math.ceil(arrival) : 0),
      outcome: null,
      passer: null,
      defender: null,
    };
  }

  // Whether the ball, released at (x, y) with speed (vx, vy) by `entry`, is a shot: in the
  // attacking half, headed to the opponent goal line and fast enough to get there.
  function evaluateShot(m, entry, frame, x, y, vx, vy) {
    const speed = Math.hypot(vx, vy);
    if (speed < SHOT_MIN_SPEED || attackX(m, entry.team, x) < -0.1) return null;
    let best = null;
    for (const goal of m.field.goals) {
      if (goal.team === entry.team) continue;
      const ex = goal.x1 - goal.x0, ey = goal.y1 - goal.y0;
      const denom = vx * ey - vy * ex;
      if (Math.abs(denom) < 1e-9) continue;
      const t = ((goal.x0 - x) * ey - (goal.y0 - y) * ex) / denom; // frames of straight travel
      if (t <= 0) continue;
      const u = ((goal.x0 - x) * vy - (goal.y0 - y) * vx) / denom; // 0..1 between the posts
      const length = Math.hypot(ex, ey);
      const along = (u - 0.5) * length;
      const half = length / 2;
      const onTarget = Math.abs(along) <= half - m.ball.radius * 0.5;
      if (!onTarget && Math.abs(along) > half + Math.max(60, half)) continue;
      const distance = t * speed;
      if (distance > 1.15 * m.field.width * 2) continue;
      const arrival = framesToTravel(distance, speed, m.ball.damping);
      if (!Number.isFinite(arrival)) continue; // it would stop before the goal line
      const score = (onTarget ? 0 : 1000) + Math.abs(along);
      if (!best || score < best.score) best = { goal, onTarget, along, arrival, score };
    }
    if (!best) return null;
    return makeShot(m, entry, frame, x, y, speed, best.goal, best.onTarget, best.along, best.arrival);
  }

  // A shot from (x, y) that is known to have gone in (a slow push, a bounce off a wall...).
  function goalShot(m, entry, frame, x, y, speed) {
    let goal = null, distance = Infinity;
    for (const g of m.field.goals) {
      if (g.team === entry.team) continue;
      const d = Math.hypot(g.cx - x, g.cy - y);
      if (d < distance) {
        distance = d;
        goal = g;
      }
    }
    if (!goal) return null;
    return makeShot(m, entry, frame, x, y, speed, goal, true, 0, framesToTravel(distance, Math.max(speed, 1), m.ball.damping));
  }

  // The shot ends with `outcome`: counted for the shooter, his passer and the defender.
  function recordShot(m, shot, outcome, possession) {
    shot.outcome = outcome;
    const shooter = shot.entry;
    bump(m, shooter, "shots");
    bump(m, shooter, "xG", shot.xG);
    if (outcome === "goal" || outcome === "saved") {
      bump(m, shooter, "shotsOnTarget");
      bump(m, shooter, "xGOT", shot.xGOT);
    } else {
      shot.xGOT = 0;
    }
    const passer = possession?.passFrom;
    if (passer && shot.frame - possession.passFrame <= CHANCE_FRAMES) {
      shot.passer = passer;
      bump(m, passer, "keyPasses");
      bump(m, passer, "xA", shot.xG);
      if (shot.xG >= BIG_CHANCE_XG) bump(m, passer, "bigChancesCreated");
    }
    m.shots.push(shot);
  }

  function recovery(m, entry) {
    bump(m, entry, "recoveries");
  }

  function duel(m, winner, loser) {
    bump(m, winner, "duels");
    bump(m, loser, "duels");
    bump(m, winner, "duelsWon");
  }

  const ahead = (m, a, b) => !!a.disc && !!b.disc
    && (a.disc.pos.x - b.disc.pos.x) * m.field.direction[a.team] > AHEAD_DISTANCE;

  // A duel is over: the team that has the ball now won it. A short brush where the player with
  // the ball keeps it is not a duel; the ball taken from him is, however quick.
  function resolveContest(m) {
    const c = m.contest;
    m.contest = null;
    if (!c) return;
    const holder = m.possession.entry;
    if (!holder) return; // a goal or a loose ball: nobody won it
    const winner = holder.team === c.a.team ? c.a : c.b;
    const loser = winner === c.a ? c.b : c.a;
    const brief = c.last - c.start < MIN_CONTEST;
    if (c.attacker && winner === c.defender) {
      duel(m, winner, loser);
      bump(m, winner, "tackles");
    } else if (!brief) {
      duel(m, winner, loser);
      // Kept by the attacker: a dribble once he gets past his opponent with it (checkDribble).
      if (winner === c.attacker && !c.aheadAtStart) {
        // If his opponent touched it during the duel, winning it back already counted as a play.
        const counted = m.possession.start > c.start;
        m.dribble = { attacker: winner, defender: loser, counted, until: m.end + DRIBBLE_FRAMES };
        checkDribble(m, m.end);
      }
    }
  }

  function checkDribble(m, frame) {
    const d = m.dribble;
    if (!d) return;
    if (m.possession.entry !== d.attacker || frame > d.until) m.dribble = null;
    else if (ahead(m, d.attacker, d.defender)) {
      bump(m, d.attacker, "dribbles");
      // The dribble, on top of what he does with the ball next.
      if (!d.counted) bump(m, d.attacker, "touches");
      bump(m, d.defender, "dribbledPast");
      m.dribble = null;
    }
  }

  // Whether a duel between a and b is going on (or just ended): their touches are part of it.
  const contested = (m, a, b, frame) => {
    const c = m.contest;
    return !!c && frame - c.last <= CONTEST_END && (c.a === a || c.b === a) && (c.a === b || c.b === b);
  };

  const isClearance = (m, holder, release) => release.kicked
    && attackX(m, holder.team, release.x) < -1 / 3
    && release.vx * m.field.direction[holder.team] > 0.5;

  // The possession of the player with the ball ends: `next` touched it (null: a goal, the end of
  // the match...). Decides what his last release was and what `next`'s touch is.
  function endPossession(m, next, frame, ballX, ballY) {
    const pos = m.possession;
    const holder = pos.entry;
    if (!holder) return;
    const release = pos.release.valid ? pos.release : null;
    // A shot is a kick (a push headed to goal is only a shot when it scores: see scoreGoal).
    const shot = release?.kicked ? release.shot : null;
    const sameTeam = !!next && next.team === holder.team;
    const sinceRelease = release ? frame - release.frame : 0;
    const travel = release ? Math.hypot(ballX - release.x, ballY - release.y) : 0;
    if (shot) {
      const over = frame > shot.arrival + SHOT_MISS_FRAMES;
      if (!next || over) {
        recordShot(m, shot, shot.onTarget ? "post" : "off", pos);
        if (next && (!sameTeam || sinceRelease > LOOSE_FRAMES)) recovery(m, next);
        return;
      }
      if (!sameTeam) {
        if (keeperOf(m, next.team) === next) {
          if (!shot.onTarget) {
            // Going wide anyway: the keeper only collects it.
            recordShot(m, shot, "off", pos);
            recovery(m, next);
            return;
          }
          bump(m, next, "saves");
          bump(m, next, "xGOTSaved", shot.xGOT);
          recordShot(m, shot, "saved", pos);
          shot.defender = next;
          pos.fromShot = shot; // read by startPossession
          return;
        }
        if (shot.onTarget || shot.nearPost) {
          bump(m, next, "blocks");
          recordShot(m, shot, "blocked", pos);
          shot.defender = next;
          pos.fromShot = shot;
          return;
        }
        // Cut out far from the goal mouth: a ball played forward and intercepted, below.
      }
      // A teammate got it on its way: a cross or a pass, below.
    }
    if (!next) {
      if (release && isClearance(m, holder, release)) bump(m, holder, "clearances");
      return;
    }
    const passLike = !!release && (release.kicked || travel >= PASS_MIN_TRAVEL);
    if (sameTeam) {
      if (passLike && sinceRelease <= PASS_MAX_FRAMES) {
        bump(m, holder, "passes");
        bump(m, holder, "passesCompleted");
        pos.nextPassFrom = holder; // read by startPossession
      } else if (sinceRelease > LOOSE_FRAMES) {
        recovery(m, next);
      }
      return;
    }
    // Still at his feet, or fighting for it: the duel decides (tackle or not).
    if (!release || contested(m, holder, next, frame)) return;
    if (passLike) {
      if (isClearance(m, holder, release)) {
        bump(m, holder, "clearances");
        recovery(m, next);
        return;
      }
      bump(m, holder, "passes");
      if (sinceRelease <= INTERCEPT_FRAMES) bump(m, next, "interceptions");
      else recovery(m, next);
      return;
    }
    recovery(m, next);
  }

  function startPossession(m, entry, frame, ballX, ballY) {
    const pos = m.possession;
    const passer = pos.nextPassFrom ?? null;
    const fromShot = pos.fromShot && pos.fromShot.defender === entry ? pos.fromShot : null;
    pos.entry = entry;
    pos.start = frame;
    pos.lastContact = frame;
    pos.lastKick = -Infinity;
    pos.needRelease = true;
    pos.release.valid = false;
    pos.lastBallX = ballX;
    pos.lastBallY = ballY;
    pos.passFrom = passer;
    pos.passFrame = frame;
    pos.nextPassFrom = null;
    pos.fromShot = fromShot;
  }

  function resetPossession(m) {
    const pos = m.possession;
    pos.entry = null;
    pos.release.valid = false;
    pos.needRelease = false;
    pos.passFrom = null;
    pos.nextPassFrom = null;
    pos.fromShot = null;
    m.contest = null;
    m.dribble = null;
  }

  // "touches" counts plays, not contacts: one each time the ball becomes his (receiving, carrying
  // and passing or shooting it are that one), and one more per dribble (see checkDribble).
  function touch(m, entry, frame, kicked, ballX, ballY) {
    if (kicked) {
      bump(m, entry, "kicks");
      entry.kickFrame = frame;
    }
    const pos = m.possession;
    if (pos.entry !== entry) {
      bump(m, entry, "touches");
      endPossession(m, entry, frame, ballX, ballY);
      startPossession(m, entry, frame, ballX, ballY);
    } else {
      // His own shot coming back to him (wide, off the post...): it is over.
      const release = pos.release;
      if (release.valid && release.kicked && release.shot && frame > release.shot.arrival) {
        recordShot(m, release.shot, release.shot.onTarget ? "post" : "off", pos);
        pos.passFrom = null; // the pass that set it up counted already
        bump(m, entry, "touches"); // the shot was one play, collecting it starts another
      }
      pos.lastContact = frame;
      pos.lastBallX = ballX;
      pos.lastBallY = ballY;
      release.valid = false;
      pos.needRelease = true;
    }
    if (kicked) pos.lastKick = frame;
  }

  function scoreGoal(m, team, frame) {
    const pos = m.possession;
    const holder = pos.entry;
    // Who the replay player names for this goal.
    const deflected = pos.fromShot && pos.fromShot.defender === holder && frame - pos.start <= GOAL_AFTER_SAVE_FRAMES
      && pos.fromShot.team === team;
    m.lastGoal = !holder ? null : {
      frame,
      scorer: holder.team !== team && deflected ? pos.fromShot.entry.rec.name : holder.rec.name,
      ownGoal: holder.team !== team && !deflected,
    };
    if (holder && holder.team === team) {
      const release = pos.release.valid ? pos.release : null;
      let shot = release?.shot ?? null;
      if (!shot) {
        shot = release
          ? goalShot(m, holder, release.frame, release.x, release.y, Math.hypot(release.vx, release.vy))
          : goalShot(m, holder, pos.lastContact, pos.lastBallX, pos.lastBallY, 2);
      }
      if (shot) {
        shot.onTarget = true;
        if (!shot.xGOT) shot.xGOT = Math.max(shot.xG, 0.5);
        recordShot(m, shot, "goal", pos);
      }
      bump(m, holder, "goals");
      // The pass that set up the shot (recordShot found it, with the key pass) is the assist.
      if (shot?.passer) bump(m, shot.passer, "assists");
      else if (!shot && pos.passFrom && frame - pos.passFrame <= CHANCE_FRAMES) bump(m, pos.passFrom, "assists");
    } else if (holder) {
      const saved = pos.fromShot;
      if (saved && saved.defender === holder && frame - pos.start <= GOAL_AFTER_SAVE_FRAMES && saved.team === team) {
        // A deflection that went in anyway: the shooter's goal.
        bump(m, holder, saved.outcome === "saved" ? "saves" : "blocks", -1);
        if (saved.outcome === "saved") bump(m, holder, "xGOTSaved", -saved.xGOT);
        else {
          saved.xGOT = Math.max(saved.xG, 0.5);
          bump(m, saved.entry, "shotsOnTarget");
          bump(m, saved.entry, "xGOT", saved.xGOT);
        }
        saved.onTarget = true;
        saved.outcome = "goal";
        bump(m, saved.entry, "goals");
        if (saved.passer) bump(m, saved.passer, "assists");
      } else {
        bump(m, holder, "ownGoals");
      }
    }
    resetPossession(m);
  }

  const collector = {
    get version() {
      return version;
    },

    // A match starts (the game is on in `state` at `frame`).
    beginMatch(id, state, frame) {
      if (current) collector.endMatch(frame);
      current = createMatch(id, state, frame);
      matches.set(id, current);
      kicks.length = 0;
      pendingGoal = 0;
      version++;
    },

    endMatch(frame) {
      const m = current;
      if (!m) return;
      const ball = m.ball;
      endPossession(m, null, frame, ball.x, ball.y);
      resolveContest(m);
      resetPossession(m);
      m.end = Math.max(m.end, frame);
      current = null;
      version++;
    },

    // A match that turned out never to be played (started and stopped in the same frame).
    discardMatch(id) {
      if (current?.id === id) current = null;
      matches.delete(id);
      version++;
    },

    // From onPlayerBallKick: applied with the frame it happened in.
    kick(playerId) {
      if (current) kicks.push(playerId);
    },

    // From onTeamGoal: `team` scored.
    goal(team) {
      if (current) pendingGoal = team;
    },

    // The goal scored at `frameNo`, if any: { frame, scorer, ownGoal }.
    lastGoal: (frameNo) => (current?.lastGoal?.frame === frameNo ? current.lastGoal : null),

    // One analyzed frame: the room after it was simulated and its events applied.
    frame(frameNo, state) {
      const m = current;
      const gameState = state?.gameState;
      if (!m || !gameState) {
        kicks.length = 0;
        pendingGoal = 0;
        return;
      }
      m.end = frameNo;
      m.red = gameState.redScore;
      m.blue = gameState.blueScore;
      if (gameState.pauseGameTickCounter > 0) return;
      const ball = gameState.physicsState?.discs?.[0];
      if (!ball) return;
      const bx = ball.pos.x, by = ball.pos.y, br = ball.radius;
      m.ball.x = bx;
      m.ball.y = by;
      m.ball.radius = br;
      m.ball.damping = ball.damping ?? 0.99;
      const live = gameState.state === 0 || gameState.state === 1; // before kick-off or playing
      const playing = gameState.state === 1;
      const sampleHeatNow = playing && frameNo % HEAT_EVERY === 0;
      version++;

      activeCount = 0;
      let redOn = false, blueOn = false;
      for (const player of state.players) {
        const team = player.team?.id;
        if (team !== 1 && team !== 2) continue;
        const disc = player.disc;
        if (!disc) continue;
        const entry = entryFor(m, player, team);
        entry.team = team;
        entry.disc = disc;
        entry.seen = frameNo;
        entry.rec.frames++;
        entry.rec.teamFrames[team]++;
        if (entry.presence.last !== frameNo) {
          entry.presence.last = frameNo;
          entry.presence.frames++;
        }
        if (team === 1) redOn = true;
        else blueOn = true;
        const dx = disc.pos.x - bx, dy = disc.pos.y - by;
        entry.gap = Math.sqrt(dx * dx + dy * dy) - disc.radius - br;
        entry.wasTouching = entry.touching;
        entry.touching = live && entry.gap <= TOUCH_GAP;
        if (sampleHeatNow) sampleHeat(m, entry, disc.pos.x, disc.pos.y);
        active[activeCount++] = entry;
      }
      if (redOn) m.teams[1].frames++;
      if (blueOn) m.teams[2].frames++;

      const pos = m.possession;
      if (live) {
        // The player with the ball who keeps touching it is dribbling: no release yet (unless he
        // has just kicked it).
        const holderBefore = pos.entry;
        if (holderBefore && holderBefore.seen === frameNo && holderBefore.touching && holderBefore.wasTouching
          && frameNo - pos.lastKick > KICK_RELEASE_FRAMES) {
          pos.lastContact = frameNo;
          pos.lastBallX = bx;
          pos.lastBallY = by;
          pos.release.valid = false;
          pos.needRelease = true;
        }
        // Kicks happened during this frame's step, before the touches seen after it.
        for (let i = 0; i < kicks.length; i++) {
          const entry = m.byId.get(kicks[i]);
          if (entry && entry.seen === frameNo) touch(m, entry, frameNo, true, bx, by);
        }
        // Players reaching the ball this frame, the nearest last: he ends up with it.
        let startCount = 0;
        for (let i = 0; i < activeCount; i++) {
          const entry = active[i];
          if (!entry.touching || entry.wasTouching || entry.kickFrame === frameNo) continue;
          let j = startCount++;
          while (j > 0 && starts[j - 1].gap < entry.gap) {
            starts[j] = starts[j - 1];
            j--;
          }
          starts[j] = entry;
        }
        for (let i = 0; i < startCount; i++) touch(m, starts[i], frameNo, false, bx, by);
        // Two at the ball and the one who had it last leaves it: the other one has it now.
        if (pos.entry && !(pos.entry.seen === frameNo && pos.entry.touching)) {
          let stayer = null;
          for (let i = 0; i < activeCount; i++) {
            const entry = active[i];
            if (entry.touching && entry !== pos.entry && (!stayer || entry.gap < stayer.gap)) stayer = entry;
          }
          if (stayer) touch(m, stayer, frameNo, false, bx, by);
        }

        // The ball left the player with it (or was just kicked): what it does from here decides
        // what that was (a pass, a shot...).
        if (pos.entry && pos.needRelease && (pos.entry.seen !== frameNo || !pos.entry.touching || pos.lastKick === frameNo)) {
          const release = pos.release;
          release.valid = true;
          release.frame = frameNo;
          release.x = bx;
          release.y = by;
          release.vx = ball.speed.x;
          release.vy = ball.speed.y;
          release.kicked = frameNo - pos.lastKick <= KICK_RELEASE_FRAMES;
          release.shot = pos.entry.seen === frameNo ? evaluateShot(m, pos.entry, frameNo, bx, by, ball.speed.x, ball.speed.y) : null;
          pos.needRelease = false;
        }

        // Duels: the nearest player of each team, both next to the ball. The one whose team had
        // the ball when it started attacks, the other one challenges.
        let nearRed = null, nearBlue = null;
        for (let i = 0; i < activeCount; i++) {
          const entry = active[i];
          if (entry.gap > CONTEST_GAP) continue;
          if (entry.team === 1) {
            if (!nearRed || entry.gap < nearRed.gap) nearRed = entry;
          } else if (!nearBlue || entry.gap < nearBlue.gap) {
            nearBlue = entry;
          }
        }
        const holder = pos.entry;
        const c = m.contest;
        if (nearRed && nearBlue) {
          if (c && c.a === nearRed && c.b === nearBlue) {
            c.last = frameNo;
          } else {
            resolveContest(m);
            const attacker = holder ? (holder.team === 1 ? nearRed : nearBlue) : null;
            const defender = attacker ? (attacker === nearRed ? nearBlue : nearRed) : null;
            m.contest = {
              a: nearRed, b: nearBlue, attacker, defender, start: frameNo, last: frameNo,
              aheadAtStart: !!attacker && ahead(m, attacker, defender),
            };
          }
        } else if (c && frameNo - c.last > CONTEST_END) {
          resolveContest(m);
        }

        checkDribble(m, frameNo);

        if (playing && holder) {
          holder.rec.possessionFrames++;
          m.teams[holder.team].possessionFrames++;
        }
      } else if (pos.entry && gameState.state === 3) {
        // Time is up: the ball is not played any more.
        endPossession(m, null, frameNo, bx, by);
        resolveContest(m);
        resetPossession(m);
      }
      kicks.length = 0;
      if (pendingGoal) {
        scoreGoal(m, pendingGoal, frameNo);
        pendingGoal = 0;
      }
    },

    // Statistics of match `id`, or of every match together when id is null:
    // { matchIds, field, score: { red, blue }, frames, teams: [null, red, blue], players, shots }.
    // Players: [{ key, name, team, rating, minutes, ...counters, passAccuracy, conversion,
    // duelShare, heat }], best first (key: playerKey(team, name)). Shots: [{ player, playerKey,
    // team, matchId, frame, x, y, xG, xGOT, onTarget, outcome, bigChance, assistedBy }] (x, y:
    // normalized, attacking to the right).
    summarize(id = null) {
      const list = id == null ? [...matches.values()] : (matches.has(id) ? [matches.get(id)] : []);
      return summarizeMatches(list, id == null);
    },

    matchIds: () => [...matches.keys()],
  };

  return collector;
}

// One match's players and shots as the UI reads them.
function matchResult(m) {
  const result = (team) => {
    const diff = team === 1 ? m.red - m.blue : m.blue - m.red;
    return Math.sign(diff);
  };
  // One row per person: the records of the same name in the same team (who left and joined
  // again...). The same name in both teams is two people.
  const people = new Map(); // "<team>:<name>" -> { rec, team }
  for (const rec of m.players.values()) {
    const team = rec.teamFrames[1] >= rec.teamFrames[2] ? 1 : 2;
    const key = playerKey(team, rec.name);
    let person = people.get(key);
    if (!person) {
      person = { key, team, rec: createRecord(rec.name) };
      people.set(key, person);
    }
    addRecord(person.rec, rec);
  }
  const players = [...people.values()].map(({ key, team, rec }) => {
    // Two at once with the same name were on the field at the same time, not one after the other.
    rec.frames = Math.min(rec.frames, m.presence.get(rec.name)?.frames ?? rec.frames);
    return { key, rec, team, rating: playerRating(rec, result(team)) };
  });
  const shots = m.shots.map((shot) => ({
    player: shot.entry.rec.name,
    playerKey: playerKey(shot.team, shot.entry.rec.name),
    team: shot.team,
    matchId: m.id,
    frame: shot.frame,
    x: shot.x,
    y: shot.y,
    xG: shot.xG,
    xGOT: shot.xGOT,
    onTarget: shot.outcome === "goal" || shot.outcome === "saved",
    outcome: shot.outcome,
    bigChance: shot.xG >= BIG_CHANCE_XG,
    assistedBy: shot.passer?.rec.name ?? null,
  }));
  return { players, shots };
}

function addCounters(target, source) {
  for (const name of COUNTERS) target[name] += source[name];
}

function addHeat(target, source) {
  for (let i = 0; i < target.length; i++) target[i] += source[i];
}

function addRecord(target, source) {
  addCounters(target, source);
  addHeat(target.heat, source.heat);
  target.teamFrames[1] += source.teamFrames[1];
  target.teamFrames[2] += source.teamFrames[2];
}

// Who a row of the players table is: a name in a team (team 0: the name alone, whole replay).
export const playerKey = (team, name) => `${team}:${name}`;

// byName: one row per name across both teams (the whole replay) instead of per name and team.
function summarizeMatches(list, byName) {
  const teams = [null, createRecord("red"), createRecord("blue")];
  const players = new Map(); // key -> { rec, sides, sidePossession, ratingSum, ratingFrames }
  const shots = [];
  let red = 0, blue = 0, frames = 0;
  let field = null, fieldFrames = -1;
  for (const m of list) {
    red += m.red;
    blue += m.blue;
    const length = Math.max(0, m.end - m.start);
    frames += length;
    if (length > fieldFrames) {
      fieldFrames = length;
      field = m.field;
    }
    for (const team of [1, 2]) {
      addCounters(teams[team], m.teams[team]);
      addHeat(teams[team].heat, m.teams[team].heat);
    }
    const result = matchResult(m);
    shots.push(...(byName
      ? result.shots.map((shot) => ({ ...shot, playerKey: playerKey(0, shot.player) }))
      : result.shots));
    const matchFrames = new Map(); // total -> frames it got in this match
    for (const { key, team, rec, rating } of result.players) {
      const totalKey = byName ? playerKey(0, rec.name) : key;
      let total = players.get(totalKey);
      if (!total) {
        total = { rec: createRecord(rec.name), sides: new Set(), sidePossession: 0, ratingSum: 0, ratingFrames: 0 };
        players.set(totalKey, total);
      }
      addRecord(total.rec, rec);
      matchFrames.set(total, (matchFrames.get(total) ?? 0) + rec.frames);
      if (rec.frames > 0) {
        total.sides.add(team);
        total.sidePossession += m.teams[team].possessionFrames;
      }
      if (rating != null) {
        total.ratingSum += rating * rec.frames;
        total.ratingFrames += rec.frames;
      }
    }
    // The same name in both teams at once: that time on the field counts once.
    for (const [total, got] of matchFrames) {
      total.rec.frames -= Math.max(0, got - (m.presence.get(total.rec.name)?.frames ?? got));
    }
  }
  const teamPossession = teams[1].possessionFrames + teams[2].possessionFrames;
  const summarizeTeam = (team) => ({
    ...withRates(teams[team]),
    team,
    score: team === 1 ? red : blue,
    possession: teamPossession ? teams[team].possessionFrames / teamPossession : null,
  });
  const playerList = [...players.values()]
    .filter(({ rec }) => rec.frames > 0)
    .map(({ rec, sides, sidePossession, ratingSum, ratingFrames }) => {
      const team = sides.size === 1 ? [...sides][0] : 0;
      // In both teams: his share of the possession of the teams he was in, match by match.
      const teamPossessionFrames = team ? teams[team].possessionFrames : sidePossession;
      return {
        ...withRates(rec),
        key: playerKey(byName ? 0 : team, rec.name),
        team,
        rating: !ratingFrames ? null
          : byName ? replayRating(ratingSum / ratingFrames, ratingFrames)
            : Math.round((ratingSum / ratingFrames) * 10) / 10,
        possession: teamPossessionFrames ? rec.possessionFrames / teamPossessionFrames : null,
      };
    })
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.frames - a.frames);
  return {
    matchIds: list.map((m) => m.id),
    field: field ?? fieldOf(null),
    score: { red, blue },
    frames,
    teams: [null, summarizeTeam(1), summarizeTeam(2)],
    players: playerList,
    shots: shots.sort((a, b) => a.matchId - b.matchId || a.frame - b.frame),
  };
}
