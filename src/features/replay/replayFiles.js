// Read a local replay file and validate its HBR2 payload before handing it to the replay player.
export async function readReplayFile(file, replayApi) {
  if (!file) return null;
  if (typeof file.arrayBuffer !== "function") {
    throw new TypeError("The selected file cannot be read.");
  }
  if (typeof replayApi?.readAll !== "function") {
    throw new Error("The replay player is not ready.");
  }

  const data = new Uint8Array(await file.arrayBuffer());
  replayApi.readAll(data); // validates the file format before navigation
  return data;
}
