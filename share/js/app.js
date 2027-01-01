// Shell: sign-in, folder-tab navigation and the hash router.
import { api, cache, code } from "./api.js";
import { btn, clear, errText, fail, h, hints, icon, lastPressed, setContact, shake, showCode, offIcon } from "./dom.js";

export const state = { me: null, directory: null, guard: null };

const routes = {
  packets: () => import("./packets.js").then((m) => m.packetsScreen),
  p: () => import("./editor.js").then((m) => m.editorScreen),
  search: () => import("./search.js").then((m) => m.searchScreen),
  board: () => import("./leaderboard.js").then((m) => m.leaderboardScreen),
  people: () => import("./people.js").then((m) => m.peopleScreen),
  settings: () => import("./settings.js").then((m) => m.settingsScreen),
  admin: () => import("./admin.js").then((m) => m.adminScreen),
  all: () => import("./admin.js").then((m) => m.allPacketsScreen),
  ai: () => import("./admin.js").then((m) => m.aiScreen),
  read: () => import("./reader.js").then((m) => m.readerScreen),
  gen: () => import("./gen.js").then((m) => m.genScreen),   // not in the tabs
  discuss: () => import("./discord.js").then((m) => m.discussScreen),   // the PDF's "(discuss on Discord)" link
};

const root = document.getElementById("app");

async function openTutorial() {
  localStorage.setItem("share.tutorialSeen", "1");
  (await import("./tutorial.js")).showTutorial(state.me);
}

export async function directory(force) {
  if (!state.directory || force) state.directory = await api.get("/api/directory");
  return state.directory;
}

// ---------------------------------------------------------------- offline mode
// Without a connection the site keeps running on the answers it kept (read-only, like while loading), offline packets
// work as usual, and it checks every 20 seconds (and when the browser says it is back online) to return to normal.
let retry = null;
// the crossed-out Wi-Fi among the header's buttons: a click checks again
const offButton = () => {
  const b = btn("btn icon offmark", null, null, "Offline", () => back(true));
  b.append(offIcon());
  return b;
};
function goOffline() {
  if (!cache.get("/api/me")) return;
  cache.offline = true; cache.stale = true;
  document.body.classList.add("stale", "offline");
  const me = document.querySelector(".tabs .me");
  if (me && !me.querySelector(".offmark")) me.prepend(offButton());
  if (retry) return;
  retry = setInterval(back, 20000);
  window.addEventListener("online", back, { once: true });
}
async function back(clicked) {
  const old = state.me;
  try { await refreshMe(); state.me = adopt(old, state.me); } catch { if (clicked === true) shake(document.querySelector(".offmark")); return; }
  clearInterval(retry); retry = null;
  cache.offline = false;
  document.body.classList.remove("offline");
  document.querySelectorAll(".offmark").forEach((m) => m.remove());
  await settle();
}
window.addEventListener("share:offline", () => { if (state.me) goOffline(); });

/** After a fresh start, keep the packets someone is likely to open (theirs first) so they can be browsed offline. */
async function prefetch() {
  if (state.me?.admin || navigator.connection?.saveData) return;
  const who = code.get();   // signing out (or in as someone else) stops it: no requests with a code that's gone
  try {
    const { packets } = await api.get("/api/packets");
    const rank = (p) => (p.own && !p.published_at ? 0 : !p.published_at ? 1 : 2);
    for (const p of [...packets].sort((a, b) => rank(a) - rank(b) || (b.updated_at || "").localeCompare(a.updated_at || "")).slice(0, 30)) {
      if (cache.stale || code.get() !== who || !state.me) return;
      try { await api.get(`/api/packets/${p.id}`); } catch (e) { if (e.status === 401) return; }
      await new Promise((r) => setTimeout(r, 400));
    }
  } catch { /* best effort */ }
}

if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

export async function refreshMe() {
  state.me = await api.get("/api/me", { fresh: true });   // always from the server, even while the cache is showing
  return state.me;
}
// a change tried while the site still shows the last visit's answers: the control shakes and says why
cache.refuse = () => shake(lastPressed?.closest ? lastPressed.closest("button, a, .toggle, label, input, select, textarea") || lastPressed : null);

