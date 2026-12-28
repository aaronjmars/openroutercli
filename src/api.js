import { resolveAuth } from "./config.js";

export class APIError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = "APIError";
    this.status = status;
    this.body = body;
    this.exitCode = 2;
  }
}

function buildHeaders({ apiKey, referer, title, categories, extra }) {
  const headers = {
    Accept: "application/json",
    "HTTP-Referer": referer,
    "X-Title": title,
    "X-OpenRouter-Title": title,
  };
  if (categories) headers["X-OpenRouter-Categories"] = categories;
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return { ...headers, ...(extra || {}) };
}

function joinUrl(base, path) {
  if (/^https?:\/\//i.test(path)) return path;
  return base.replace(/\/$/, "") + (path.startsWith("/") ? path : "/" + path);
}

function joinOriginPath(base, rootPath, path) {
  const origin = new URL(base).origin;
  return joinUrl(origin + rootPath, path);
}

async function parseError(res) {
  const text = await res.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {}
  const message =
    (body && body.error && body.error.message) ||
    (typeof body === "string" ? body : `HTTP ${res.status}`);
  throw new APIError(`${res.status} ${res.statusText}: ${message}`, {
    status: res.status,
    body,
  });
}

// Array values repeat the key (`status=a&status=b`), the form list filters expect.
function buildQuery(query) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) for (const item of v) params.append(k, item);
    else params.append(k, v);
  }
  return params.toString();
}

export async function api(method, path, opts = {}) {
  const authOpts = { ...(opts.auth || {}) };
  if (opts.requiresManagement) authOpts.requiresManagement = true;
  const auth = await resolveAuth(authOpts);
  if (opts.anonymous) auth.apiKey = undefined;
  if (opts.requireAuth !== false && !auth.apiKey) {
    const msg = opts.requiresManagement
      ? "No API key set. This command needs a management key. Run `openrouter login --management` or set OPENROUTER_MANAGEMENT_KEY."
      : "No API key set. Run `openrouter login` or `openrouter login --key sk-or-...`, or set OPENROUTER_API_KEY.";
    const e = new Error(msg);
    e.exitCode = 3;
    throw e;
  }

  const requestUrl = opts.rootPath
    ? joinOriginPath(auth.baseUrl, opts.rootPath, path)
    : joinUrl(auth.baseUrl, path);
  const url = requestUrl + (opts.query ? "?" + buildQuery(opts.query) : "");
  const headers = buildHeaders({
    apiKey: auth.apiKey,
    referer: auth.referer,
    title: auth.title,
    categories: auth.categories,
    extra: opts.headers,
  });

  let body;
  if (opts.body !== undefined) {
    // Pass raw byte/string/streaming bodies straight through. FormData in
    // particular must reach fetch untouched so it can set the multipart
    // Content-Type (with boundary) itself.
    const raw =
      opts.body instanceof Uint8Array ||
      typeof opts.body === "string" ||
      (typeof FormData !== "undefined" && opts.body instanceof FormData) ||
      (typeof Blob !== "undefined" && opts.body instanceof Blob) ||
      opts.body instanceof ArrayBuffer ||
      opts.body instanceof URLSearchParams;
    if (raw) {
      body = opts.body;
    } else {
      body = JSON.stringify(opts.body);
      headers["Content-Type"] = "application/json";
    }
  }

  const res = await fetch(url, {
    method: method.toUpperCase(),
    headers,
    body,
    signal: opts.signal,
  });

  if (!res.ok) await parseError(res);

  if (opts.raw) return res;
  if (opts.binary) return new Uint8Array(await res.arrayBuffer());

  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// A failed body with no error object: name the status and id, and keep the
// body short instead of dumping the whole response.
function failureSummary(data) {
  const body = JSON.stringify(data);
  const short = body.length > 200 ? `${body.slice(0, 200)}...` : body;
  return `${data.status ?? data.type}${data.id ? ` (${data.id})` : ""}: ${short}`;
}

// Returns data, so it chains: api(...).then(assertNoResponseError).
export function assertNoResponseError(data) {
  if (!data || typeof data !== "object") return data;
  const err = data.error ?? (data.type === "error" || data.status === "failed" ? data : null);
  if (!err) return data;
  const message =
    typeof err === "string"
      ? err
      : err.message || (err === data ? failureSummary(data) : JSON.stringify(err));
  throw new APIError(`response error: ${message}`, { body: data });
}

// Streaming endpoints report failures as an in-band event rather than a
// non-2xx status, so nothing above this catches them.
export function assertNoStreamError(evt) {
  if (!evt) return;
  const err =
    evt.error ??
    (evt.type === "error" ? evt : null) ??
    (evt.type === "response.failed" ? (evt.response?.error ?? evt.response ?? evt) : null);
  if (!err) return;
  const message = (typeof err === "string" ? err : err.message) || JSON.stringify(err);
  throw new APIError(`stream error: ${message}`);
}

export async function* sseStream(res) {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf8");
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, "");
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      if (line.startsWith(":")) continue; // SSE comment / keepalive
      if (line.startsWith("data:")) {
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        try {
          yield JSON.parse(data);
        } catch {
          // ignore malformed chunk
        }
      }
    }
  }
}
