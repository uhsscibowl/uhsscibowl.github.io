// Shell: sign-in, folder-tab navigation and the hash router.
import { api, code } from "./api.js";
import { btn, clear, fail, h, icon } from "./dom.js";

export const state = { me: null, directory: null, guard: null };

const routes = {
  packets: () => import("./packets.js").then((m) => m.packetsScreen),
  p: () => import("./editor.js").then((m) => m.editorScreen),
  search: () => import("./search.js").then((m) => m.searchScreen),
  board: () => import("./leaderboard.js").then((m) => m.leaderboardScreen),
  people: () => import("./people.js").then((m) => m.peopleScreen),
  settings: () => import("./settings.js").then((m) => m.settingsScreen),
  admin: () => import("./admin.js").then((m) => m.adminScreen),
};

const root = document.getElementById("app");

export async function directory(force) {
  if (!state.directory || force) state.directory = await api.get("/api/directory");
  return state.directory;
}

export async function refreshMe() {
  state.me = await api.get("/api/me");
  return state.me;
}

function signinScreen(err) {
  const inp = h("input.code", { maxlength: 10, autocomplete: "off", spellcheck: "false", autofocus: true, "aria-label": "Code" });
  const msg = h("div.pill.bad", { hidden: !err }, err || "");
  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      const c = inp.value.trim();
      if (c.length !== 10) { inp.classList.add("bad"); return; }
      try {
        code.set(c);
        state.me = await api.post("/api/signin", { code: c });
        route();
      } catch (e2) {
        code.clear();
        inp.classList.add("bad");
        msg.hidden = false;
        msg.textContent = e2.code === "throttled" ? "Too many" : "Code not recognized";
      }
    },
  }, h("h1", "Round", h("span", "share")), inp, msg);
  inp.addEventListener("input", () => { inp.classList.remove("bad"); msg.hidden = true; });
  clear(root, h("div.signin", form));
  setTimeout(() => inp.focus(), 0);
}

function shell(active) {
  const me = state.me;
  const tab = (key, ic, label) => h("a.tab", { href: "#/" + key, "aria-current": active === key ? "page" : null, title: label },
    icon(ic), h("span.t", label));
  const tabs = me.admin
    ? [tab("admin", "gauge-high", "Admin")]
    : [tab("packets", "layer-group", "Packets"), tab("search", "magnifying-glass", "Search"), tab("board", "trophy", "Leaderboard"),
      me.person.school_id ? tab("people", "users", "People") : null, tab("settings", "sliders", "Settings")];
  const who = me.admin ? h("span.pill", icon("user-shield"), "admin")
    : h("span.pill", me.person.role === "captain" ? icon("star") : icon("user"), me.person.username,
      me.person.school_name ? h("span.soft", "· " + me.person.school_name) : null);
  const panel = h("main.panel");
  clear(root, h("div.shell",
    me.banner ? h("div.banner", icon("hard-drive"), "Storage almost full") : null,
    h("nav.tabs", h("span.brand", "Round", h("span", "share")), tabs,
      h("div.me", Object.keys(me.flags || {}).map((k) => h("span.pill.sm.warn", { title: "Limit reached" },
        icon({ writes: "pen-to-square", reads: "magnifying-glass", compute: "file-pdf", uploads: "image" }[k] || "ban"),
        { writes: "Saving paused", reads: "Search paused", compute: "PDFs paused", uploads: "Uploads paused" }[k] || "Paused")),
      who, btn("btn icon", "right-from-bracket", null, "Sign out", () => { code.clear(); state.me = null; location.hash = ""; route(); }))),
    panel));
  return panel;
}

let leaveGuard = null;
/** A screen with unsaved work registers a function returning true if leaving is fine. */
export function setLeaveGuard(fn) { leaveGuard = fn; }
let lastHash = location.hash;

export async function route() {
  if (!code.get()) return signinScreen();
  if (!state.me) {
    try { await refreshMe(); } catch (e) { if (e.code === "bad_code") { code.clear(); return signinScreen("Code not recognized"); } return failScreen(e); }
  }
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  let key = parts[0] || (state.me.admin ? "admin" : "packets");
  if (state.me.admin) key = "admin";
  else if (key === "admin" || !routes[key]) key = "packets";
  const screen = await routes[key]();
  const panel = shell(key === "p" ? "packets" : key);
  try { await screen(panel, parts.slice(1)); } catch (e) { fail(e); }
}

function failScreen(e) {
  clear(root, h("div.signin", h("div.col", { style: { alignItems: "center" } }, h("div.pill.bad", e.code === "offline" ? "Offline" : "Server error"),
    btn("btn", "rotate", "Retry", "Retry", () => route()))));
}

window.addEventListener("hashchange", async () => {
  if (leaveGuard && !(await leaveGuard())) { history.replaceState(null, "", lastHash); return; }
  leaveGuard = null;
  lastHash = location.hash;
  route();
});
window.addEventListener("share:signedout", () => { code.clear(); state.me = null; signinScreen("Code not recognized"); });
window.addEventListener("load", route);