function signinScreen(err) {
  document.body.classList.remove("bare");
  const cells = [...Array(10)].map((_, i) => h("input.cell", { maxlength: 1, autocomplete: "off", spellcheck: "false",
    inputmode: "text", "aria-label": `Code ${i + 1}` }));
  const msg = h("div.pill.bad", { hidden: !err }, err || "");
  const wait = h("div.pill", { hidden: true }, icon("spinner"));
  const value = () => cells.map((c) => c.value).join("");
  const bad = () => cells.forEach((c) => c.classList.add("bad"));
  const submit = async () => {
    const c = value();
    if (c.length !== 10 || !/^[A-Za-z0-9]{10}$/.test(c)) { bad(); return; }
    cells.forEach((x) => (x.disabled = true));
    wait.hidden = false; msg.hidden = true;
    // a school's join code: make your own student account, then sign in with your new code
    if (c.startsWith("JOIN")) {
      try { const { school } = await api.post("/api/join/check", { code: c }); joinForm(c, school); return; }
      catch (e2) {
        cells.forEach((x) => { x.disabled = false; x.classList.add("bad"); });
        wait.hidden = true; msg.hidden = false;
        msg.textContent = e2.code === "throttled" ? "Too many" : "Code not recognized";
        return;
      }
    }
    try {
      code.set(c);
      state.me = await api.post("/api/signin", { code: c });
      cache.put("/api/me", state.me);   // the next visit opens from it
      state.justSignedIn = true;
      route();
    } catch (e2) {
      code.clear();
      cells.forEach((x) => { x.disabled = false; x.classList.add("bad"); });
      wait.hidden = true;
      msg.hidden = false;
      msg.textContent = e2.code === "throttled" ? "Too many" : e2.code === "offline" ? "Offline" : "Code not recognized";
      cells[0].focus(); cells[0].select();
    }
  };
  const fill = (start, text) => {
    const chars = text.replace(/[^A-Za-z0-9]/g, "").split("");
    chars.slice(0, 10 - start).forEach((ch, k) => (cells[start + k].value = ch));
    const next = Math.min(start + chars.length, 9);
    cells[next].focus();
    if (value().length === 10) submit();
  };
  cells.forEach((c, i) => {
    c.addEventListener("input", () => {
      cells.forEach((x) => x.classList.remove("bad")); msg.hidden = true;
      if (c.value.length > 1) { const v = c.value; c.value = ""; fill(i, v); return; }
      if (c.value && i < 9) cells[i + 1].focus();
      if (value().length === 10) submit();
    });
    c.addEventListener("paste", (e) => { e.preventDefault(); fill(i, e.clipboardData.getData("text")); });
    c.addEventListener("keydown", (e) => {
      // typing a character replaces this cell's and moves on, like one long box split in ten
      if (e.key.length === 1 && /[A-Za-z0-9]/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        c.value = e.key;
        cells.forEach((x) => x.classList.remove("bad")); msg.hidden = true;
        if (i < 9) cells[i + 1].focus();
        if (value().length === 10) submit();
        return;
      }
      if (e.key === "Backspace" && !c.value && i > 0) { cells[i - 1].focus(); cells[i - 1].value = ""; e.preventDefault(); }
      else if (e.key === "ArrowLeft" && i > 0) cells[i - 1].focus();
      else if (e.key === "ArrowRight" && i < 9) cells[i + 1].focus();
      else if (e.key === "Enter") submit();
    });
    c.addEventListener("focus", () => c.select());
    c.addEventListener("mouseup", (e) => { e.preventDefault(); c.select(); });   // a click selects too, so typing replaces
  });
  clear(root, h("div.signin", h("form", { onsubmit: (e) => { e.preventDefault(); submit(); } },
    h("div.cells", cells), msg, wait)));
  /** Joining a school: a username and grade, then the personal code (shown once) signs you in. */
  function joinForm(join, school) {
    // what a username may be, in its tooltip; anything else never gets typed
    const user = h("input.box", { placeholder: "Username", autocomplete: "off", maxlength: 10, title: "3–10 lowercase letters",
      oninput: (e) => { const v = e.target.value.toLowerCase().replace(/[^a-z]/g, ""); if (v !== e.target.value) e.target.value = v; } });
    // initials (printed in PDFs when chosen): set once here; later only a captain changes them
    const initials = h("input.box.mono.initials.wide", { placeholder: "Initials", maxlength: 3, size: 6, title: "Your initials (no periods)",
      oninput: (e) => { const v = e.target.value.replace(/[^\p{L}]/gu, ""); if (v !== e.target.value) e.target.value = v; } });
    const grade = h("select.box", { title: "Grade" }, ["", "6", "7", "8", "9", "10", "11", "12"].map((g) => h("option", { value: g }, g || "Grade")));
    const err = h("span.pill.bad", { hidden: true });
    const go = btn("btn solid icon", "check", null, "Join", async (e) => {
      const u = user.value.trim().toLowerCase();
      if (!/^[a-z]{3,10}$/.test(u)) { shake(e.currentTarget, user); return; }
      if (!initials.value.trim()) { shake(e.currentTarget, initials); return; }   // initials are required
      try {
        const r = await api.post("/api/join", { code: join, username: u, grade: grade.value || null, initials: initials.value.trim() || null });
        const d = showCode(r.code, r.username);
        d.addEventListener("close", async () => {
          code.set(r.code);
          try { state.me = await api.post("/api/signin", { code: r.code }); cache.put("/api/me", state.me); state.justSignedIn = true; route(); } catch { signinScreen(); }
        });
      } catch (er) { err.hidden = false; err.textContent = er.code === "taken" ? "Username taken" : errText(er); shake(go, user); }
    });
    clear(root, h("div.signin", h("form.col", { style: { alignItems: "center" }, onsubmit: (e) => { e.preventDefault(); go.click(); } },
      h("span.pill", icon("school"), school), h("div.row", user, initials, grade, go), err,
      btn("btn flat sm icon", "arrow-left", null, "Back", () => signinScreen()))));
    setTimeout(() => user.focus(), 0);
  }
  setTimeout(() => cells[0].focus(), 0);
}

