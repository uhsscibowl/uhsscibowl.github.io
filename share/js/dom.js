// Tiny DOM helpers: h() builds elements, plus icons, toasts, dialogs and pickers.

export function h(tag, attrs, ...kids) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name || "div");
  if (classes.length) el.className = classes.join(" ");
  if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "onclick" && name === "button") el.addEventListener("click", busyWrap(el, v));
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") el.className += (el.className ? " " : "") + v;
    else if (k === "style" && typeof v === "object") for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith("--")) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k === "value") el.value = v;
    else if (k === "checked" || k === "disabled" || k === "readOnly" || k === "selected") el[k] = !!v;
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  add(el, kids);
  return el;
}

function add(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

// ---------------------------------------------------------------- busy buttons
// A click handler that returns a promise turns its button purple with a spinner (same width) and
// blocks the whole page until the promise settles, so nothing else can be clicked meanwhile.
// Each busy job remembers how many pausing dialogs were open when it started: a dialog opened by a busy
// handler (e.g. a confirmation) pauses the jobs below it and stays usable, and a job started inside
// that dialog blocks the page again until it finishes.
const jobs = new Set();          // {el, level}
let starting = 0, pausers = 0;
const blocker = () => document.getElementById("blocker") || document.body.appendChild(Object.assign(document.createElement("div"), { id: "blocker" }));
function sync() {
  let on = false, since = Infinity;
  for (const j of jobs) { const live = j.level >= pausers; if (live) { on = true; since = Math.min(since, j.at); } j.el?.classList.toggle("busy", live); }
  document.body.classList.toggle("busy-all", on);
  if (on) blocker();
  // only windows that were open before the running job are frozen: one it opened itself (a confirmation) stays usable
  // even if the counting of pausing windows goes wrong (a window closing while another opens)
  document.querySelectorAll("dialog[open]").forEach((d) => d.classList.toggle("frozen", on && (d._at || 0) < since));
}
export async function busy(el, promise, level = pausers, at = performance.now()) {
  const job = { el, level, at };
  jobs.add(job);
  if (el) el.disabled = true;
  sync();
  try { return await promise; } finally {
    jobs.delete(job);
    if (el) { el.classList.remove("busy"); el.disabled = !!el._want; }   // _want: disabled on purpose meanwhile (e.g. Save with nothing left to save)
    sync();
  }
}
function pause() {
  if (!jobs.size && !starting) return () => {};
  pausers++; sync();
  return () => { pausers--; sync(); };
}
function busyWrap(el, fn) {
  return (e) => {
    // while a job runs, only a window it opened itself (a confirmation, not frozen) takes clicks
    const win = el?.closest?.("dialog");
    if (document.body.classList.contains("busy-all") && !(win && win.open && !win.classList.contains("frozen"))) { e.preventDefault(); return; }
    const level = pausers, at = performance.now();
    starting++;
    let r;
    try { r = fn(e); } finally { starting--; }
    if (r && typeof r.then === "function") busy(el, r, level, at);
  };
}
/** Input that JS refused: the button turns red and shakes; `fields` (inputs) get a red outline until edited. */
export function shake(el, ...fields) {
  if (el) {
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
    setTimeout(() => el.classList.remove("shake"), 700);
  }
  for (const f of fields.flat()) {
    if (!f) continue;
    f.classList.add("bad");
    const off = () => { f.classList.remove("bad"); f.removeEventListener("input", off); f.removeEventListener("change", off); };
    f.addEventListener("input", off); f.addEventListener("change", off);
  }
}

/** First-time hints: until it is clicked once (remembered in this browser), `el` pulses gently. */
// hints are for people who can use the control: off for the admin and on read-only screens (the editor sets it)
export const hints = { off: false };
export function hint(el, key) {
  if (!el || hints.off || localStorage.getItem("share.seen." + key)) return el;
  el.classList.add("hint");
  el.addEventListener("click", () => { localStorage.setItem("share.seen." + key, "1"); document.querySelectorAll(`.hint[data-hint="${key}"]`).forEach((x) => x.classList.remove("hint")); }, { capture: true });
  el.dataset.hint = key;
  return el;
}

/** In the tutorial: something that only works for real shakes, and a red line at the bottom of the window says so. */
export function demoRefused(el) {
  if (el) shake(el);
  let note = document.getElementById("demo-note");
  if (!note) {
    note = h("div", { id: "demo-note" }, "Not available in demo mode");
    (document.querySelector("dialog.tutorial-dialog") || document.body).append(note);
  }
  note.classList.add("on");
  clearTimeout(note._t);
  note._t = setTimeout(() => note.classList.remove("on"), 2200);
}

/** Copy text and say so. */
export async function copyText(text, detail = null) {
  try { await navigator.clipboard.writeText(text); message("Copied", { kind: "ok", detail, ms: detail ? 4000 : 1400 }); }
  catch { message("Failed", { kind: "bad" }); }
}

const BRANDS = new Set(["discord", "google"]);   // brand icons (Font Awesome's brands font), whatever style is asked for
export const icon = (name, style = "solid") => h(`i.fa-${BRANDS.has(name) ? "brands" : style}.fa-${name}`, { "aria-hidden": "true" });
/** Offline: Wi-Fi with a line through it. */
export const offIcon = () => h("span.officon", { "aria-hidden": "true" }, icon("wifi"), icon("slash"));

/** A button: icon (optional), label (optional), tooltip title. */
export function btn(cls, ic, label, title, onClick, extra = {}) {
  // a tooltip only when it says more than the label
  return h("button" + (cls ? "." + cls.split(" ").join(".") : ""), { type: "button", title: title && title !== label ? title : undefined, "aria-label": title || label, onclick: onClick, ...extra },
    ic ? icon(ic) : null, label ?? null);
}

export function clear(el, ...kids) { el.replaceChildren(); add(el, kids); return el; }

// ---------------------------------------------------------------- toasts
// ---------------------------------------------------------------- messages
// Every message is a small popup in the middle of the window, never a line at the bottom.  Good news closes itself
// after a moment (or on any click); warnings stay a little longer; errors stay until closed and say what to do.
const ICONS = { ok: "circle-check", tint: "circle-info", warn: "triangle-exclamation", bad: "circle-xmark" };
export function message(text, { kind = "tint", detail = null, extra = null, ms = null, ref = null } = {}) {
  const stays = kind === "bad" || extra;
  const close = btn("btn icon flat sm", "xmark", null, "Close", () => d.close());
  const d = dialog({ class: "msg " + kind, role: kind === "bad" ? "alertdialog" : "status" },
    h("div.row.nw", h("span.msgicon", icon(ICONS[kind] || ICONS.tint)), h("b.grow", text), stays ? close : null),
    detail ? h("p.soft", detail) : null,
    extra,
    ref ? h("p.soft.mono.ref", "Error code " + ref) : null);
  if (!stays) {
    d.addEventListener("click", () => d.close());
    setTimeout(() => d.open && d.close(), ms ?? (kind === "warn" ? 3500 : 1800));
  }
  return d;
}
export function toast(text, kind = "", ms) { message(text, { kind: kind || "tint", ms }); }
/** "Saved" for pages where several things are edited in a row: each change is saved at once, but the popup waits until
 *  nothing has changed for 5 seconds (every save restarts the wait), so editing a whole page is never interrupted. */
let savedTimer = null;
export function savedLater() {
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { savedTimer = null; toast("Saved", "ok", 1000); }, 5000);
}
// typing again before it shows: no popup at all (it would get in the way; the change is saved anyway)
document.addEventListener("input", () => { if (savedTimer) { clearTimeout(savedTimer); savedTimer = null; } }, true);
/** Pills with × plus a type-to-find box that adds an existing item or a new one (Enter): packet tags, groups.
 *  `cur`: the chosen names (changed in place); `all()`: every existing name; onAdd(name) and onRemove(name) save. */
