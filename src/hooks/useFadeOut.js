import { useEffect, useState } from "react";

const FADE_MS = 180;

function fadeDuration() {
  const root = document.documentElement;
  if (!root.hasAttribute("data-animations") || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  return FADE_MS / (Number(root.style.getPropertyValue("--animation-speed")) || 1);
}

// Keeps `value` around after it turns empty, long enough to fade it out.
// Returns [what to render, whether it is fading out].
export function useFadeOut(value) {
  const [kept, setKept] = useState(value);
  if (value && value !== kept) setKept(() => value);
  const closing = !value && !!kept;
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setKept(null), fadeDuration());
    return () => clearTimeout(timer);
  }, [closing]);
  return [value || kept, closing];
}