function shell(active) {
  const panel = h("main.panel");
  document.body.classList.remove("bare");
  clear(root, h("div.shell", nav(active), panel));
  return panel;
}

/** The top of the page: the storage banner, the tabs, and who is signed in. */
function nav(active) {
  const me = state.me;
  const tab = (key, ic, label) => h("a.tab", { href: "#/" + key, "aria-current": active === key ? "page" : null, title: label },
    icon(ic), h("span.t", label));
  const tabs = me.admin
    ? [tab("admin", "gauge-high", "Admin"), tab("all", "layer-group", "Packets"), tab("ai", "wand-magic-sparkles", "AI")]
    : [tab("packets", "layer-group", "Packets"), tab("search", "magnifying-glass", "Search"), tab("board", "trophy", "Leaderboard"),
      me.person.school_id ? (() => {
        const t = tab("people", "users", "People");
        if (me.new_year_due && active !== "people") t.classList.add("hint");   // a captain hasn't started the new school year
        return t;
      })() : null, tab("settings", "sliders", "Settings")];
  return h("div.shelltop",
    me.banner ? h("div.banner", icon("hard-drive"), "Storage almost full") : null,
    h("nav.tabs", tabs,
      h("div.me", cache.offline ? offButton() : null,
      // not on Discord yet: the server's invite
      me.admin || me.discord_linked || !me.discord_invite ? null : h("a.btn.icon", { href: me.discord_invite, target: "_blank", rel: "noopener", title: "Discord" }, icon("discord")),
      me.admin ? null : btn("btn icon", "circle-question", null, "Tutorial", () => openTutorial()), Object.keys(me.flags || {}).map((k) => h("span.pill.sm.warn", { title: "Limit reached" },
        icon({ writes: "pen-to-square", reads: "magnifying-glass", compute: "file-pdf", uploads: "image" }[k] || "ban"),
        { writes: "Saving paused", reads: "Search paused", compute: "PDFs paused", uploads: "Uploads paused" }[k] || "Paused")),
      whoPill(me), signOutBtn())));
}