export function tagEditor(cur, all, { prefix = "#", ic = "hashtag", onAdd, onRemove, readOnly = false, tip = null } = {}) {
  const list = h("div.row.tagchips");
  let root = list;
  const draw = () => {
    clear(list, cur.map((t) => h("span.pill.sm.tint", prefix + t,
      readOnly ? null : h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: async () => {
        const i = cur.indexOf(t); if (i >= 0) cur.splice(i, 1); draw(); await onRemove?.(t);
      } }, "×"))));
    if (tip) root.dataset.tip = tip(cur);   // e.g., "Groups (2)", kept up to date
  };
  draw();
  if (readOnly) return list;
  const pk = picker(prefix || "+", () => {
    const inp = pk.querySelector("input").value.trim().replace(/^#/, "");
    const names = all();
    const opts = names.filter((t) => !cur.includes(t)).map((t) => ({ key: t, label: t, icon: ic }));
    if (inp && !names.some((t) => t.toLowerCase() === inp.toLowerCase()) && !cur.some((t) => t.toLowerCase() === inp.toLowerCase()))
      opts.unshift({ key: inp, label: inp, icon: "plus" });
    return opts;
  }, async (o) => { if (!cur.includes(o.key)) { cur.push(o.key); draw(); await onAdd?.(o.key); } });
  const box = h("div.col.tageditor", list, pk);
  root = box; draw();
  box.focus = () => pk.querySelector("input").focus();
  box.redraw = draw;
  return box;
}
/** An AI job as a timeline that only moves forward: each AI that was busy or failed (with its key and why), then what is
 *  happening now (finding an AI, generating with how many questions written, "12" or "12/48", or reading the reply).
 *  `failed`: it stopped at its last step. */
