// Font and corners chosen in the editor, for themes without Default's rules (Default's own rules
// read the same variables). Only what the theme sets: a copy of Classic keeps its look until then.
export function shapeCss(variables) {
  const rules = [];
  if (variables?.["--theme-radius"]) {
    rules.push("*, *::before, *::after { border-radius: var(--theme-radius) !important; }");
    rules.push(".touch-stick-base, .touch-stick-knob, .touch-stick-hint, .touch-kick, .replay-stats-view .shot-legend .dot { border-radius: 50% !important; }");
  }
  if (variables?.["--theme-font"]) {
    rules.unshift("@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Noto+Sans:wght@400;500;600;700;800&family=Poppins:wght@400;500;600;700;800&family=Roboto:wght@400;500;700;800&display=swap');");
    rules.push('body, body :not(code, pre, textarea, i, [class*="icon-"]) { font-family: var(--theme-font) !important; }');
  }
  return rules.join("\n");
}
