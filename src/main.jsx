// First: the log catches errors from here on (see features/debug/debugLog.js).
import { debugSession, describeError } from './features/debug/debugLog.js';
import { createRoot } from 'react-dom/client';
import { initPlatform } from './platform/index.js';

// The window only shows the app: navigating it to another site would put a remote page where the
// player expects the client. main.js stops links; this also stops script navigations. Downloads
// (<a download> of a blob) and the app's own pages (routes are hash changes) go on.
window.navigation?.addEventListener("navigate", (e) => {
  if (e.downloadRequest !== null || !e.cancelable) return;
  if (!e.destination.url.startsWith(location.origin + "/")) e.preventDefault();
});

// A link or file dropped outside the app's drop zones (plugins, stadiums...) would make the window
// navigate to it: refuse it. The zones' own handlers run first and mark the event as handled.
for (const type of ["dragover", "drop"]) {
  window.addEventListener(type, (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
  });
}

// The app is imported after the platform is ready: some of its modules read window.API on import.
initPlatform()
  .then(() => import('./Root.jsx'))
  .then((mod) => {
    const Root = mod.default;
    createRoot(document.getElementById('root')).render(<Root />);
  })
  .catch((err) => {
    console.error("Startup failed", err);
    let crash = null;
    try {
      crash = debugSession.saveCrash({ title: "The client failed to start", error: describeError(err) });
    } catch {
      // the message below still shows
    }
    const root = document.getElementById('root');
    root.style.whiteSpace = 'pre-wrap';
    root.textContent = `Startup failed: ${err?.message ?? err}${crash ? `\n\nA crash report was saved in ${crash.dir}` : ''}`;
  });
