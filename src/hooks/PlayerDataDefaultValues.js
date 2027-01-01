export default {
    // Which one-time updates of older settings this profile already had (settingsMigration.js):
    // a new profile starts with the current defaults, so with all of them.
    settingsVersion: 2,
    name: null,
    authKey: null,
    geo: null,
    avatar: null,
    language: 'english',
    theme: 'default',
    // Subtle interface animations (assets/css/animations.css).
    animations: true,
    animationSpeed: 2,
    extrapolation: 0,
    // Clips: replays of the last seconds of the room (src/features/clips).
    // enabled: keep them in memory and save one with the hotkey or the in-game button;
    // autoGoal: save one after every goal (keeps the buffer running even when enabled is off);
    // seconds: clip length (5-120); goalDelay: seconds kept after a goal (0-10);
    // hotkey: KeyboardEvent.code values; folder: desktop folder ("" = Documents/CVApp Clips).
    clips: {
      enabled: false,
      autoGoal: false,
      seconds: 15,
      goalDelay: 2,
      hotkey: ["F8"],
      folder: "",
    },
    chat: {
      alwaysHide: false,
      opacity: 0.8,
      height: 200,
      neverHide: true
    },
    cursor: {
      neverHide: true
    },
    sound: {
      chat: true,
      crowd: true,
      main: true,
      highlight: true,
      gain: 1,
      // Each sound has its switch (chat, crowd and highlight above too), a volume (0-1) and an
      // optional file of the player's ("sound:<sha256>", in IndexedDB; null = the default sound).
      // No "version" here on purpose: see src/features/audio/soundSettings.js.
      goal: true,
      kick: true,
      join: true,
      leave: true,
      volumes: { goal: 1, kick: 1, chat: 1, highlight: 1, join: 1, leave: 1, crowd: 1 },
      files: { goal: null, kick: null, chat: null, highlight: null, join: null, leave: null, crowd: null },
    },
    renderer: {
      webGPU: true,
      discLineWidth: 4,
      generalLineWidth: 3,
      resolutionScale: 1,
      showTeamColors: true,
      showAvatars: true,
      showChatIndicators: true,
      // The lines of the stats box at the bottom left of the game (see src/features/game/statsView.js):
      // FPS, input lag, ping with the network graph, and packet loss.
      showFPS: true,
      showInputLag: true,
      showNetGraph: true,
      showPacketLoss: true,
      // FPS limit: "monitor" (the refresh rate of the monitor the window is on), "unlimited" or
      // "custom" (targetFPS). See utils/refreshRate.js.
      fpsLimit: "monitor",
      targetFPS: 144,
      // "windowed" or "fullscreen" (older "borderless"/"exclusive" are fullscreen, see utils/resolutions.js).
      displayMode: 'windowed',
      // Renderer resolution: the game is drawn at this size ("1280x720") and stretched to the game
      // area; "native" draws it at the area's own size.
      resolution: 'native',
      // Size of the desktop window in windowed mode; "native" = maximized.
      windowResolution: 'native',
      zoomCoeff: 1.0,
      // Highest zoom the wheel, the keys or a saved profile can reach (see features/game/zoom.js).
      maxZoom: 2.5,
      // Draw a frame as soon as a game key is pressed, without waiting for the FPS limit.
      immediateRender: true,
      extrapolationCache: true,
      playerAvatarTexturePath: null
    },
    // In-game HUD layout, arranged in Settings > Game view > Edit HUD (see
    // src/features/game/hudLayout.js): elements: { [scoreboard and its parts, stats and its parts,
    // chat]: { visible, anchor, x, y, scale, opacity, grouped, docked } }. Empty: the classic layout. The lines of the stats box are
    // shown or hidden by renderer.show*.
    hud: {
      elements: {},
    },
    // The player's own CSS, added after every other style while enabled (src/themes/customCss.js).
    // lineNumbers: whether its editor shows them.
    customCss: {
      enabled: true,
      code: "",
      lineNumbers: true,
    },
    keys: {
      up: ["KeyW", "ArrowUp"],
      down: ["KeyS", "ArrowDown"],
      left: ["KeyA", "ArrowLeft"],
      right: ["KeyD", "ArrowRight"],
      kick: ["Space", "KeyX", "CtrlLeft"],
      // Shows or hides the chat, as HaxBall's "Toggle Chat": no key until the player binds one.
      toggleChat: [],
    },
    // On-screen controls (Android). movement: "joystick" (appears where the thumb lands),
    // "fixedJoystick" (stays in the bottom-left corner) or "dpad" (a fixed cross).
    // viewA/viewB: the two zoom levels (1-7, as the number keys) the "View" button switches between.
    // opacity: of all the on-screen controls, 10-100 (%).
    touch: {
      movement: "joystick",
      viewA: 1,
      viewB: 3,
      opacity: 100,
    },
    // Saved team kits (Kits manager, /kits): [{ id, name, angle, text, stripes }], see features/kits/kits.js.
    kits: [],
    // Field background pictures, by slot: image ("default", a built-in variant or "custom:<sha256>"),
    // custom (the last uploaded picture) and scale. See features/game/fieldAssets.js.
    field: {
      grass: { image: "default", custom: null, scale: 2 },
      // Around the grass field: "default" draws nothing there (the stadium's own color).
      grassOutside: { image: "default", custom: null, scale: 2 },
      hockey: { image: "default", custom: null, scale: 2 },
      hockeyOutside: { image: "default", custom: null, scale: 2 },
    },
    // Room list: column it is sorted by (name, players, distance), direction, the distance filter in
    // km (0 = no limit), the "Show locked/full/empty" toggles (true shows the rooms with a password,
    // the full ones, the empty ones; older profiles have "all", "only" or "hide", read by
    // showsRooms), the countries shown (flag codes, [] = all) and the list shown: "all",
    // "favorites" or "recent" (see src/features/rooms/roomListView.js; favorites and visits are not
    // per profile: savedRooms.js).
    roomList: {
      sortBy: "distance",
      descending: false,
      maxDistance: 0,
      password: true,
      full: true,
      empty: true,
      flags: [],
      view: "all",
    },
    // Saved addon settings, by addon name:
    // plugins: { [name]: { enabled, vars: { [variable]: value } } }, libraries: { [name]: { vars } }
    addons: {
      plugins: {},
      libraries: {},
    },
    // The player's GitHub user, to publish new plugins from their fork of the catalog.
    githubUser: "",

    // Autojoin from the room list when a room is full (src/features/rooms/autoJoin.js). mode: "wait"
    // (join once the room list shows a free slot) or "retry" (join again right after each rejection).
    autoJoin: {
      enabled: false,
      mode: "wait",
    },

    // Create room dialog (src/features/rooms/CreateRoom.jsx), as the player left it last time.
    // name: "" = "<nick>'s room"; geoMode: "auto" (the player's own location) or "custom" (geo:
    // { lat, lon, flag }, null until chosen); mode: "form" or "script" (a Headless API script,
    // see src/features/rooms/create/headlessScript.js). The password is not kept.
    createRoom: {
      name: "",
      maxPlayers: 10,
      showInRoomList: true,
      geoMode: "auto",
      geo: { lat: null, lon: null, flag: "" },
      mode: "form",
      script: "",
    },

    // Discord Rich Presence (src/features/discord, desktop only): what your Discord profile shows
    // while you use the client, under CVApp's own Discord application. largeImage: an https link
    // to an image of your own ("" = CVApp's logo). Older versions also saved clientId, smallImage,
    // smallText, largeText, details and state: they are ignored now (see normalizeDiscordSettings).
    discord: {
      enabled: true,
      largeImage: "",
      showRoomName: true,
      showPlayers: true,
      showElapsed: true,
      showScore: true,
      showJoinButton: false,
    },
}
