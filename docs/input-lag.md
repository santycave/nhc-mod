# Input lag: how it is measured

What a player feels is the time from pressing a key to the screen showing the result. It has
four parts:

1. **Key → the game gets it**: Windows/Linux and Chromium deliver the key event (~0.5 ms).
2. **Waiting for a frame**: the input is sent to the room at once (`gameInput.js`), but it shows
   up in the next frame the renderer draws. With an FPS limit that wait is up to one frame
   (half on average); **Immediate render** draws one right away instead.
3. **Drawing and presenting**: the frame is drawn (~0.5 ms), committed by Chromium's compositor
   and handed to the GPU/Windows (`Present`): ~2 ms.
4. **Present → photons**: the desktop compositor (DWM, or the X/Wayland compositor) shows it at
   the monitor's next refresh (up to one refresh: 4.2 ms at 240 Hz, 6.9 ms at 144 Hz), then the
   panel's own response time.

The **Input lag** line of the in-game stats box covers part 2 and the drawing of part 3: from a
movement or kick input (keyboard, mouse button or touch controls) to the client having drawn the
frame that includes it, averaged over the last 10 inputs. Other keys and clicks (chat, menus,
zoom) are not counted. Presenting that frame and part 4 come after it. Parts 1 to 3 can be measured
inside the app; part 4 needs a tool that watches the screen.

## Parts 1-3: `/bench` with a Chromium trace

`/bench <seconds> <label> external` records frames and inputs while you (or a script) press keys;
during a run it also leaves the trace marks `nhc:input`, `nhc:frame-start` and `nhc:frame`. A
Chromium trace taken at the same time has, for every key, the moment Chromium received it
(`InputLatency::KeyDown`, from the operating system's timestamp) and every frame's
`DCompPresenter::Present` (Windows). Lining them up gives key → present for each press.

To take one by hand (SDK build of NW.js, which has DevTools):

1. Start the client with `--remote-debugging-port=9222`, join a room or open a sandbox.
2. In Chrome, open `chrome://inspect`, inspect the client's page, open the **Performance**
   panel, turn on "Advanced paint instrumentation" and record while you run
   `/bench 20 mytest external` and move your player.
3. Look for the `nhc:input` mark of a key, the next `nhc:frame`, and the `Present` after it.

The numbers in the pull request that changed the defaults came from doing this automatically
(the Chrome DevTools Protocol's `Input.dispatchKeyEvent` and `Tracing` domains) for every
setting, 80 key presses per setting at random moments.

## Part 4: what you see on screen

Only something outside the app can see when the picture changes:

- **NVIDIA Reflex Latency Analyzer** (a G-SYNC monitor with a Reflex USB port and a Reflex
  mouse): it measures click → photons directly. Bind kick to the mouse button, set the
  analyzer's detection area on your player or the ball, and kick repeatedly; compare settings
  with 50+ clicks each.
- **PresentMon** (free, Intel, https://github.com/GameTechDev/PresentMon), as administrator,
  recording the `nhcmod.exe` processes while you play: for every frame it gives when it was
  presented and when it was actually displayed (part 4), the time between displayed frames
  (pacing) and, in recent versions, an estimate of click → photons. Its CSV columns are
  documented on that page.
- **A phone camera at 240 fps** (slow motion): film the keyboard and the screen together, press a
  key many times and count frames between the key going down and the player moving. Slow but
  needs no special hardware; average at least 20 presses per setting.

Compare one setting at a time (FPS limit, Immediate render, WebGPU/WebGL, windowed or
fullscreen), each several times, in the same room or a sandbox.
