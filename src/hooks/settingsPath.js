// Read and update a nested setting without changing the shape of playerData.
// Paths are dot-separated, e.g. "renderer.fpsLimit".
function pathParts(path) {
  if (typeof path !== "string" || !path.trim()) {
    throw new TypeError("A setting path must be a non-empty string.");
  }

  const parts = path.split(".");
  if (parts.some((part) => !part || part === "__proto__" || part === "prototype" || part === "constructor")) {
    throw new TypeError(`Invalid setting path: ${path}`);
  }
  return parts;
}

export function getAtPath(source, path) {
  return pathParts(path).reduce((value, key) => value?.[key], source);
}

function updateAtParts(source, parts, valueOrUpdater) {
  const [key, ...remaining] = parts;
  const current = source && typeof source === "object" ? source : {};
  const previous = current[key];
  const next = remaining.length
    ? updateAtParts(previous, remaining, valueOrUpdater)
    : (typeof valueOrUpdater === "function" ? valueOrUpdater(previous) : valueOrUpdater);

  if (Object.is(previous, next)) return source;
  return { ...current, [key]: next };
}

export function setAtPath(source, path, valueOrUpdater) {
  return updateAtParts(source, pathParts(path), valueOrUpdater);
}
