// Base 3D para plugins (solo visual): el piso inclinado, las fichas en su lugar y una escena donde
// los plugins dibujan cosas con altura (app.setView3D y app.add3D, ver docs/plugins.md).
// La física, el online y el área jugable son los mismos que en 2D.
// Capas fijas, por debajo de todo lo que se ordena por profundidad: sombras de piso y la pelota.
const GROUND_Z = -2e9, BALL_Z = -1e9;
// Los stamps se arman a esta escala y después se achican, para que los círculos queden suaves.
const STAMP_RES = 4;

export function createCamera(width, height, tilt = 30) {
  const angle = (Math.min(45, Math.max(0, tilt)) * Math.PI) / 180;
  const SIN = Math.sin(angle), COS = Math.cos(angle);
  const D = 2 * height;
  const fit = (D - (height / 2) * SIN) / D; // todo lo que se veía en 2D sigue entrando
  // (u, v): píxeles de la vista 2D desde el centro; h: altura sobre el piso.
  const project = (u, v, h = 0) => {
    const k = (fit * D) / Math.max(D * 0.3, D - v * SIN - h * COS);
    return { x: u * k, y: (v * COS - h * SIN) * k, k };
  };
  const unproject = (x, y) => {
    const v = (y * D) / (fit * D * COS + y * SIN);
    return { u: (x * (D - v * SIN)) / (fit * D), v };
  };
  return { project, unproject, width, height, tilt, SIN, COS };
}

// Figuras de un plugin, en coordenadas del mapa: x, y en el piso y z hacia arriba.
function shapeApi(graphics, toPoint, scale, squash) {
  const path = (points) => points.map(([x, y, z = 0]) => toPoint(x, y, z));
  const trace = (points) => {
    const p = path(points);
    p.forEach((q, i) => (i ? graphics.lineTo(q.x, q.y) : graphics.moveTo(q.x, q.y)));
    return p;
  };
  const api = {
    // Muchas líneas del mismo estilo en un solo trazo (mucho más barato que una por una).
    lines(polylines, { color = 0xffffff, width = 2, alpha = 1 } = {}) {
      let k = null;
      for (const points of polylines) {
        const p = trace(points);
        k ??= p[0]?.k ?? null;
      }
      if (k !== null) graphics.stroke({ color, alpha, width: width * scale * k, join: "bevel" });
      return api;
    },
    line(points, { color = 0xffffff, width = 2, alpha = 1 } = {}) {
      const p = trace(points);
      if (p.length > 1) graphics.stroke({ color, alpha, width: width * scale * p[0].k, cap: "round", join: "round" });
      return api;
    },
    polygon(points, { color = 0xffffff, alpha = 1 } = {}) {
      graphics.poly(path(points).flatMap((q) => [q.x, q.y])).fill({ color, alpha });
      return api;
    },
    // Círculo horizontal (apoyado a la altura z), achatado por la inclinación.
    circle(x, y, z, radius, { color = 0xffffff, alpha = 1 } = {}) {
      const q = toPoint(x, y, z), r = radius * scale * q.k;
      graphics.ellipse(q.x, q.y, r, r * squash).fill({ color, alpha });
      return api;
    },
  };
  return api;
}

// La textura del piso dura lo mismo que el renderer. No se destruye al apagar el 3D: PIXI comparte el
// shader de las mallas, que la sigue referenciando, y el siguiente frame fallaría.
const floorTextures = new WeakMap(); // renderer -> RenderTexture

