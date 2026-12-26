// Whether what is pressed on `el` is text being written there, so it must not act as a key binding.
// Checkboxes, sliders, buttons and lists keep the focus after a click but take no text.
const NOT_TEXT_INPUTS = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

export function isTextField(el) {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA") return true;
  return el.tagName === "INPUT" && !NOT_TEXT_INPUTS.has(el.type);
}
