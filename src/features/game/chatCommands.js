// The chat commands. BUILTIN_COMMANDS is the one list of the client's own commands: what each one
// takes, what it does and who can use it. Game.jsx runs them (and answers a wrong use with their
// usage), the chat box suggests them while "/" is typed, and /help lists them. Commands added by
// client plugins (app.addChatCommand, see clientPlugins.js) are listed after them.
import { t } from "../../i18n/index.js";
import { COLORS_USAGE } from "../kits/kits.js";

// access: "host" (only the room's host), "admin" (room admins; the host is one) or none (anyone).
// The descriptions are functions, so they are read in the language the player has now.
const BUILTIN_COMMANDS = [
  { name: "avatar", args: "<avatar>", description: () => t("Sets your avatar (up to 2 characters)") },
  { name: "bench", args: "[seconds] [label] [external] [bots=N] [stadium=Name] | stop", description: () => t("Measures the game's performance and saves a report") },
  { name: "checksum", description: () => t("Shows the name and checksum of the current stadium") },
  { name: "clear_avatar", description: () => t("Removes your avatar") },
  { name: "clear_bans", access: "host", description: () => t("Lifts every ban of the room") },
  { name: "clear_password", access: "host", description: () => t("Removes the room's password") },
  { name: "colors", args: COLORS_USAGE.replace(/^\/colors /, ""), access: "admin", description: () => t("Changes a team's colors (\"/colors red clear\" puts the default ones back)") },
  { name: "extrapolation", args: "<msec>", description: () => t("Draws the game this many milliseconds ahead, from -200 to 200") },
  { name: "handicap", args: "<msec>", description: () => t("Adds this many milliseconds to your ping, from 0 to 300") },
  { name: "help", args: "[command]", description: () => t("Lists the chat commands, or shows how to use one") },
  { name: "kick_ratelimit", args: "<min> <rate> <burst>", access: "admin", description: () => t("Limits how often players can kick the ball") },
  { name: "kits", description: () => t("Opens the kits manager") },
  { name: "recaptcha", args: "<on|off>", access: "host", description: () => t("Turns on or off the captcha players must solve to join") },
  { name: "set_password", args: "<password>", access: "host", description: () => t("Puts a password on the room") },
  { name: "store", description: () => t("Saves the current stadium in your saved stadiums") },
  { name: "token", args: "<token>", access: "host", description: () => t("Gives the room a new token, so it gets a link") },
];

const usageOf = (name, args) => (args ? `/${name} ${args}` : `/${name}`);
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// The definition of one of the client's own commands ({ name, args, access }), or null.
export function findBuiltinCommand(name) {
  return BUILTIN_COMMANDS.find((command) => command.name === name) ?? null;
}

// "/kick_ratelimit <min> <rate> <burst>": how a client command is written.
export function commandUsage(name) {
  return usageOf(name, findBuiltinCommand(name)?.args);
}

// Every command as the chat shows it: { name, usage, description, access, plugin }, the client's
// own first, then the plugins' ({ name, description } from getChatCommands()) by name. A plugin
// command named as one of the client's never runs, so it is left out.
export function listCommands(pluginCommands = []) {
  const builtin = BUILTIN_COMMANDS.map(({ name, args, access = null, description }) => ({
    name, usage: usageOf(name, args), description: description(), access, plugin: false,
  }));
  const taken = new Set(builtin.map((command) => command.name));
  const plugins = pluginCommands
    .filter((command) => command?.name && !taken.has(command.name))
    .map(({ name, description }) => ({ name, usage: `/${name}`, description: String(description ?? ""), access: null, plugin: true }))
    .sort(byName);
  return [...builtin, ...plugins];
}

export function findCommand(commands, name) {
  return commands.find((command) => command.name === name) ?? null;
}

// What the player may do in `room`: { isHost, isAdmin }. The host counts as an admin.
export function commandPermissions(room) {
  const isHost = !!room?.isHost;
  return { isHost, isAdmin: isHost || !!room?.currentPlayer?.isAdmin };
}

export function canUseCommand(command, { isHost = false, isAdmin = false } = {}) {
  if (command?.access === "host") return isHost;
  if (command?.access === "admin") return isHost || isAdmin;
  return true;
}

// The mark of a command only some players can use: "Host only", "Admins only", or "".
export function accessLabel(command) {
  if (command?.access === "host") return t("Host only");
  if (command?.access === "admin") return t("Admins only");
  return "";
}

// What a player who can't use `command` is told.
export function accessDeniedText(command) {
  return command.access === "host"
    ? t("Only the host can use /{command}.", { command: command.name })
    : t("Only room admins can use /{command}.", { command: command.name });
}

// The commands whose name starts with `query` (any case), by name. A name typed in full comes first.
export function matchCommands(commands, query) {
  const prefix = String(query ?? "").toLowerCase();
  return commands.filter((command) => command.name.startsWith(prefix)).sort(byName);
}

// What a chat text with the cursor at `cursor` says about a command, or null when it does not
// start with "/" (or the cursor is before it): { name, query, typingName }. `name` is the word after
// "/", `query` the part of it before the cursor, and typingName whether the cursor is on that word
// (false once the arguments are being written).
export function readCommandInput(value, cursor) {
  const text = String(value ?? "");
  if (text[0] !== "/") return null;
  const at = Number.isFinite(cursor) ? Math.min(text.length, cursor) : text.length;
  if (at < 1) return null;
  const name = text.slice(1).split(/\s/, 1)[0];
  const typingName = at <= 1 + name.length;
  return { name, query: typingName ? text.slice(1, at) : name, typingName };
}

// The chat text with its command word replaced by "/name" and a space after it (the arguments
// already written are kept), never longer than maxLength. Returns { value, cursor }: the cursor
// goes where the first argument is written.
export function completeCommand(value, name, maxLength = Infinity) {
  const text = String(value ?? "");
  const rest = text.slice(1).replace(/^\S*/, "");
  const head = `/${name}`;
  const next = (head + (rest || " ")).slice(0, maxLength);
  return { value: next, cursor: Math.min(next.length, head.length + 1) };
}

// The words of "/help [command]" after "help": the command asked about ("kick_ratelimit", also
// written "/kick_ratelimit"), or "" for the whole list.
export function helpTopic(args) {
  const word = (Array.isArray(args) ? args : String(args ?? "").split(/\s+/)).find((w) => w && w.trim()) ?? "";
  return word.trim().replace(/^\//, "").toLowerCase();
}

const helpLine = (command) => {
  const text = command.description ? `${command.usage} - ${command.description}` : command.usage;
  return command.access ? `${text} (${accessLabel(command)})` : text;
};

// What /help writes in the chat, one notice per line: every command (the client's, then the
// plugins'), or how to use the one `topic` names (see helpTopic).
export function helpLines(commands, topic = "") {
  if (topic) {
    const command = findCommand(commands, topic);
    if (!command) return [t("Unknown command: {command}", { command: topic })];
    return [
      t("Usage: {usage}", { usage: command.usage }),
      ...(command.description ? [command.description] : []),
      ...(command.access ? [accessDeniedText(command)] : []),
    ];
  }
  const builtin = commands.filter((command) => !command.plugin);
  const plugins = commands.filter((command) => command.plugin);
  return [
    t("Chat commands (/help <command> shows how to use one):"),
    ...builtin.map(helpLine),
    ...(plugins.length ? [t("Plugin commands:"), ...plugins.map(helpLine)] : []),
  ];
}