export function createView3D(PIXI) {
  let stage = null, floor, mesh, upright, texture, camera, caps = [], shapes = [], used = 0, frameId = 0;
  const kept = new Map(); // clave -> figura que se conserva entre frames

  const build = (mainStage, stage2, renderer) => {
    dispose();
    stage = mainStage;
    floor = new PIXI.Container();
    floor.addChild(stage2);
    texture = floorTextures.get(renderer);
    if (!texture) {
      texture = PIXI.RenderTexture.create({ width: 16, height: 16, antialias: true });
      floorTextures.set(renderer, texture);
    }
    mesh = new PIXI.PerspectiveMesh({ texture, verticesX: 24, verticesY: 24, x0: 0, y0: 0, x1: 1, y1: 0, x2: 1, y2: 1, x3: 0, y3: 1 });
    upright = new PIXI.Container();
    upright.sortableChildren = true;
    stage.addChildAt(mesh, 0);
    stage.addChildAt(upright, 1);
    caps = [];
    shapes = [];
    kept.clear();
    camera = null;
  };

  function dispose() {
    if (floor && !floor.destroyed) {
      // El mundo vuelve a la escena principal, para que el renderer lo destruya junto con ella.
      const world = floor.children[0];
      if (world && stage && !stage.destroyed) {
        stage.addChildAt(world, 0);
        mesh.destroy();
      }
      floor.destroy();
    }
    kept.clear();
    stage = floor = texture = camera = null;
  }

  function resize(width, height, resolution, tilt) {
    if (camera && camera.tilt === tilt && camera.width === width && camera.height === height && camera.resolution === resolution) return;
    camera = createCamera(width, height, tilt);
    camera.resolution = resolution;
    const top = camera.unproject(width / 2, -height / 2), bottom = camera.unproject(width / 2, height / 2);
    camera.region = { halfU: top.u, top: top.v, bottom: bottom.v };
    texture.resize(Math.ceil(top.u * 2), Math.ceil(bottom.v - top.v), resolution);
    const corners = [[-top.u, top.v], [top.u, top.v], [top.u, bottom.v], [-top.u, bottom.v]].map(([u, v]) => camera.project(u, v));
    mesh.setCorners(...corners.flatMap((p) => [p.x, p.y]));
  }

  function place(object, u, v, scale, h = 0) {
    if (object.parent !== upright) upright.addChild(object);
    const p = camera.project(u, v, h);
    object.position.set(p.x, p.y);
    object.scale.set(scale * p.k);
    object.zIndex = 1e7;
  }

  // La parte de arriba de cada ficha (lo que ya dibuja el renderer), achatada según la inclinación.
  function placeDisc(index, disc, info, stage2, scale) {
    let cap = caps[index];
    if (!cap) {
      cap = caps[index] = new PIXI.Container();
      cap.sortableChildren = true;
      upright.addChild(cap);
    }
    const isBall = index === 0 && disc.playerId == null;
    const v = stage2.y + disc.pos.y * scale;
    const p = camera.project(stage2.x + disc.pos.x * scale, v);
    cap.position.set(p.x, p.y);
    cap.scale.set(scale * p.k, scale * p.k * (isBall ? 1 : camera.COS));
    cap.zIndex = isBall ? BALL_Z : v * 100 + 1; // lo más cercano tapa a lo de atrás; la pelota, debajo de todo
    [info.gr, info.mask, info.avatarText, info.avatarMask, info.playerStroke].forEach((part, order) => {
      if (!part) return;
      if (!part.parent && (part === info.mask || part === info.avatarMask)) return; // máscara sin usar
      if (part.parent !== cap) cap.addChild(part);
      part.position.set(0, 0); // update() lo vuelve a poner en coordenadas del mapa en cada frame
      part.zIndex = order === 4 ? 3 : order === 0 ? 0 : 2;
    });
    if (info.playerNameText) place(info.playerNameText, stage2.x + disc.pos.x * scale, v, scale);
  }

  // Devuelve la figura guardada bajo `key`; `changed` indica que hay que volver a dibujarla.
  function keep(key, version) {
    let item = kept.get(key);
    if (!item) {
      item = { graphics: new PIXI.Graphics(), version: null, frame: 0 };
      upright.addChild(item.graphics);
      kept.set(key, item);
    }
    const changed = item.version !== version;
    if (changed) {
      item.version = version;
      item.graphics.clear();
    }
    item.frame = frameId;
    item.graphics.visible = true;
    return { graphics: item.graphics, changed };
  }

  function drawScene(draw, state, stage2, scale, dt, square) {
    used = 0;
    frameId++;
    const toPoint = (x, y, z) => camera.project(stage2.x + x * scale, stage2.y + y * scale, z * scale);
    // Para los stamps: coordenadas relativas al punto de apoyo; la perspectiva la da position/scale.
    const toLocal = (x, y, z) => ({ x: x * STAMP_RES, y: (y * camera.COS - z * camera.SIN) * STAMP_RES, k: 1 });
    const zIndex = (y, { order = 0, top = false, ground = false, ball = false }) => {
      if (ground) return GROUND_Z + order;
      if (ball) return BALL_Z + order;
      return top ? 5e6 + order : (stage2.y + y * scale) * 100 + order;
    };
    draw?.({
      state,
      stadium: state.gameState.stadium,
      discs: state.gameState.physicsState.discs,
      vertices: state.gameState.physicsState.vertices,
      dt,
      tilt: camera.tilt,
      squarePlayers: square,
      // Cambia cuando cambia la proyección (cámara, zoom, inclinación o tamaño): sirve de `version`.
      view: `${Math.round(stage2.x * 4)},${Math.round(stage2.y * 4)},${scale},${camera.tilt},${camera.width},${camera.height}`,
      onScreen(x, y, radius) {
        const p = toPoint(x, y, 0), r = radius * scale * p.k;
        return Math.abs(p.x) < camera.width / 2 + r && Math.abs(p.y) < camera.height / 2 + r;
      },
      // Figura ordenada en profundidad por el punto (x, y) del piso. order < 1 queda debajo de la
      // tapa de una ficha en ese punto, order >= 1 encima; top: por encima de todas las fichas;
      // ground: sombra de piso, debajo de la pelota; ball: capa de la pelota (debajo de fichas y
      // figuras). Con key, la figura se conserva y devuelve null mientras version no cambie.
      shape(x, y, options = {}) {
        let graphics, changed = true;
        if (options.key != null) {
          ({ graphics, changed } = keep(options.key, options.version));
        } else {
          graphics = shapes[used];
          if (!graphics) {
            graphics = shapes[used] = new PIXI.Graphics();
            upright.addChild(graphics);
          }
          used++;
          graphics.clear();
          graphics.visible = true;
        }
        graphics.zIndex = zIndex(y, options);
        return changed ? shapeApi(graphics, toPoint, scale, camera.COS) : null;
      },
      // Figura que acompaña a algo que se mueve: se dibuja una sola vez, con puntos relativos a
      // (x, y), y en cada frame solo se reubica. Devuelve null mientras version no cambie.
      stamp(x, y, key, version, options = {}) {
        const { graphics, changed } = keep(key, `${version}|${camera.tilt}`);
        const p = toPoint(x, y, 0);
        graphics.position.set(p.x, p.y);
        graphics.scale.set((scale * p.k) / STAMP_RES);
        graphics.zIndex = zIndex(y, options);
        return changed ? shapeApi(graphics, toLocal, STAMP_RES, camera.COS) : null;
      },
    });
    for (let i = used; i < shapes.length; i++) shapes[i].visible = false;
    for (const item of kept.values()) if (item.frame !== frameId) item.graphics.visible = false;
  }

  return {
    dispose,
    mapToScreen(stage2, x, y, z = 0) {
      if (!camera) return null;
      const scale = stage2.scale.x;
      return camera.project(stage2.x + x * scale, stage2.y + y * scale, z * scale);
    },
    unproject(x, y) {
      if (!camera) return null;
      const p = camera.unproject(x - camera.width / 2, y - camera.height / 2);
      return { x: p.u + camera.width / 2, y: p.v + camera.height / 2 };
    },
    frame({ rendererObj, mainStage, stage2, state, discInfos, arrows, chats, width, height, dt, tilt, draw, squarePlayers }) {
      if (stage !== mainStage || mainStage.destroyed) build(mainStage, stage2, rendererObj);
      resize(width, height, rendererObj.resolution, tilt);
      const scale = stage2.scale.x;
      floor.position.set(camera.region.halfU, -camera.region.top);
      const { discs } = state.gameState.physicsState;
      discs.forEach((disc, i) => {
        if (discInfos[i]) placeDisc(i, disc, discInfos[i], stage2, scale);
      });
      while (caps.length > discs.length) caps.pop()?.destroy({ children: true });
      for (const chat of chats) if (chat.gr.visible) place(chat.gr, stage2.x + chat.gr.x * scale, stage2.y + chat.gr.y * scale, scale, 20 * scale);
      for (const gr of arrows) if (gr.visible) place(gr, stage2.x + gr.x * scale, stage2.y + gr.y * scale, scale);
      drawScene(draw, state, stage2, scale, dt, squarePlayers);
      rendererObj.render({ container: floor, target: texture, clear: true, clearColor: rendererObj.background.color });
    },
  };
}
