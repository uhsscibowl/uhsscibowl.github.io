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
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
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
let busyCount = 0;
const busyEls = new Set();
const blocker = () => document.getElementById("blocker") || document.body.appendChild(Object.assign(document.createElement("div"), { id: "blocker" }));
export async function busy(el, promise) {
  busyCount++;
  if (el) { busyEls.add(el); el.disabled = true; el.classList.add("busy"); }
  document.body.classList.add("busy-all");
  blocker();
  try { return await promise; } finally {
    if (el) { busyEls.delete(el); el.classList.remove("busy"); el.disabled = false; }
    if (--busyCount === 0) document.body.classList.remove("busy-all");
  }
}
/** A dialog opened by a busy handler (e.g. a confirmation) must stay usable: pause the busy state. */
function pause() {
  if (!busyCount) return () => {};
  const held = [...busyEls];
  held.forEach((b) => b.classList.remove("busy"));
  document.body.classList.remove("busy-all");
  return () => {
    held.filter((b) => busyEls.has(b)).forEach((b) => b.classList.add("busy"));
    if (busyCount) document.body.classList.add("busy-all");
  };
}
function busyWrap(el, fn) {
  return (e) => {
    if (document.body.classList.contains("busy-all")) { e.preventDefault(); return; }
    const r = fn(e);
    if (r && typeof r.then === "function") busy(el, r);
  };
}
/** Input that JS refused: the button turns red and shakes. */
export function shake(el) {
  el.classList.remove("shake");
  void el.offsetWidth;
  el.classList.add("shake");
  setTimeout(() => el.classList.remove("shake"), 700);
}

export const icon = (name, style = "solid") => h(`i.fa-${style}.fa-${name}`, { "aria-hidden": "true" });

/** A button: icon (optional), label (optional), tooltip title. */
export function btn(cls, ic, label, title, onClick, extra = {}) {
  return h("button" + (cls ? "." + cls.split(" ").join(".") : ""), { type: "button", title, "aria-label": title || label, onclick: onClick, ...extra },
    ic ? icon(ic) : null, label ?? null);
}

export function clear(el, ...kids) { el.replaceChildren(); add(el, kids); return el; }

// ---------------------------------------------------------------- toasts
export function toast(text, kind = "", ms = 2600) {
  const t = h("div.pill." + (kind || "tint"), text);
  document.getElementById("toasts").append(t);
  setTimeout(() => t.remove(), ms);
}

// Every refused or failed operation says what did not happen (spec §5.6).  Two words at most.
const MESSAGES = {
  bad_code: "Code not recognized", throttled: "Too many", no_access: "No access", no_packet: "Not found",
  captains_only: "Captains only", admin_only: "Admin only", name_taken: "Name taken", bad_name: "Name needed",
  published: "Published", need_captain: "Captain needed", taken: "Username taken", bad_username: "Invalid username",
  bad_discord: "Invalid Discord", bad_grade: "Invalid grade", usernames: "Check usernames", limit: "Limit reached",
  too_large: "Too large", bad_image: "Invalid image", bad_zip: "Invalid ZIP", latex_failed: "Compile failed",
  budget: "AI budget resets at midnight", minute: "One check per minute", visual: "Not available for visual bonuses",
  exhausted: "AI unavailable", review_mine: "One review per day", review_site: "Reviews resume at midnight",
  running: "Already running", gone: "Question gone", self: "Not yourself", not_empty: "Not empty",
  has_people: "Has members", no_school: "No school", conflict: "Already exists", offline: "Offline", empty: "Empty question",
  community: "Community packet", demo: "", bad_question: "Invalid question", db_error: "Server error", nothing: "Nothing selected",
};
export function errText(e) { return MESSAGES[e?.code] || (e?.status >= 500 ? "Server error" : "Failed"); }
export function fail(e) { if (e?.code === "demo") return; console.warn(e); toast(errText(e), "bad", 4000); }