const whoPill = (me) => me.admin ? h("span.pill", icon("user-shield"), "admin")
  : h("span.pill", me.person.role === "captain" ? icon("star") : icon("user"), me.person.username,
    me.person.school_name ? h("span.soft", `(${me.person.school_name})`) : null);
const signOutBtn = () => btn("btn icon", "right-from-bracket", null, "Sign out", () => { code.clear(); state.me = null; location.hash = ""; route(); });

/** Generate and the web versions: the page alone (white, full width); who is signed in and Sign out go in the screen's own
 *  top row (`panel.account`). */
function bareShell() {
  const panel = h("main.barepanel");
  document.body.classList.add("bare");
  clear(root, h("div.bare", panel));
  // the screen puts this among its own buttons (top right)
  panel.account = accountRow();
  return panel;
}
const accountRow = () => h("span.row.account", cache.offline ? offButton() : null, whoPill(state.me), signOutBtn());

// ---------------------------------------------------------------- from the kept answers to the fresh ones, without a flash
// The page opened (or went on) with the last visit's answers.  When the server answers: nothing changes if they are the
// same; else the screen is drawn again out of sight and takes the old one's place at once, scrolled as it was.
const VOLATILE = new Set(["budget", "review", "reviews_left"]);   // counters no part of the page's top shows
const meKey = (me) => JSON.stringify(me, (k, v) => (VOLATILE.has(k) ? undefined : v));
/** The new /api/me put into the object the screens already hold. */
function adopt(old, fresh) {
  if (!old) return fresh;
  old._changed = meKey({ ...old, _changed: undefined }) !== meKey(fresh);
  for (const k of Object.keys(old)) if (!(k in fresh) && k !== "_changed") delete old[k];
  return Object.assign(old, fresh);
}
let view = null;   // the screen being shown: {key, args, screen, panel, seq}
let seq = 0;
async function settle(changed = state.me._changed) {
  await view?.drawn;
  const v = view;
  delete state.me._changed;
  const given = [...cache.served];
  let same = !changed;
  const fresh = await Promise.all(given.map(async ([path, old]) => {
    try { const x = await api.get(path, { fresh: true }); if (JSON.stringify(x) !== old) same = false; return [path, x]; } catch { same = false; return null; }
  }));
  if (v !== view) return settle(changed);   // went to another screen meanwhile
  cache.stale = false;
  document.body.classList.remove("stale");
  cache.served.clear();
  if (!v?.panel?.isConnected) return;
  if (changed) document.querySelector(".shelltop")?.replaceWith(nav(v.tab));
  cache.ready = new Map(fresh.filter(Boolean));
  try {
    if (v.key === "p" && String(v.args[0]).startsWith("off-")) return;   // an offline packet is never stale
    if (v.panel.refresh) { await v.panel.refresh(); return; }            // the editor redraws in place
    if (same) return;
    const old = v.panel, now = old.cloneNode(false), r = old.getBoundingClientRect();
    if (old.account) now.account = accountRow();
    Object.assign(now.style, { position: "absolute", visibility: "hidden", width: `${r.width}px`, left: 0, top: 0, pointerEvents: "none" });
    old.after(now);
    try { await v.screen(now, v.args); } catch (e) { now.remove(); throw e; }
    if (v !== view) { now.remove(); return; }
    const y = window.scrollY;
    now.removeAttribute("style");
    v.panel = now;
    old.remove();
    window.scrollTo(0, y);
  } catch (e) { fail(e); } finally { cache.ready.clear(); }
}

let leaveGuard = null;
/** A screen with unsaved work registers a function returning true if leaving is fine. */
export function setLeaveGuard(fn) { leaveGuard = fn; }
let lastHash = location.hash;

