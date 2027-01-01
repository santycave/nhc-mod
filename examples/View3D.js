// Arcos 3D con red física y grosor en las fichas. Ejemplo de app.setView3D y app.add3D.
module.exports = function (API) {
  const { Plugin, VariableType, AllowFlags } = API;
  Object.setPrototypeOf(this, Plugin.prototype);
  Plugin.call(this, "View3D", false, {
    version: "2.0",
    author: "santycave",
    description: "Vista 3D: cancha inclinada, fichas con grosor y arcos con red (solo en tu pantalla).",
    allowFlags: AllowFlags.CreateRoom | AllowFlags.JoinRoom,
  });
  const integer = (name, value, min, max, step, description) =>
    this.defineVariable({ name, description, value, type: VariableType.Integer, range: { min, max, step } });
  integer("tilt", 30, 0, 45, 1, "Inclinación en grados.");
  integer("thickness", 80, 0, 200, 10, "Grosor de las fichas (% del radio).");
  this.defineVariable({ name: "goals", description: "Arcos 3D.", type: VariableType.Boolean, value: true });
  this.defineVariable({ name: "toggleKeys", description: "Teclas para prender o apagar la vista 3D.", type: VariableType.Keys, value: ["F8"] });
};

// Red: COLS tramos alrededor del contorno (costado, fondo, costado) y ROWS de alto.
const COLS = 20, ROWS = 5, W = COLS + 1, NODES = W * (ROWS + 1);
const SPRING = 90; // vuelta al reposo
const LINK = 260; // tensión entre nodos vecinos
const DAMPING = 5;
const STEP = 0.008; // paso máximo de la simulación (s)
const SLACK = 4; // cuánto cede la red bajo algo apoyado (unidades del mapa)
const MAX_STRETCH = 18; // más que esto, lo que empuja pasa de largo (los jugadores la atraviesan)
const KICK = 40; // fuerza del pelotazo
const NET_STYLE = { color: 0xffffff, width: 0.8, alpha: 0.35 };

// Disco del mapa (ni pelota ni jugador) más cercano a un punto; -1 si no hay ninguno cerca.
function nearestDisc(discs, point, taken) {
  let best = -1, bestDistance = 60;
  discs.forEach((disc, i) => {
    if (i === 0 || i === taken || disc.playerId != null) return;
    const distance = Math.hypot(disc.pos.x - point.x, disc.pos.y - point.y);
    if (distance < bestDistance) { best = i; bestDistance = distance; }
  });
  return best;
}