// The control last pressed, so a refused action (e.g. in the tutorial) can shake it.
export let lastPressed = null;
document.addEventListener("pointerdown", (e) => { lastPressed = e.target.closest("button, a, .toggle, input, select, label") || e.target; }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Enter") lastPressed = document.activeElement; }, true);

// ---------------------------------------------------------------- dialogs
export function dialog(...kids) {
  const d = h("dialog", ...kids);
  document.body.append(d);
  const resume = pause();
  d.addEventListener("close", () => { d.remove(); resume(); });
  d.showModal();
  return d;
}

/** Confirm with ✓ / ✕.  `extra` nodes go above the buttons (e.g. "Export first?" buttons). */
export function confirm(text, extra = null, okClass = "solid") {
  return new Promise((res) => {
    let ok = false;
    const d = dialog(text ? h("h2", text) : null, extra,
      h("div.actions",
        btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn icon " + okClass, "check", null, "Confirm", () => { ok = true; d.close(); })));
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
let openPop = null;
export function popover(anchor, content) {
  closePop();
  const r = anchor.getBoundingClientRect();
  const p = h("div.pop", content);
  // fixed to the viewport, inside the topmost open dialog if there is one (dialogs sit above the page)
  p.style.position = "fixed";
  p.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 60)}px`;
  p.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 380))}px`;
  const dialogs = [...document.querySelectorAll("dialog[open]")];
  (dialogs[dialogs.length - 1] || document.body).append(p);
  openPop = p;
  setTimeout(() => document.addEventListener("click", outside, true), 0);
  return p;
}
function outside(e) { if (openPop && !openPop.contains(e.target)) closePop(); }
// Escape closes an open popover only, not the dialog underneath it
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && openPop) { e.preventDefault(); e.stopPropagation(); closePop(); } }, true);
export function closePop() {
  if (openPop) openPop.remove();
  openPop = null;
  document.removeEventListener("click", outside, true);
}

/** Type-to-search picker.  options: [{key, label, icon}] ; onPick(option). */
export function picker(placeholder, getOptions, onPick) {
  const inp = h("input.box", { placeholder, style: { width: "100%" } });
  const list = h("div.list", { hidden: true });
  let hi = 0, shown = [];
  const render = () => {
    const q = inp.value.trim().toLowerCase();
    shown = getOptions().filter((o) => !q || o.label.toLowerCase().includes(q)).slice(0, 40);
    hi = Math.min(hi, Math.max(0, shown.length - 1));
    clear(list, shown.map((o, i) => h("button" + (i === hi ? ".hi" : ""), { type: "button", onmousedown: (e) => { e.preventDefault(); pick(o); } },
      o.icon ? icon(o.icon) : null, o.label)));
    list.hidden = !shown.length || document.activeElement !== inp;
  };
  const pick = (o) => { onPick(o); inp.value = ""; render(); };
  inp.addEventListener("input", render);
  inp.addEventListener("focus", render);
  inp.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 100));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { hi = Math.min(hi + 1, shown.length - 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { hi = Math.max(hi - 1, 0); render(); e.preventDefault(); }
    else if (e.key === "Enter" && shown[hi]) { pick(shown[hi]); e.preventDefault(); }
  });
  return h("div.picker", inp, list);
}

export function toggle(label, ic, on, onChange, title) {
  const b = h("button.toggle", { type: "button", "aria-pressed": String(!!on), title: title || label },
    h("i.knob"), ic ? icon(ic) : null, label);
  b.onclick = () => { const v = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(v)); onChange(v); };
  return b;
}

/** Segmented control. opts: [{value, label, icon, cls, title, disabled}] */
export function seg(opts, value, onChange, cls = "") {
  const el = h("div.seg" + (cls ? "." + cls : ""), { role: "group" });
  const draw = (v) => clear(el, opts.map((o) => h("button" + (o.cls ? "." + o.cls : ""), {
    type: "button", "aria-pressed": String(o.value === v), title: o.title || o.label, disabled: o.disabled,
    onclick: () => { if (o.value !== v) { draw(o.value); onChange(o.value); } },
  }, o.icon ? icon(o.icon) : null, o.label ?? null)));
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