export async function route() {
  if (!code.get()) return signinScreen();
  if (!state.me) {
    // the last visit's answers open the site at once, read-only, while the fresh ones load; then it redraws
    const kept = cache.get("/api/me");
    if (kept && !cache.stale) {
      state.me = structuredClone(kept);
      cache.stale = true;
      document.body.classList.add("stale");
      const old = state.me;
      refreshMe().then(async () => { state.me = adopt(old, state.me); await settle(); prefetch(); },
        (e) => {
          if (e.code === "offline") { goOffline(); return; }   // no internet: stay on the kept answers
          cache.stale = false; document.body.classList.remove("stale");
          if (e.code === "bad_code") { code.clear(); state.me = null; signinScreen("Code not recognized"); }
          else { state.me = null; failScreen(e); }
        });
    } else {
      clear(root, h("div.signin", h("div.pill", icon("spinner"))));
      try { await refreshMe(); setTimeout(prefetch, 3000); }
      catch (e) { if (e.code === "bad_code") { code.clear(); return signinScreen("Code not recognized"); } return failScreen(e); }
    }
  }
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  let key = parts[0] || (state.me.admin ? "admin" : "packets");
  if (state.me.admin) { if (!["admin", "all", "ai", "p", "read"].includes(key)) key = "admin"; }
  else if (key === "admin" || key === "all" || key === "ai" || !routes[key]) key = "packets";
  hints.off = !!state.me.admin;
  setContact(state.me.admin_discord);
  const mine = ++seq;
  const screen = await routes[key]();
  if (mine !== seq) return;   // a newer one started meanwhile
  cache.served.clear(); cache.ready.clear();
  const tab = key === "p" ? (state.me.admin ? "all" : "packets") : key;
  const panel = key === "read" || key === "gen" || key === "discuss" ? bareShell() : shell(tab);
  const v = view = { key, tab, screen, panel, args: parts.slice(1) };
  if (!state.me.admin && (state.justSignedIn || !localStorage.getItem("share.tutorialSeen"))) {
    state.justSignedIn = false;
    if (!localStorage.getItem("share.tutorialSeen")) openTutorial();
  }
  v.drawn = screen(panel, v.args).catch((e) => fail(e));
  await v.drawn;
}

function failScreen(e) {
  clear(root, h("div.signin", h("div.col", { style: { alignItems: "center" } }, h("div.pill.bad", e.code === "offline" ? "Offline" : "Server error"),
    btn("btn", "rotate", "Retry", "Retry", () => route()))));
}

// Shift-click on a link (a tab, a card, the web version…): a new tab, where browsers would open a new window.  Opened a moment
// later, or the browser still sees Shift and makes a window.
const linkAt = (e) => { const a = e.target.closest?.("a[href], button, input, select, label"); return a?.matches("a[href]:not([download])") && !a.closest(".demo") ? a : null; };
addEventListener("mousedown", (e) => { if (e.shiftKey && linkAt(e)) e.preventDefault(); }, true);   // no text selection
addEventListener("click", (e) => {
  const a = e.button === 0 && e.shiftKey && !e.ctrlKey && !e.metaKey && linkAt(e);
  if (!a) return;
  e.preventDefault(); e.stopPropagation();
  setTimeout(() => window.open(a.href, "_blank", "noopener"), 0);
}, true);

window.addEventListener("hashchange", async () => {
  if (leaveGuard && !(await leaveGuard())) { history.replaceState(null, "", lastHash); return; }
  leaveGuard = null;
  lastHash = location.hash;
  routing = route();
});

/** Go to a screen and resolve once it has loaded (a dialog can stay open, busy, until then). */
let routing = Promise.resolve();
export async function go(hash) {
  if (location.hash === hash) return route();
  location.hash = hash;
  await new Promise((r) => setTimeout(r, 0));
  await routing;
}
// a 401: the code stopped working (or a request still running after signing out, when there's no code: no message then)
window.addEventListener("share:signedout", () => { const had = !!code.get(); code.clear(); state.me = null; signinScreen(had ? "Code not recognized" : undefined); });
window.addEventListener("load", route);