// Contorno de la red visto desde arriba, en (along, out): a lo largo de la línea de gol y hacia
// atrás. Sale de los vértices que el mapa tiene detrás del arco.
function netOutline(vertices, p0, tx, ty, nx, ny, len) {
  const behind = [];
  for (const { pos } of vertices) {
    const along = (pos.x - p0.x) * tx + (pos.y - p0.y) * ty;
    const out = (pos.x - p0.x) * nx + (pos.y - p0.y) * ny;
    if (along > -25 && along < len + 25 && out > 2 && out <= 80) behind.push({ along, out });
  }
  const depth = behind.reduce((max, v) => Math.max(max, v.out), 0) || 30;
  const back = behind.filter((v) => v.out > depth - 1).map((v) => v.along);
  const clamp = (value) => Math.min(len / 3, Math.max(0, value));
  const inset0 = back.length ? clamp(Math.min(...back)) : depth * 0.7;
  const inset1 = back.length ? clamp(len - Math.max(...back)) : depth * 0.7;
  const shoulder = (inset, isSide) => {
    const outs = behind.filter((v) => v.out < depth - 1 && isSide(v.along)).map((v) => v.out);
    if (outs.length) return Math.max(...outs);
    return inset < 1 ? depth : depth * 0.3;
  };
  const side0 = shoulder(inset0, (along) => along < len / 4);
  const side1 = shoulder(inset1, (along) => along > (len * 3) / 4);

  const curve = (a, control, b) =>
    Array.from({ length: 8 }, (_, i) => {
      const t = (i + 1) / 8, u = 1 - t;
      return [0, 1].map((k) => u * u * a[k] + 2 * u * t * control[k] + t * t * b[k]);
    });
  const path = [
    [0, 0], [0, side0],
    ...curve([0, side0], [0, depth], [inset0, depth]),
    [len - inset1, depth],
    ...curve([len - inset1, depth], [len, depth], [len, side1]),
    [len, 0],
  ];
  // COLS + 1 puntos repartidos parejo sobre el contorno.
  const lengths = [0];
  for (let i = 1; i < path.length; i++)
    lengths.push(lengths[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  let segment = 1;
  const points = Array.from({ length: W }, (_, c) => {
    const at = (lengths[lengths.length - 1] * c) / COLS;
    while (segment < path.length - 1 && lengths[segment] < at) segment++;
    const t = (at - lengths[segment - 1]) / (lengths[segment] - lengths[segment - 1] || 1);
    return [0, 1].map((k) => path[segment - 1][k] + (path[segment][k] - path[segment - 1][k]) * t);
  });
  return { depth, points };
}

// Posición de reposo de cada nodo (se rehace solo si se mueve un poste).
function shapeNet(net, p0, p1, vertices) {
  const len = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
  const tx = (p1.x - p0.x) / len, ty = (p1.y - p0.y) / len;
  let nx = -ty, ny = tx;
  if (nx * (p0.x + p1.x) + ny * (p0.y + p1.y) < 0) { nx = -nx; ny = -ny; } // hacia afuera de la cancha
  const { depth, points } = netOutline(vertices, p0, tx, ty, nx, ny, len);
  const height = Math.min(90, Math.max(30, len * 0.5));
  const world = (along, out) => [p0.x + tx * along + nx * out, p0.y + ty * along + ny * out];
  points.forEach(([along, out], c) => {
    // Normal del contorno, siempre hacia afuera de la red.
    const a = points[Math.max(0, c - 1)], b = points[Math.min(COLS, c + 1)];
    const size = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const na = -(b[1] - a[1]) / size, no = (b[0] - a[0]) / size;
    net.normX[c] = tx * na + nx * no;
    net.normY[c] = ty * na + ny * no;
    net.crossbar[c] = [...world(Math.min(len, Math.max(0, along)), 0), height];
    for (let r = 0; r <= ROWS; r++) {
      const [x, y] = world(along, out * (1 - (0.25 * r) / ROWS)); // el fondo se inclina hacia adentro
      net.restX[r * W + c] = x;
      net.restY[r * W + c] = y;
    }
  });
  const corners = [world(0, 0), world(len, 0), world(0, depth), world(len, depth)];
  Object.assign(net, {
    p0: { x: p0.x, y: p0.y }, p1: { x: p1.x, y: p1.y }, nx, ny, height,
    center: world(len / 2, depth / 2),
    radius: Math.max(len, depth) / 2 + height,
    lean: depth * 0.25,
    nearY: Math.max(...corners.map((c) => c[1])),
    minX: Math.min(...corners.map((c) => c[0])), maxX: Math.max(...corners.map((c) => c[0])),
    minY: Math.min(...corners.map((c) => c[1])), maxY: Math.max(...corners.map((c) => c[1])),
    revision: ++revisions,
  });
}

// Número de versión del dibujo de una red: nunca se repite, ni entre estadios distintos.
let revisions = 0;

function createNet(goal, vertices, discs, id) {
  const first = nearestDisc(discs, goal.p0, -1);
  const second = nearestDisc(discs, goal.p1, first);
  const net = {
    id, first, second, revision: 0, awake: false,
    post: discs[first]?.radius ?? discs[second]?.radius ?? 7,
    normX: new Float32Array(W), normY: new Float32Array(W), crossbar: new Array(W),
    restX: new Float32Array(NODES), restY: new Float32Array(NODES),
    // off: cuánto se salió cada nodo, sobre su normal; drawn: lo último que se dibujó.
    off: new Float32Array(NODES), vel: new Float32Array(NODES), drawn: new Float32Array(NODES),
    low: new Float32Array(NODES), high: new Float32Array(NODES),
    contacts: new Map(), // índice de disco -> { sides, side, speed }
  };
  shapeNet(net, discs[first]?.pos ?? goal.p0, discs[second]?.pos ?? goal.p1, vertices);
  return net;
}

// Límites que cada disco le pone a la red, y el golpe cuando la pelota llega con velocidad.
function touchNet(net, disc, index, thickness) {
  const { x, y } = disc.pos, radius = disc.radius, reach = radius + MAX_STRETCH;
  if (
    x < net.minX - reach || x > net.maxX + reach || y < net.minY - reach || y > net.maxY + reach ||
    (x - net.p0.x) * net.nx + (y - net.p0.y) * net.ny < -radius / 2 // del todo delante de la línea de gol
  ) {
    net.contacts.delete(index);
    return false;
  }
  let contact = net.contacts.get(index);
  // sides, por tramo: -1 adentro, 1 afuera, 2 ya lo atravesó (0: sin datos).
  if (!contact) net.contacts.set(index, (contact = { sides: new Int8Array(W), side: 0, speed: 0 }));
  const { sides } = contact;

  const isPlayer = disc.playerId != null;
  const top = isPlayer ? Math.max(radius, (radius * thickness) / 100) : radius;
  const ext = radius + SLACK;
  let touched = false, nearest = 0, best = Infinity, signed = 0;
  for (let c = 1; c < COLS; c++) {
    const base = W + c; // fila 1: a la altura de las fichas
    const dx1 = x - net.restX[base], dy1 = y - net.restY[base];
    const w1 = dx1 * net.normX[c] + dy1 * net.normY[c];
    const distance = dx1 * dx1 + dy1 * dy1;
    if (distance < best) { best = distance; nearest = c; signed = w1; }
    // El lado se decide mientras no la toca y después queda fijo.
    if (!sides[c] || distance >= (ext + net.lean) ** 2) sides[c] = w1 > 0 ? 1 : -1;
    else if (sides[c] * w1 < 0) sides[c] = 2; // el centro pasó la red: la suelta hasta alejarse
    const side = sides[c];
    if (side === 2) continue;
    for (let r = 1; r <= ROWS; r++) {
      const i = r * W + c, z = (net.height * r) / ROWS;
      const dx = x - net.restX[i], dy = y - net.restY[i];
      const w = dx * net.normX[c] + dy * net.normY[c];
      const along2 = Math.max(0, dx * dx + dy * dy - w * w);
      const dz = z - Math.min(top, Math.max(radius, z));
      const inside = ext * ext - along2 - dz * dz;
      if (inside <= 0) continue;
      let limit = w - side * Math.sqrt(inside); // hasta dónde tiene que correrse el nodo
      if (-side * limit <= 0) continue;
      limit = Math.max(-MAX_STRETCH, Math.min(MAX_STRETCH, limit));
      if (side < 0) net.low[i] = Math.max(net.low[i], limit);
      else net.high[i] = Math.min(net.high[i], limit);
      touched = true;
    }
  }

  // Golpe: la pelota venía hacia la red y de golpe frenó (rebotó). Las fichas solo empujan.
  const side = sides[nearest];
  if (isPlayer || side === 2 || !side) return touched;
  const speed = -side * ((disc.speed?.x ?? 0) * net.normX[nearest] + (disc.speed?.y ?? 0) * net.normY[nearest]);
  const impact = contact.side === side && Math.abs(signed) - radius < 8 ? contact.speed - speed : 0;
  contact.side = side;
  contact.speed = speed;
  if (impact <= 0.6) return touched;
  for (let c = 1; c < COLS; c++) {
    for (let r = 1; r <= ROWS; r++) {
      const i = r * W + c, z = (net.height * r) / ROWS;
      const distance = Math.hypot(x - net.restX[i], y - net.restY[i], z - radius);
      const near = 1 - Math.max(0, distance - radius) / (radius * 3);
      if (near <= 0) continue;
      net.vel[i] -= side * Math.min(12, impact) * KICK * near;
      touched = true;
    }
  }
  return touched;
}

function stepNet(net, discs, dt, thickness) {
  const { off, vel, low, high, drawn } = net;
  low.fill(-Infinity);
  high.fill(Infinity);
  let touched = false;
  for (let i = 0; i < discs.length; i++) {
    const disc = discs[i];
    // La pelota, los jugadores y cualquier disco móvil del mapa.
    if (i === net.first || i === net.second || !(i === 0 || disc.playerId != null || disc.invMass > 0)) continue;
    if (touchNet(net, disc, i, thickness)) touched = true;
  }
  if (!touched && !net.awake) return; // quieta: no se simula ni se redibuja
  net.awake = true;

  const time = Math.min(dt, 0.05), steps = Math.ceil(time / STEP), h = time / steps;
  for (let s = 0; s < steps; s++) {
    // Fila 0 (piso) y columnas 0 y COLS (postes) quedan atadas; el borde de arriba es libre.
    for (let r = 1; r <= ROWS; r++) {
      const hold = r === ROWS ? SPRING * 3 : SPRING;
      for (let c = 1; c < COLS; c++) {
        const i = r * W + c;
        const up = r === ROWS ? off[i] : off[i + W];
        const around = off[i - 1] + off[i + 1] + off[i - W] + up;
        vel[i] += (-hold * off[i] + LINK * (around - 4 * off[i]) - DAMPING * vel[i]) * h;
        off[i] += vel[i] * h;
        if (off[i] < low[i]) { off[i] = low[i]; if (vel[i] < 0) vel[i] = 0; }
        if (off[i] > high[i]) { off[i] = high[i]; if (vel[i] > 0) vel[i] = 0; }
        off[i] = Math.max(-MAX_STRETCH, Math.min(MAX_STRETCH, off[i]));
      }
    }
  }

  let moved = 0, energy = 0;
  for (let i = 0; i < NODES; i++) {
    moved = Math.max(moved, Math.abs(off[i] - drawn[i]));
    energy = Math.max(energy, Math.abs(off[i]), Math.abs(vel[i]) * 0.1);
  }
  if (!touched && energy < 0.08) {
    off.fill(0);
    vel.fill(0);
    net.awake = false;
  } else if (moved < 0.05) return;
  drawn.set(off);
  net.revision = ++revisions;
}

function drawGoal(scene, net) {
  if (!scene.onScreen(net.center[0], net.center[1], net.radius)) return;
  const { p0, p1, height } = net;
  const mesh = scene.shape(p0.x, net.nearY, { order: 1, key: `View3D:net${net.id}`, version: `${scene.view}|${net.revision}` });
  if (mesh) {
    const nodes = Array.from({ length: NODES }, (_, i) => {
      const c = i % W, r = (i / W) | 0;
      return [net.restX[i] + net.normX[c] * net.off[i], net.restY[i] + net.normY[c] * net.off[i], (height * r) / ROWS];
    });
    const lines = [];
    for (let c = 0; c <= COLS; c++) {
      lines.push(Array.from({ length: ROWS + 1 }, (_, r) => nodes[r * W + c]));
      lines.push([nodes[ROWS * W + c], net.crossbar[c]]); // techo
    }
    for (let r = 0; r <= ROWS; r++) lines.push(nodes.slice(r * W, (r + 1) * W));
    lines.push(net.crossbar.map((bar, c) => bar.map((v, k) => (v + nodes[ROWS * W + c][k]) / 2)));
    mesh.lines(lines, NET_STYLE);
  }

  const far = p0.y <= p1.y ? p0 : p1, near = far === p0 ? p1 : p0;
  const post = (at, which, points) => {
    const g = scene.shape(at.x, at.y, { order: 2, key: `View3D:${which}${net.id}`, version: `${scene.view}|${net.post}|${p0.x},${p0.y},${p1.x},${p1.y}` });
    if (!g) return;
    const width = net.post * 1.3;
    for (const [color, w] of [[0x222222, width + 3], [0xd8d8d8, width], [0xffffff, width * 0.35]]) g.line(points, { color, width: w });
  };
  post(far, "far", [[far.x, far.y, 0], [far.x, far.y, height]]);
  post(near, "near", [[near.x, near.y, 0], [near.x, near.y, height], [far.x, far.y, height]]);
}

const darken = (color, f) =>
  (Math.round(((color >> 16) & 255) * f) << 16) | (Math.round(((color >> 8) & 255) * f) << 8) | Math.round((color & 255) * f);

// Sombra, canto y brillo de cada ficha: se dibujan una vez y después solo se mueven.
function drawDisc(scene, disc, index, thickness) {
  const isPlayer = disc.playerId != null, isBall = index === 0 && !isPlayer;
  if (!isPlayer && (disc.color | 0) === -1) return;
  const { x, y } = disc.pos, r = disc.radius;
  const h = isBall ? 0 : (r * thickness * (isPlayer ? 1 : 0.75)) / 100;

  const shadow = scene.stamp(x, y, `View3D:s${index}`, `${r}|${h}`, { ground: true });
  shadow?.circle(r * 0.3, r * 0.2, -h, r * 1.1, { color: 0x000000, alpha: 0.3 });

  if (h) {
    const { state, squarePlayers } = scene;
    const team = isPlayer ? state.getPlayer(disc.playerId)?.team : null;
    const color = (team ? state.teamColors?.[team.id]?.inner?.[0] ?? team.color : disc.color) | 0;
    const square = squarePlayers && isPlayer;
    const g = scene.stamp(x, y, `View3D:b${index}`, `${r}|${h}|${color}|${square}`);
    if (g) {
      const quad = (radius) => [[-radius, -radius, -h], [radius, -radius, -h], [radius, radius, -h], [-radius, radius, -h]];
      for (const [radius, fill] of [[r + 1, 0x111111], [r - 0.5, darken(color, 0.6)]]) {
        if (square) g.polygon(quad(radius), { color: fill });
        else g.circle(0, 0, -h, radius, { color: fill });
        g.polygon([[-radius, 0, 0], [radius, 0, 0], [radius, 0, -h], [-radius, 0, -h]], { color: fill });
      }
    }
  }

  // El brillo de la pelota va en su capa, así queda debajo de las fichas y del arco.
  const shine = scene.stamp(x, y, `View3D:h${index}`, `${r}|${isBall}`, isBall ? { ball: true, order: 1 } : { order: 2 });
  if (shine)
    for (let i = 0; i < 4; i++)
      shine.circle(-r * 0.3, -r * 0.34, 0, r * (0.42 - i * 0.09), { color: 0xffffff, alpha: isBall ? 0.16 : 0.07 });
}

module.exports.client = function (app) {
  if (!app.setView3D) return app.toast("View3D necesita un NHCmod más nuevo", { duration: 3000 });
  let visible = true, tilt = null, warned = false, nets = [], netsFor = null;
  const apply = () => {
    tilt = app.variables.tilt;
    app.setView3D(visible ? { tilt } : null);
  };
  apply();
  app.addHotkey("toggleKeys", () => {
    visible = !visible;
    apply();
  });

  app.add3D((scene) => {
    if (!scene.stamp) {
      if (!warned) app.toast("View3D 2.0 necesita un NHCmod más nuevo", { duration: 3000 });
      warned = true;
      return;
    }
    const variables = app.variables; // cada lectura arma el objeto entero: una sola por frame
    if (variables.tilt !== tilt) apply();
    const { stadium, discs, vertices, dt } = scene;
    for (let i = 0; i < discs.length; i++) drawDisc(scene, discs[i], i, variables.thickness);
    if (!variables.goals) return;
    if (netsFor !== stadium) {
      netsFor = stadium;
      nets = (stadium.goals ?? []).map((goal, i) => createNet(goal, vertices, discs, i));
    }
    for (const net of nets) {
      const p0 = discs[net.first]?.pos, p1 = discs[net.second]?.pos;
      if ((p0 && Math.hypot(p0.x - net.p0.x, p0.y - net.p0.y) > 0.5) || (p1 && Math.hypot(p1.x - net.p1.x, p1.y - net.p1.y) > 0.5))
        shapeNet(net, p0 ?? net.p0, p1 ?? net.p1, vertices);
      stepNet(net, discs, dt || 0, variables.thickness);
      drawGoal(scene, net);
    }
  });
};
