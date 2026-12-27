# NHCmod

NHCmod (formerly Node Haxball Client) is a custom desktop client for [HaxBall](https://www.haxball.com/) built with React, Vite, and NW.js. It uses the [node-haxball](https://github.com/wxyz-abcd/node-haxball) library and provides a fully featured UI with extended capabilities beyond the original web client.

## Features

- **Window and Renderer Resolutions** — Pick the window size, and separately the resolution the game is drawn at: the game is stretched to fill the screen while menus stay sharp (common sizes, your screen's own, `resolutions.json` or a custom WxH, in **Settings → Display**). The client never changes your monitor's display mode
- **Low input lag** — Frames are not tied to the browser's refresh: by default the FPS limit is the refresh rate of the monitor the window is on (asked to Windows or xrandr; it can be unlimited or a number of your own), and **Immediate render** draws a frame the moment a game key is pressed (**Settings → Display**). See [docs/input-lag.md](docs/input-lag.md) for how input lag is measured
- **Sound Settings** — Turn each game sound on or off, set its volume, and replace it with your own sound file; crowd ambience that follows the play (silent at the kick-off and in midfield, louder as the ball nears a goal, a cheer on goals)
- **Theming System** — Choose from 3 built-in themes (Classic, Midnight, Emerald) or create your own with a visual editor
- **Theme Import/Export** — Share custom themes as JSON files
- **Kits Manager** — Save team kits (`/colors`), preview them as the game draws players, share them as `/colors` commands or JSON, and put them on a team in your rooms (**Kits** button in the room view, or `/kits`)
- **Field Backgrounds** — Pick the grass field, outside the grass field, hockey field and outside the hockey field textures (built-in variants or your own pictures) and their scale in **Settings → Game view**
- **Theme Backgrounds** — Each theme has its own page background: none, HaxBall's picture, an online image or a picture from your computer (saved and exported with the theme)
- **Custom CSS** — Add your own CSS over the app and your theme, with live preview and .css import/export (**Settings → Appearance → Custom CSS**)
- **Stats box** — HaxBall's own box at the bottom left of the game: `Ping: average - max` (the median and the highest of your last pings, as HaxBall shows them), `Fps`, `Input lag` (from a key or mouse press to the client drawing the frame that includes it, averaged over the last 10 presses; the screen still takes a few ms to show that frame) and `Packet loss` (pings with no answer among the last 32), over the network graph (a column per ping, red for one with no answer). Each line can be turned off in **Settings → Game view**; ping, packet loss and the graph only show in rooms you join
- **Editable HUD** — Move, resize, fade or hide the scoreboard, the stats box and the chat; ungroup the scoreboard (goals, overtime text, timer) or the stats box into floating parts (**Settings → Game view → Edit HUD**)
- **Multi-language Support** — Localization system with language loaders
- **Profiles** — Keep several auths, each with its own settings (nick, flag, avatar, language, theme, keys, video, sound, plugins); switch, duplicate, export and import them from the nick screen, the room list or **Settings → Account**, which shows the full public auth and keeps the private key hidden (copy, change, generate, remove)
- **Clips** — Save the last seconds of the game as a replay with a hotkey (F8) or automatically after every goal; both can be turned on in **Settings → Clips**, where saved clips can be played again and their folder is chosen with a built-in folder browser (also for every profile at once)
- **Replay Player** — Seek forward and back instantly (keyframes), scrub the time bar, step frames and jump between goals; the games inside a replay are listed separately (**Matches**, `M`), each can be watched on its own or exported as its own .hbr2
- **Replay Statistics** — For a match or the whole replay (**Stats**, `S`): goals, assists, passes and pass %, key passes, big chances created, xG, xGOT, xA, shots and shots on target, recoveries, interceptions, clearances, blocks, tackles, saves, duels, dribbles, dribbled past, conversion, possession, a 1-10 rating per player, heatmaps and a shot map per player or team
- **Plugin Manager** — Installed and Catalog tabs with search, filters, sorting, "update available" badges, clearer errors, and .js files added by drag and drop
- **Saved Stadiums** — Default, Saved and Favorites lists with search, map preview, rename, favorites, duplicate detection and multi-file import (**Pick** in the room view, or `/store`)
- **Room List** — Search by name, distance and country filters in HaxBall's own look, and HaxBall's "Show locked / Show full / Show empty" ✔/✖ toggles under the list; favorite rooms (kept when a room comes back with a new link) and the last rooms you visited; total players online
- **Autojoin** — Joining a full room either waits until the room list shows a free slot, or joins again right after every "room is full" answer (no delay added by the client) to win the slot
- **Create Room** — Clear sections, automatic or custom location (latitude, longitude and flag, or pick it on a world map), and rooms created from a HaxBall Headless API script (`HBInit`) written, imported or exported in a side editor
- **Player Menu** — Right click a player to mute them (their messages are hidden until you unmute them) or mention them (`@name` in your chat box), besides the admin options; team and room player counts (`7/12`) in the room view
- **Chat Commands** — Typing `/` lists the chat commands (the client's and the plugins') with how to use them, marking those only the host or an admin can use; Tab or Enter completes the selected one. `/help` lists them in the chat and `/help <command>` explains one
- **Discord Rich Presence** — On by default and with nothing to set up: your Discord profile shows you're playing NHCmod, with the room you're in, the players, the score and the time played, the NHCmod logo (or an image link of your own) and an optional Join button (**Settings → Discord**; needs the Discord desktop app open)
- **Bigger Settings** — Sections in a sidebar: Account, Display, Game view, Chat & interface, Sound, Controls, Clips, Appearance, Plugins, Discord and Debug
- **Logs, Crash Reports and Debug Mode** — Every run is logged to a file; when the client crashes, the next start says so and keeps a report with the log, the system and Chromium's crash dump; a debug mode logs everything and shows errors on screen; **Save debug report** makes a .zip to send (**Settings → Debug**, see [Logs, crash reports and debug mode](#logs-crash-reports-and-debug-mode))
- **High-Performance Rendering (WebGPU)** — 
The client includes a custom PIXI.js renderer that supports both WebGL and the newer **WebGPU** API. WebGPU can offer significantly better performance and lower CPU usage on supported hardware.

## Installation

1. Go to the [Releases](https://github.com/santycave/nhc-mod/releases) page.
2. Download the latest `.zip` file for your platform: `nhcmod-win.zip` (Windows) or `nhcmod-linux.zip` (Linux).
3. Extract the contents to a folder.
4. Run `nhcmod.exe` (Windows) or `nhcmod` (Linux).

### Coming from Node Haxball Client

Installed copies of Node Haxball Client update to NHCmod by themselves. On its first start NHCmod brings over everything of the old app: profiles and settings, custom sounds, avatars, field pictures, saved stadiums, plugins and the clips in `Documents/Haxball Clips` (now `Documents/NHCmod Clips`). The old data is only read, never changed or deleted. The old executable name keeps working too (`node-haxball-client.exe` is kept as a copy of `nhcmod.exe`; on Linux `node-haxball-client` is a launcher), so existing shortcuts still start the app.

## Development

If you want to contribute or build from source:

### Prerequisites

- **Node.js** >= 18.x (recommended: 22.x)
- **npm** >= 9.x
- **PowerShell** (used for display management on Windows)

### Setup

```bash
# Clone the repository
git clone https://github.com/santycave/nhc-mod.git
cd nhc-mod

# Install dependencies
npm install

# Start development server
npm run dev
```

The development environment uses **Vite** with HMR at `http://localhost:5173` and **NW.js** as the desktop shell.

## Building

### Preview build (local testing)

```bash
npm run preview
```

Builds the Vite production bundle, then opens it in NW.js locally.

### Distribution builds

```bash
# Windows
npm run dist:win

# Linux
npm run dist:linux

# Both platforms
npm run dist:all
```

Output goes to `../nhcmod-out/win` or `../nhcmod-out/linux`. Builds need the logo at `public/applogo.png`: `npm run icons` (run by the dist scripts) makes the Windows executable's `.ico` (16 to 256 px) from it, and `node scripts/icons.js --android` (run by `android:sync`) the Android launcher icons; the window, taskbar and favicon use the PNG itself.

### Zipped releases

```bash
# Windows (builds + zips)
npm run zip:win

# Linux (builds + zips)
npm run zip:linux
```

Creates `nhcmod-win.zip` or `nhcmod-linux.zip` in `../nhcmod-out/`.

### Releases and update signing

Pushing a `v<version>` tag runs `.github/workflows/release.yml`: it builds both zips and publishes them, with `manifest.json` (version, package URLs, executable names and each zip's sha256 and size), to the `latest` release the installed apps read.

The updater only installs a zip that matches the manifest's sha256. To also make sure the manifest itself comes from you, sign it: run `node scripts/release-manifest.js keygen` once (it puts the public key in `package.json` as `updateKey` and writes the private key to `../nhcmod-update-signing-key.txt`), store that private key as the repository secret `UPDATE_SIGNING_KEY`, keep a copy offline and delete the file. From then on every release must be signed (the workflow fails without the secret) and apps with the key refuse unsigned manifests.

### Android release

```bash
npm run android:release
```

Builds the signed APK at `../nhcmod-out/nhcmod-android.apk`. Its version comes from `package.json` (`1.2.3` → versionCode `10203`).

Signing: `android/app/build.gradle` reads `keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) from `HAXBALL_KEYSTORE_PROPERTIES`, `android/keystore.properties` or `../android-signing/keystore.properties`. **Every release must be signed with the same key**: Android refuses an update signed with another one. Never commit the key.

In-app updates: on start the Android app reads the release manifest (`manifestUrl` in `package.json`) and, if its `version` is newer, offers the APK at `packages.android.url`. To publish one, upload the APK to the release and make sure the manifest has:

```json
"android": { "url": "https://github.com/santycave/nhc-mod/releases/download/latest/nhcmod-android.apk" }
```

## Project Structure

```
nhc-mod/
├── main.js                    # NW.js entry point (loads API, starts the debug log, opens window)
├── debug/                     # Log files, crash reports and crash dump reading (runs in main.js)
├── index.html                 # HTML shell
├── vite.config.js             # Vite configuration
├── package.json               # Dependencies, scripts, NW.js config
├── resolutions.json           # Custom display resolutions (user-editable)
│
├── src/
│   ├── main.jsx               # React entry point
│   ├── App.jsx                # Router & main app component
│   │
│   ├── assets/
│   │   ├── css/
│   │   │   ├── game.css       # Main stylesheet (CSS variables for theming)
│   │   │   ├── fontello.css   # Icon font
│   │   │   └── flags.css      # Country flag sprites
│   │   ├── font/              # Icon fonts
│   │   ├── images/            # Backgrounds, sprites, icons
│   │   └── sounds/            # Game sound effects
│   │
│   ├── components/            # Reusable UI components
│   │   ├── SettingsPopup.jsx  # Settings dialog (sidebar of sections: Account, Display, Game view...)
│   │   ├── InputDialog.jsx    # Styled input prompt (replaces window.prompt)
│   │   ├── Popup.jsx          # Generic popup overlay
│   │   ├── Toggle.jsx         # Toggle switch component
│   │   ├── SliderOption.jsx   # Slider setting component
│   │   ├── SelectOption.jsx   # Dropdown setting component
│   │   ├── NumericInput.jsx   # Numeric input with +/- buttons
│   │   └── settingsTabs/      # Settings tab content
│   │       ├── SoundContent.jsx
│   │       ├── VideoContent.jsx
│   │       ├── InputContent.jsx
│   │       ├── MiscContent.jsx
│   │       └── ThemeContent.jsx
│   │
│   ├── features/
│   │   ├── game/              # In-game components
│   │   │   ├── Game.jsx       # Main game container
│   │   │   ├── renderer.js    # PIXI.js game renderer
│   │   │   ├── statsView.js   # The stats box: ping, FPS, input lag, packet loss, network graph
│   │   │   ├── gameInput.js   # Keyboard input handler
│   │   │   └── components/    # Game UI (ChatBox, GameCanvas, GameStateGUI)
│   │   ├── rooms/             # Room management
│   │   │   ├── RoomList.jsx   # Room browser + hidden room join
│   │   │   ├── JoinRoom.jsx   # Connection flow + password retry
│   │   │   ├── CreateRoom.jsx # Room creation
│   │   │   ├── CreateSandbox.jsx
│   │   │   └── Headless.jsx   # Headless room mode
│   │   └── player-data/       # Player name/avatar entry
│   │
│   ├── hooks/                 # React hooks
│   │   ├── PlayerDataProvider.jsx  # Player data context (localStorage)
│   │   ├── PlayerDataDefaultValues.js
│   │   ├── usePlayerData.jsx
│   │   ├── useLocalStorageState.js
│   │   ├── useRoomJoin.jsx    # Room connection logic
│   │   ├── useRoomCreate.jsx
│   │   └── useWindowSettings.js  # Window size & fullscreen management
│   │
│   ├── themes/                # Theme system
│   │   ├── themes.js          # Built-in theme definitions (Classic, Midnight, Emerald)
│   │   ├── ThemeContext.jsx   # Theme provider + file-based persistence
│   │   ├── ThemeInitializer.jsx  # Bridge between PlayerData and ThemeProvider
│   │   └── themeUtils.js      # Color manipulation (lighten/darken/expand)
│   │
│   └── utils/
│       ├── screenResolution.js  # Lists the screen's resolutions (read only)
│       └── languageLoaders.js   # Dynamic language loading
│
└── themes/                    # Custom theme files (auto-created at runtime)
    └── *.json                 # Saved custom themes
```

### Custom Themes

Theme files are stored as JSON in the `themes/` directory next to the executable (or project root in dev mode). They can be created via **Settings → Appearance → Create New**, or manually:

```json
{
  "id": "my_theme",
  "name": "My Theme",
  "variables": {
    "--bg-primary": "#1a2125",
    "--btn-primary": "#244967",
    "--text-primary": "#ffffff"
  }
}
```

See `src/themes/themes.js` for the full list of available CSS variables.

### Logs, crash reports and debug mode

Everything is in **Settings → Debug** (the **Open folder** button opens it). On Windows the folder is `%LOCALAPPDATA%\nhcmod\User Data\Debug` (Linux: `~/.config/nhcmod/Debug`), useful when the client does not even open:

- `logs/` — one `.log` per run (the last 15): versions, Windows, CPU, RAM, GPU, the pages visited, rooms joined, created and left (and why they closed), the game renderer (WebGPU or WebGL and its adapter), GPU contexts lost, freezes of 3 seconds or more, warnings and every uncaught error with its stack. Without debug mode, from "info" up.
- `crashes/<date>/` — one folder per crash (the last 10): `report.txt` (what happened, the system, the screen and room, the relevant settings and the last 300 log lines), `log.txt` (the whole run) and the `.dmp` crash dumps Chromium wrote.
- `reports/` — the `.zip` files made by **Save debug report**: the system, the last 5 logs and every crash report. This is what to send.

What is reported:

- **The client closed** (a native crash: the window closes at once). Chromium writes a crash dump; at the next start the client finds that the last run did not end normally, saves its report with that dump and says so. The report already reads the dump: which process crashed (renderer, gpu-process, browser...), the exception and the DLL it happened in, e.g. `renderer process: access violation (0xC0000005) in nvwgf2umx.dll 31.0.15.5222 +0x5F3A2` (an NVIDIA driver). A run killed from the Task Manager or cut by a shutdown leaves a report too (no dump), shown only in debug mode.
- **A part of the client crashed** (the GPU process, usually, and the client went on): its dump is found within 30 seconds and reported the same way.
- **The interface crashed** (an error while drawing the menus): a crash screen with the error replaces the blank window, with **Back to the start**, and its report is saved.

**Debug mode** (**Settings → Debug**, or start the client with `--debug`): also logs what the client, the game and plugins print with `console.log`, memory use every minute and room connection steps; shows every error in a corner of the screen; and adds **Test the crash screen** and **Crash the client** to check on a computer that crashes are caught (the second closes the client as a real crash would; open it again to see the report). **Open DevTools** shows up in SDK builds.

For the full stack of a crash dump, open the `.dmp` in WinDbg (or Visual Studio) with the NW.js symbols of the same version: `https://dl.nwjs.io/v0.110.1/nwjs-symbol-v0.110.1-win-x64.7z` (`nwjs-sdk-symbol-...` for SDK builds). Function names in the JavaScript stacks survive the build (`esbuild.keepNames` in `vite.config.js`), and the app's files show as `app:/dist/assets/...`.

### Plugins

Plugins are `.js` files in the `addons/plugins` folder (**Settings → Plugins → Open folder**). Besides node-haxball's room plugins, a plugin can extend the client itself: react to the room list and to joins, add buttons and chat commands, and draw over the field. See [docs/plugins.md](docs/plugins.md).

## Contributing

### Branch Structure

- **`main`** — Stable releases
- **`development`** — Active development branch

### How to Contribute

1. **Fork** the repository
2. **Create a feature branch** from `development`:
   ```bash
   git checkout development
   git checkout -b feature/my-feature
   ```
3. **Make your changes** and test them with `npm run dev`
4. **Commit** with a descriptive message:
   ```bash
   git add .
   git commit -m "Add: description of your feature"
   ```
5. **Push** your branch and open a **Pull Request** against `development`

### Guidelines

- Test your changes by running `npm run dev` and verifying the UI works correctly
- If modifying `game.css`, use CSS custom properties (`var(--variable-name)`) for any colors to maintain theme compatibility
- Follow existing patterns for new components (see `src/components/` for examples)
- New settings should be added to `PlayerDataDefaultValues.js` with a sensible default
- Keep commits focused — one feature/fix per commit when possible

### Adding New Theme Variables

If you add new CSS colors to `game.css`:
1. Add the variable to the `:root` block at the top of `game.css`
2. Use `var(--your-variable)` in the CSS rule instead of a hardcoded color
3. Add the default value to all built-in themes in `src/themes/themes.js`
4. Optionally add it to `VARIABLE_GROUPS` in `src/themes/themeUtils.js` to make it editable in the theme editor

## Tech Stack

| Technology | Purpose |
|---|---|
| [NW.js](https://nwjs.io/) | Desktop runtime (Chromium + Node.js) |
| [Vite](https://vite.dev/) | Build tool & dev server with HMR |
| [React 19](https://react.dev/) | UI framework |
| [React Router](https://reactrouter.com/) | Client-side routing |
| [node-haxball](https://github.com/nickreserved/node-haxball) | HaxBall backend API |
| [PIXI.js](https://pixijs.com/) | Game rendering (via node-haxball) |
| [perfect-scrollbar](https://github.com/mdbootstrap/perfect-scrollbar) | Custom scrollbars |

## 🤗 Contributors
* Lots of testing, bug reports, room search, and more by fran9
* Lots of testing by magga
* Lots of testing, mouse input idea and much more by captain tekla
* Lots of testing in low-end pc by envvenena
* Lots of testing and bug reports by francisco
* tests and ideas by tutu
* testing by enso
* Lots of testing, advertisement, input improvement and bunch of ideas by yves
* Haxball recaptcha integration by [abc](https://github.com/wxyz-abcd)

## License

[MIT](LICENSE)
