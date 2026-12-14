// Media inputs: local paths become base64 data URLs; URLs pass through.
// Also the poller for async media jobs (image and speech).

import { api } from "./api.js";
import { authFromValues, numberOption } from "./args.js";
import { info } from "./output.js";

const MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
};

function extOf(value) {
  const path = value.split(/[?#]/)[0];
  const name = path.split("/").pop() || "";
  return name.includes(".") ? name.split(".").pop().toLowerCase() : "";
}

// "image" | "audio" | "video" | undefined, from a data: URL mime or the extension.
export function mediaKind(value) {
  const m = /^data:([a-z]+)\//i.exec(value);
  const mime = m ? `${m[1].toLowerCase()}/` : MIME[extOf(value)] || "";
  return mime.split("/")[0] || undefined;
}

// http(s) and data: URLs pass through; a local path becomes a base64 data URL.
export async function mediaUrl(value) {
  if (/^https?:\/\//i.test(value) || value.startsWith("data:")) return value;
  const { readFile } = await import("node:fs/promises");
  const buf = await readFile(value);
  const mime = MIME[extOf(value)] || "application/octet-stream";
  return `data:${mime};base64,${buf.toString("base64")}`;
}

// GET <path> once, or with --wait until completed/failed. Shared by image and speech jobs.
export async function jobCommand(path, values, print) {
  const get = () => api("GET", path, { auth: authFromValues(values) });
  if (!values.wait) {
    const data = await get();
    print(data);
    return data.status === "failed" ? 4 : 0;
  }
  const interval = (numberOption(values.interval, "--interval") ?? 5) * 1000;
  const timeout = (numberOption(values.timeout, "--timeout") ?? 600) * 1000;
  if (interval <= 0) throw new Error("--interval must be greater than 0");
  if (timeout <= 0) throw new Error("--timeout must be greater than 0");
  const start = Date.now();
  while (true) {
    const data = await get();
    info(`status: ${data.status}`);
    if (data.status === "completed" || data.status === "failed") {
      print(data);
      return data.status === "failed" ? 4 : 0;
    }
    if (Date.now() - start > timeout) throw new Error("timeout waiting for job");
    await new Promise((r) => setTimeout(r, interval));
  }
}

export const JOB_OPTIONS = {
  wait: { type: "boolean" },
  interval: { type: "string" },
  timeout: { type: "string" },
};
