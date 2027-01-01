// Calls to the backend.  Every request carries the person's code (spec §2.1).
const params = new URLSearchParams(location.search);
if (params.get("api")) localStorage.setItem("share.api", params.get("api"));
export const BASE = (localStorage.getItem("share.api") || window.SHARE_API || "").replace(/\/$/, "");

export const code = {
  get: () => localStorage.getItem("share.code"),
  set: (c) => { if (c !== localStorage.getItem("share.code")) cache.clear(); localStorage.setItem("share.code", c); },
  clear: () => { localStorage.removeItem("share.code"); cache.clear(); },
};

// The last answers to the main reads, kept in this browser so the site opens at once.  While the fresh answers load
// (`cache.stale`), reads come from here and every change is refused: the screens can be browsed but are out of date.
const CACHED = [/^\/api\/(me|packets|school|leaderboard|tags|directory)$/, /^\/api\/packets\/\d+$/];
export const cache = {
  stale: false,
  offline: false,
  served: new Map(),   // what the current screen was given from here (path -> JSON), to tell later whether it changed
  ready: new Map(),    // fresh answers fetched ahead for a redraw: each answers one read, then goes
  kept(path) { this.served.set(path, JSON.stringify(this.data[path])); return structuredClone(this.data[path]); },
  data: (() => { try { return JSON.parse(localStorage.getItem("share.cache") || "{}"); } catch { return {}; } })(),
  ok: (path) => CACHED.some((re) => re.test(path)),
  get(path) { return this.data[path]; },
  put(path, v) {
    if (!this.ok(path)) return;
    this.data[path] = v;
    // packets visited most recently stay; the rest go when the store grows past ~3 MB
    let keys = Object.keys(this.data);
    let text = JSON.stringify(this.data);
    while (text.length > 3e6 && keys.length > 1) {
      const old = keys.find((k) => /^\/api\/packets\/\d+$/.test(k) && k !== path) || keys.find((k) => k !== path);
      delete this.data[old];
      keys = Object.keys(this.data);
      text = JSON.stringify(this.data);
    }
    try { localStorage.setItem("share.cache", text); } catch { /* full: keep it in memory only */ }
  },
  clear() { this.data = {}; this.stale = false; this.served.clear(); this.ready.clear(); localStorage.removeItem("share.cache"); },
};

export class ApiErr extends Error {
  constructor(status, code, detail, ref) { super(code); this.status = status; this.code = code; this.detail = detail; this.ref = ref; }
}

// Demo mode (the tutorial): `demo.handle(method, path, body)` answers from fixtures; anything it
// doesn't answer is a read from the real backend if it is a GET, and refused otherwise.
export const demo = { on: 0, handle: null, refuse: null };
const READS = [/^\/api\/(directory|tags|me|budget)$/, /^\/api\/images\/\d+$/];
const READ_POSTS = [/^\/api\/search$/, /^\/api\/questions\/similar$/];

async function req(method, path, body, opts = {}) {
  if (demo.on && demo.handle) {
    const v = await demo.handle(method, path, body);
    if (v !== undefined) return opts.raw ? new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } }) : v;
    // reads the demo doesn't answer (the real page behind the tutorial loading packets) fail quietly; only changes say why
    if (!(method === "GET" && READS.some((re) => re.test(path)))) { if (method !== "GET") demo.refuse?.(); throw new ApiErr(0, "demo"); }
  }
  if (cache.stale && !opts.fresh) {   // still loading: cached reads, no changes
    if (method === "GET" && cache.get(path) !== undefined && !opts.raw) return cache.kept(path);
    // reads sent as POST (search, plagiarism check) go through while loading; only changes wait
    if (method !== "GET" && (cache.offline || !READ_POSTS.some((re) => re.test(path)))) { cache.refuse?.(); throw new ApiErr(0, cache.offline ? "offline" : "loading"); }
  }
  if (method === "GET" && cache.ready.has(path) && !opts.fresh && !opts.raw) { const v = cache.ready.get(path); cache.ready.delete(path); return v; }
  const headers = {};
  const c = code.get();
  if (c) headers.Authorization = `Bearer ${c}`;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  let r;
  try {
    r = await fetch(BASE + path, { method, headers, body: payload, signal: opts.signal });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    // no connection: the site carries on from its kept answers (offline mode) until it can reach the server again
    if (!opts.fresh) window.dispatchEvent(new Event("share:offline"));
    if (method === "GET" && cache.get(path) !== undefined && !opts.raw && !opts.fresh) return cache.kept(path);
    throw new ApiErr(0, "offline");
  }
  if (opts.raw) {
    if (!r.ok) throw await asErr(r);
    return r;
  }
  if (!r.ok) {
    const e = await asErr(r);
    if (e.status === 401 && path !== "/api/signin") window.dispatchEvent(new Event("share:signedout"));
    throw e;
  }
  if (!r.headers.get("content-type")?.includes("json")) return r;
  const v = await r.json();
  if (method === "GET") cache.put(path, v);
  return v;
}

async function asErr(r) {
  let d = {};
  try { d = await r.json(); } catch { /* not JSON */ }
  return new ApiErr(r.status, d.error || "failed", d.detail, d.ref || d.detail?.ref);
}

export const api = {
  get: (p, o) => req("GET", p, undefined, o),
  post: (p, b, o) => req("POST", p, b ?? {}, o),
  put: (p, b) => req("PUT", p, b ?? {}),
  patch: (p, b) => req("PATCH", p, b ?? {}),
  del: (p, b) => req("DELETE", p, b),
  raw: (method, p, b, o = {}) => req(method, p, b, { ...o, raw: true }),
};

/** POST that downloads a file; returns {blob, name}. */
export async function fetchFile(path, body, method = "POST") {
  const r = await api.raw(method, path, method === "GET" ? undefined : body);
  const cd = r.headers.get("content-disposition") || "";
  const name = (cd.match(/filename="([^"]+)"/) || [])[1] || "download";
  return { blob: await r.blob(), name };
}

/** Server-sent events from a POST/GET; calls onEvent(obj) for each data line. */
export async function stream(method, path, onEvent, signal) {
  const r = await api.raw(method, path, method === "POST" ? {} : undefined, { signal });
  if (!r.headers.get("content-type")?.includes("event-stream")) { onEvent(await r.json()); return; }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      for (const line of chunk.split("\n")) if (line.startsWith("data:")) {
        try { onEvent(JSON.parse(line.slice(5))); } catch { /* partial */ }
      }
    }
  }
}

// Images are served only through the authenticated endpoint, shown via object URLs.
const imgCache = new Map();
export async function imageURL(id) {
  if (!id) return null;
  if (!imgCache.has(id)) imgCache.set(id, api.raw("GET", `/api/images/${id}`).then((r) => r.blob()).then((b) => URL.createObjectURL(b)));
  try { return await imgCache.get(id); } catch (e) { imgCache.delete(id); throw e; }
}
export async function imageBlob(id) {
  const r = await api.raw("GET", `/api/images/${id}`);
  return r.blob();
}
