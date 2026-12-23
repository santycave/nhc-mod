// What the debug screens do with the log's files: open their folders, save a debug report.
import { downloadFile } from "../../utils/downloadFile.js";
import { debugSession, logAsText } from "./debugLog.js";
import { fileStamp } from "../../../debug/logCore.js";

const shell = () => window.nw?.Shell;

export const canOpenFolders = () => !!debugSession.filesOk && !!shell();

export function openDebugFolder() {
  shell()?.openItem(debugSession.paths.base);
}

// Explorer with the crash's report.txt selected.
export function openCrashFolder(crash) {
  if (crash?.file) shell()?.showItemInFolder(crash.file);
}

// Desktop: a .zip in Debug/reports with the logs, the crash reports and the system, shown in its
// folder. Elsewhere: this run's log downloaded as a text file. Resolves to what was saved.
export async function saveDebugReport() {
  debugSession.log("info", "debug", "Saving a debug report");
  // A frame for the button to show it is working: zipping the crash dumps takes a moment.
  await new Promise((resolve) => setTimeout(resolve, 30));
  if (debugSession.exportReport) {
    const file = debugSession.exportReport(`User agent: ${navigator.userAgent}`);
    shell()?.showItemInFolder(file);
    return file;
  }
  const name = `nhcmod-log-${fileStamp(Date.now())}.txt`;
  downloadFile(name, "text/plain", logAsText());
  return name;
}
