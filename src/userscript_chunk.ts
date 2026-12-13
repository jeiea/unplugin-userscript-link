import type { OutputAsset, OutputChunk } from "rolldown";

export function isUserscriptChunk(file: OutputAsset | OutputChunk): file is OutputChunk {
  return file.type === "chunk" && file.fileName.endsWith(".user.js");
}