export function aiSteps(p = {}, failed = false) {
  const now = (ic) => (failed ? icon("xmark") : ic || h("span.pulse.ai"));
  const model = (m) => (m ? h("span.pill.sm.ghost.mono", m.replace(/^.*\//, "")) : null);
  const count = p.done ? h("span.pill.sm", { title: `${p.done} questions` }, icon("layer-group"), " ", p.total ? `${p.done}/${p.total}` : String(p.done)) : null;
  const row = (cls, ic, text, ...extra) => h("tr.step" + cls, h("td.ic", ic), h("td", text), h("td", h("span.row", ...extra)));
  const rows = (p.tried || []).map((t) => row(".done", icon("xmark"), h("span.mono", t.model.replace(/^.*\//, "")), t.key ? h("span", `#${t.key}`) : null, t.why ? h("span.pill.sm.bad", t.why) : null));
  const left = p.retries_left != null ? h("span.soft", p.retries_left === 1 ? "1 retry left" : `${p.retries_left} retries left`) : null;
  const step = p.step || "finding";
  if (step === "finding") rows.push(row(".now", now(), "Finding AI", left));
  else if (step === "generating") rows.push(row(".now", now(), "Generating", model(p.model), count));
  else rows.push(row(".done", icon("check"), "Generating", model(p.model), count), row(".now", now(), "Parsing response"));
  return h("div.col", h("table.steps", h("tbody", rows)));
}

let contact = "";   // the admin's Discord (admin settings), for errors that need a person
export function setContact(c) { contact = c || ""; }

// Every refused or failed operation says what did not happen (spec §5.6).  Two words at most.
const MESSAGES = {
  bad_code: "Code not recognized", throttled: "Too many", no_access: "No access", no_packet: "Not found",
  captains_only: "Captains only", admin_only: "Admin only", name_taken: "Name taken", bad_name: "Name needed",
  published: "Published", need_captain: "Captain needed", taken: "Username taken", bad_username: "Invalid username",
  bad_discord: "Invalid Discord", bad_grade: "Invalid grade", usernames: "Check usernames", limit: "Limit reached",
  too_large: "Too large", bad_image: "Invalid image", bad_zip: "Invalid ZIP", latex_failed: "Compile failed",
  budget: "AI budget resets at midnight", minute: (e) => (e?.detail?.wait ? `Wait ${e.detail.wait}s` : "Wait"), visual: "Not available for visual bonuses",
  exhausted: "AI unavailable", review_mine: (e) => (e?.detail?.daily ? `${e.detail.daily} reviews per day` : "Limit reached"), review_site: "Reviews resume at midnight",
  running: "Already running", gone: "Question gone", self: "Not yourself", not_empty: "Not empty", not_deleted: "Delete first",
  has_people: "Has members", no_school: "No school", conflict: "Already exists", offline: "Offline", empty: "Empty question", unfinished: "Unfinished", no_group: "Not found", bad_initials: "Invalid initials",
  community: "Community packet", demo: "", bad_question: "Invalid question", db_error: "Server error", nothing: "Nothing selected",
  dump: "Dump packet", stale: "Changed since", loading: "Still loading", bad_reply: "Couldn't parse",
  no_discord: "Not available", discord: "Discord error", official_name: "Official name", bad_date: "Invalid date", official_problems: "Not ready", not_official: "Not allowed",
};
export function errText(e) {
  const m = MESSAGES[e?.code];
  return (typeof m === "function" ? m(e) : m) || (e?.status >= 500 ? "Server error" : "Failed");
}
const SERVER = new Set(["db_error", "server_error", "latex_failed", "ai_failed", "failed", "code_collision"]);
/** An error popup: what did not happen, what to do about it, and the error code to quote (also in the Modal logs).
 *  `fix` adds a way out (the import window passes its external-AI route for AI errors). */
export function fail(e, { fix = null } = {}) {
  if (e?.code === "demo") return;
  if (e?.code === "offline") { refuseOffline(lastPressed?.closest ? lastPressed.closest("button, a, .toggle, label") || lastPressed : null); return; }
  console.warn(e);
  const ai = ["exhausted", "ai_failed", "cancelled_ai"].includes(e?.code);
  const person = !ai && (SERVER.has(e?.code) || e?.status >= 500 || !MESSAGES[e?.code]) && contact;
  message(errText(e), { kind: "bad", ref: e?.ref,
    extra: (ai && fix) || person ? h("div.col.fixes", ai && fix ? fix() : null,
      person ? h("p", "DM ", h("b.mono", contact), " on Discord") : null) : null });
}

// The control last pressed, so a refused action (e.g. in the tutorial) can shake it.
export let lastPressed = null;
document.addEventListener("pointerdown", (e) => { lastPressed = e.target.closest("button, a, .toggle, input, select, label") || e.target; }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Enter") lastPressed = document.activeElement; }, true);

// ---------------------------------------------------------------- dialogs
export function dialog(...kids) {
  const d = h("dialog", ...kids);
  d._at = performance.now();
  document.body.append(d);
  const resume = pause();
  d.addEventListener("close", () => { d.remove(); resume(); });
  // a click on the backdrop (pressed and released outside the box) closes it like Escape; an open menu closes first
  const out = (e) => { const r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
  let down = false;
  d.addEventListener("mousedown", (e) => { down = e.target === d && out(e) && !openPop && !document.body.classList.contains("busy-all"); });
  d.addEventListener("click", (e) => { if (down && e.target === d && out(e) && d.dispatchEvent(new Event("cancel", { cancelable: true }))) d.close(); down = false; });
  // a window with work in progress (data-sticky) ignores Escape and clicks outside: only its own buttons close it;
  // a window with a guard (d.guard) gets one refusal first (its guard shakes the confirm button), then closes normally
  d.addEventListener("cancel", (e) => {
    if (d.dataset.sticky) { e.preventDefault(); return; }
    if (d.guard && d.guard()) e.preventDefault();
  });
  d.showModal();
  return d;
}

/** Confirm with ✓ / ✕.  `extra` nodes go above the buttons (e.g. "Export first?" buttons). */
export function confirm(text, extra = null, okClass = "solid", ready = null) {
  return new Promise((res) => {
    let ok = false;
    const yes = btn("btn icon " + okClass, "check", null, "Confirm", () => { ok = true; d.close(); }, { hidden: !!ready });
    const d = dialog(text ? h("h2", text) : null, extra,
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()), yes));
    if (ready) ready.then(() => (yes.hidden = false));
    d.addEventListener("close", () => res(ok));
  });
}

/** Ask for one line of text. */
export function ask(title, placeholder, value = "", type = "text") {
  return new Promise((res) => {
    let out = null;
    const inp = h("input.box", { type, placeholder, value, style: { width: "100%" } });
    const d = dialog(title ? h("h2", title) : null,
      h("form", { method: "dialog", onsubmit: (e) => { e.preventDefault(); out = inp.value; d.close(); } }, inp,
        h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
          h("button.btn.icon.solid", { type: "submit", title: "Confirm" }, icon("check")))));
    d.addEventListener("close", () => res(out));
    setTimeout(() => inp.focus(), 0);
  });
}

/** Show a code once (spec §2.1). */
export function showCode(code, who) {
  const d = dialog(who ? h("h2", who) : null,
    h("div.row", h("span.codebox", code), btn("btn icon", "copy", null, "Copy", () => { navigator.clipboard.writeText(code); toast("Copied"); })),
    h("p.soft", "Will not be shown again"),
    h("div.actions", btn("btn solid icon", "check", null, "Done", () => d.close())));
  return d;
}

// ---------------------------------------------------------------- popover menus
let openPop = null, popAnchor = null;
export function popover(anchor, content) {
  closePop();
  const p = h("div.pop", content);
  // fixed to the viewport, inside the topmost open dialog if there is one (dialogs sit above the page);
  // it follows its anchor when the page scrolls
  p.style.position = "fixed";
  const dialogs = [...document.querySelectorAll("dialog[open]")];
  (dialogs[dialogs.length - 1] || document.body).append(p);
  openPop = p; popAnchor = anchor;
  placePop();
  window.addEventListener("scroll", placePop, true);
  window.addEventListener("resize", placePop);
  setTimeout(() => document.addEventListener("click", outside, true), 0);
  return p;
}
export function placePop() {
  if (!openPop || !popAnchor) return;
  const r = popAnchor.getBoundingClientRect(), w = openPop.offsetWidth, ht = openPop.offsetHeight;
  // below the anchor, or above it when the bottom of the window would cut it off
  const below = r.bottom + 6, above = r.top - 6 - ht;
  const top = below + ht > window.innerHeight - 8 && above >= 8 ? above : Math.max(8, Math.min(below, window.innerHeight - 60));
  openPop.style.top = `${top}px`;
  openPop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 12))}px`;
}
// a click outside closes the popover; a click on its own anchor closes it too, instead of opening it again
function outside(e) {
  if (!openPop || openPop.contains(e.target)) return;
  if (popAnchor && popAnchor.contains(e.target)) { e.stopPropagation(); e.preventDefault(); }
  closePop();
}
// Escape closes an open popover only, not the dialog underneath it
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && openPop) { e.preventDefault(); e.stopPropagation(); closePop(); } }, true);
export function closePop() {
  if (openPop) openPop.remove();
  openPop = null; popAnchor = null;
  document.removeEventListener("click", outside, true);
  window.removeEventListener("scroll", placePop, true);
  window.removeEventListener("resize", placePop);
}

/** SortableJS with the site's drag style: no browser drag image or move cursor; items slide in place. */
export function sortable(el, opts) {
  return window.Sortable && window.Sortable.create(el, { animation: 150, forceFallback: true, fallbackOnBody: true, fallbackTolerance: 3, ...opts });
}

/** An input with the site's own suggestion list (instead of the browser's datalist): matching options show under it
 *  while it has focus; a click (or Enter on the highlighted one) puts the option in the box. */
export function combo(inp, getOptions, max = 30) {
  const list = h("div.list.combolist", { hidden: true });
  let hi = -1, shown = [];
  const render = () => {
    const q = inp.value.trim().toLowerCase();
    shown = getOptions().filter((o) => !q || o.toLowerCase().includes(q)).slice(0, max);
    if (shown.length === 1 && shown[0].toLowerCase() === q) shown = [];
    hi = Math.min(hi, shown.length - 1);
    clear(list, shown.map((o, i) => h("button" + (i === hi ? ".hi" : ""), { type: "button", onmousedown: (e) => { e.preventDefault(); take(o); } }, o)));
    list.hidden = !shown.length || document.activeElement !== inp;
  };
  const take = (o) => { inp.value = o; inp.dispatchEvent(new Event("input", { bubbles: true })); list.hidden = true; };
  inp.addEventListener("input", render);
  inp.addEventListener("focus", render);
  inp.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 100));
  inp.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "ArrowDown") { hi = Math.min(hi + 1, shown.length - 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { hi = Math.max(hi - 1, 0); render(); e.preventDefault(); }
    else if (e.key === "Enter" && shown[hi]) { take(shown[hi]); e.preventDefault(); }
    else if (e.key === "Escape") { list.hidden = true; e.stopPropagation(); }
  });
  return h("span.combo", inp, list);
}

/** Type-to-search picker.  options: [{key, label, icon}] ; onPick(option). */
export function picker(placeholder, getOptions, onPick, current = null) {
  // `current`: the key chosen now, highlighted first (and marked) until something is typed
  const inp = h("input.box", { placeholder, style: { width: "100%" } });
  const list = h("div.list", { hidden: true });
  let hi = 0, shown = [], typed = false;
  const render = () => {
    const q = inp.value.trim().toLowerCase();
    shown = getOptions().filter((o) => !q || o.label.toLowerCase().includes(q)).slice(0, 40);
    if (!typed && current != null) hi = Math.max(0, shown.findIndex((o) => o.key === current));
    hi = Math.min(hi, Math.max(0, shown.length - 1));
    clear(list, shown.map((o, i) => h("button" + (i === hi ? ".hi" : ""), { type: "button", onmousedown: (e) => { e.preventDefault(); pick(o); } },
      o.key === current ? icon("check") : o.icon ? icon(o.icon) : null, o.label)));
    list.hidden = !shown.length || document.activeElement !== inp;
  };
  const pick = (o) => { onPick(o); inp.value = ""; render(); };
  inp.addEventListener("input", () => { typed = true; render(); });
  inp.addEventListener("focus", render);
  inp.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 100));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { hi = Math.min(hi + 1, shown.length - 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { hi = Math.max(hi - 1, 0); render(); e.preventDefault(); }
    else if (e.key === "Enter" && shown[hi]) { pick(shown[hi]); e.preventDefault(); }
  });
  if (current != null) setTimeout(() => inp.focus(), 0);
  return h("div.picker", inp, list);
}

/** A dropdown in place of a select: the box shows the chosen option; a click lists every option (typing filters them),
 *  like the pickers.  options: [{key, label, icon}]; onPick(option).  `el.set(key)` changes the choice. */
export function dropdown(getOptions, current, onPick, title = null) {
  const inp = h("input.box", { title, "aria-label": title || undefined, autocomplete: "off" });
  const list = h("div.list", { hidden: true });
  let cur = current, hi = 0, shown = [], typed = false;
  const reset = () => { inp.value = getOptions().find((o) => o.key === cur)?.label ?? ""; typed = false; };
  const render = () => {
    const q = typed ? inp.value.trim().toLowerCase() : "";
    shown = getOptions().filter((o) => !q || o.label.toLowerCase().includes(q)).slice(0, 80);
    if (!typed) hi = Math.max(0, shown.findIndex((o) => o.key === cur));
    hi = Math.min(hi, Math.max(0, shown.length - 1));
    clear(list, shown.map((o, i) => h("button" + (i === hi ? ".hi" : ""), { type: "button", onmousedown: (e) => { e.preventDefault(); pick(o); } },
      o.key === cur ? icon("check") : o.icon ? icon(o.icon) : null, o.label)));
    list.hidden = !shown.length || document.activeElement !== inp;
    if (!list.hidden) list.querySelector(".hi")?.scrollIntoView({ block: "nearest" });
  };
  const pick = (o) => { cur = o.key; reset(); list.hidden = true; inp.blur(); onPick(o); };
  inp.addEventListener("input", () => { typed = true; render(); });
  inp.addEventListener("focus", () => { inp.select(); render(); });
  inp.addEventListener("click", () => { if (list.hidden) render(); });
  inp.addEventListener("blur", () => setTimeout(() => { list.hidden = true; if (document.activeElement !== inp) reset(); }, 100));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { hi = Math.min(hi + 1, shown.length - 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { hi = Math.max(hi - 1, 0); render(); e.preventDefault(); }
    else if (e.key === "Enter" && shown[hi]) { pick(shown[hi]); e.preventDefault(); }
    else if (e.key === "Escape" && !list.hidden) { list.hidden = true; reset(); e.stopPropagation(); }
  });
  reset();
  const el = h("div.picker.dropdown", inp, icon("chevron-down"), list);
  el.set = (k) => { cur = k; reset(); };
  return el;
}

export function toggle(label, ic, on, onChange, title) {
  const b = h("button.toggle", { type: "button", "aria-pressed": String(!!on), title: title && title !== label ? title : undefined, "aria-label": title || label },
    h("i.knob"), ic ? icon(ic) : null, label);
  b.onclick = () => { const v = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(v)); onChange(v); };
  return b;
}

/** Segmented control. opts: [{value, label, icon, cls, title, disabled}] */
export function seg(opts, value, onChange, cls = "", { none = false, title = null } = {}) {
  // none: nothing chosen is allowed (all white); clicking the chosen one unchooses it
  const el = h("div.seg" + (cls ? "." + cls : ""), { role: "group", title });
  const draw = (v) => clear(el, opts.map((o) => h("button" + (o.cls ? "." + o.cls : ""), {
    type: "button", "aria-pressed": String(o.value === v), title: o.title && o.title !== o.label ? o.title : undefined, "aria-label": o.title || o.label, disabled: o.disabled,
    onclick: () => { if (o.value !== v) { draw(o.value); onChange(o.value); } else if (none) { draw(null); onChange(null); } },
  }, o.icon ? icon(o.icon) : null, typeof o.label === "string" ? h("span.segt", o.label) : o.label ?? null)));
  draw(value);
  el.set = draw;
  return el;
}

export function download(blob, name) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ---------------------------------------------------------------- tooltips
// Every `title` becomes data-tip the moment it reaches the page (so the browser never shows its own tooltip, even on
// a control redrawn under a still pointer), and shows as a small ink pill above its element (below it near the top of
// the window).  Only the innermost element with a tip shows one.
const toTip = (el) => {
  const t = el.getAttribute("title");
  el.removeAttribute("title");
  if (!t) return;
  el.dataset.tip = t;
  if (!el.hasAttribute("aria-label") && !el.textContent.trim()) el.setAttribute("aria-label", t);
};
new MutationObserver((ms) => {
  for (const m of ms) {
    if (m.type === "attributes") { if (m.target.hasAttribute?.("title")) toTip(m.target); continue; }
    for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.hasAttribute("title")) toTip(n);
      n.querySelectorAll("[title]").forEach(toTip);
    }
  }
}).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["title"] });
document.querySelectorAll("[title]").forEach(toTip);

let tipEl = null, tipFor = null, tipTimer = null;
function hideTip() { clearTimeout(tipTimer); tipEl?.remove(); tipEl = null; tipFor = null; }
document.addEventListener("mouseover", (e) => {
  const el = e.target.closest?.("[data-tip]");
  if (el === tipFor) return;
  hideTip();
  if (!el || !el.dataset.tip) return;
  tipFor = el;
  tipTimer = setTimeout(() => {
    if (tipFor !== el || !el.isConnected || !el.dataset.tip) return;
    let r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;   // hidden or being redrawn: no tip in a corner
    // a wide element (a full-width row or button) gets its tip over what it shows, not over the middle of the page
    if (r.width > 160) {
      const rg = document.createRange();
      rg.selectNodeContents(el);
      const c = rg.getBoundingClientRect();
      if (c.width && c.width < r.width) r = { top: r.top, bottom: r.bottom, left: c.left, width: c.width };
    }
    const host = [...document.querySelectorAll("dialog[open]")].pop() || document.body;
    tipEl = h("div.tip", { role: "tooltip" }, el.dataset.tip);
    host.append(tipEl);
    // a tip that wraps: as wide as its longest (balanced) line, not the whole max-width
    if (tipEl.offsetHeight > 30) {
      const rg = document.createRange();
      rg.selectNodeContents(tipEl);
      const cs = getComputedStyle(tipEl);
      tipEl.style.width = `${Math.ceil(rg.getBoundingClientRect().width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) + 1}px`;
      tipEl.style.borderRadius = "14px";
    }
    const w = tipEl.offsetWidth, ht = tipEl.offsetHeight;
    const top = r.top - ht - 6 >= 4 ? r.top - ht - 6 : r.bottom + 6;
    tipEl.style.top = `${top}px`;
    tipEl.style.left = `${Math.max(4, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 4))}px`;
  }, 350);
}, true);
document.addEventListener("mouseout", (e) => { if (tipFor && !tipFor.contains(e.relatedTarget)) hideTip(); }, true);
// a redraw that takes the element away takes its tip too (it would stay where the element was)
new MutationObserver(() => { if (tipFor && !tipFor.isConnected) hideTip(); }).observe(document.documentElement, { subtree: true, childList: true });
for (const ev of ["mousedown", "scroll", "keydown"]) document.addEventListener(ev, hideTip, true);


/** Something that needs the internet, tried offline: it shakes and an "Offline" tip shows under it for a moment. */
export function refuseOffline(el) {
  if (!el?.getBoundingClientRect || !el.isConnected) return;
  shake(el);
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return;
  const host = [...document.querySelectorAll("dialog[open]")].pop() || document.body;
  const t = h("div.tip", { role: "status" }, "Offline");
  host.append(t);
  t.style.top = `${r.bottom + 6}px`;
  t.style.left = `${Math.max(4, r.left + r.width / 2 - t.offsetWidth / 2)}px`;
  setTimeout(() => t.remove(), 1600);
}
