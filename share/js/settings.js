// Settings (spec §10.4): export defaults and the Lint toggle; captains also set their Discord name.
import { api, code, imageURL } from "./api.js";
import { state } from "./app.js";
import { btn, clear, confirm, dropdown, fail, showCode, h, icon, savedLater, seg, shake, toast, toggle } from "./dom.js";
import { uploadImage } from "./images.js";

export const FONTS = [
  ["serif1", "Inria Serif"], ["serif2", "Libertine"], ["serif3", "Palatino"], ["serif4", "Times"], ["serif5", "Charter"],
  ["sans1", "Fira Sans"], ["sans2", "Source Sans"], ["sans3", "Lato"], ["sans4", "CM Bright"], ["sans5", "Iwona"],
];

/** The export controls, used by Settings (defaults) and by the export dialog (one-off overrides). */
export function settingsControls(s, onChange) {
  const set = (k, v) => { s[k] = v; onChange(k, v); };
  const logo = h("div.drop.logo-drop", { title: "Logo" });
  const drawLogo = async () => {
    if (s.logo) {
      try { clear(logo, h("img", { src: await imageURL(s.logo), alt: "" }), btn("btn sm icon", "xmark", null, "Remove", (e) => { e.stopPropagation(); set("logo", null); drawLogo(); })); }
      catch { clear(logo, icon("image")); }
    } else clear(logo, icon("image"), icon("upload"));
  };
  const take = async (f) => { try { const r = await uploadImage(f, 600); set("logo", r.id); drawLogo(); } catch (e) { fail(e); } };
  logo.addEventListener("click", (e) => { if (e.target.closest("button")) return; const f = h("input", { type: "file", accept: "image/*" }); f.onchange = () => f.files[0] && take(f.files[0]); f.click(); });
  logo.addEventListener("dragover", (e) => { e.preventDefault(); logo.classList.add("over"); });
  logo.addEventListener("dragleave", () => logo.classList.remove("over"));
  logo.addEventListener("drop", (e) => { e.preventDefault(); logo.classList.remove("over"); if (e.dataTransfer.files[0]) take(e.dataTransfer.files[0]); });
  drawLogo();

  const fonts = h("div.fontpills");
  const drawFonts = () => clear(fonts, FONTS.map(([k, name]) => h("button", { type: "button", title: name, "aria-pressed": String((s.font || "serif1") === k),
    onclick: () => { set("font", k); drawFonts(); } }, h("img", { src: `img/fonts/${k}.svg`, alt: name }))));
  drawFonts();

  const paper = h("div.row");
  const drawPaper = () => clear(paper, [["white", "#ffffff", "White"], ["cream", "#f7f3ea", "Cream"]].map(([k, c, t]) =>
    h("button.swatch", { type: "button", title: t, style: { background: c }, "aria-pressed": String((s.paper || "white") === k), onclick: () => { set("paper", k); drawPaper(); } })));
  drawPaper();

  // the two color pills do nothing in black and white
  const colors = h("div.row.colors" + (s.greyscale ? ".off" : ""), colorPill("TU", "Toss-up color", "color1"), colorPill("B", "Bonus color", "color2"));
  return h("div.col",
    // on a phone the logo gets a line of its own
    h("div.pdfset", logo,
      h("div.col", { style: { minWidth: "0" } },
        h("label.col", { style: { gap: ".2rem" } }, h("span.soft", "Info text"),
          h("input.box", { value: s.toptext || "", maxlength: 200, style: { width: "100%" }, onchange: (e) => set("toptext", e.target.value) })),
        fonts,
        h("div.row",
          seg([{ value: 11, label: "11", title: "11 pt" }, { value: 12, label: "12", title: "12 pt" }], Number(s.size || 11), (v) => set("size", v), "sm"),
          paper,
          toggle("Discord", "discord", s.discord !== false, (v) => set("discord", v), "Show Discord usernames of captains"),
          toggle("Color", "palette", !s.greyscale, (v) => { set("greyscale", !v); colors.classList.toggle("off", !v); }, "Show in color"),
          toggle("IDs", "hashtag", !!s.ids, (v) => set("ids", v), "Show question IDs"),
          toggle("Date", "calendar", !!s.date, (v) => set("date", v), "Show date published"),
          toggle("Difficulty", "gauge", !!s.difficulty, (v) => set("difficulty", v), "Show packet difficulty"),
          toggle("Tags", "tags", !!s.tags, (v) => set("tags", v), "Show packet tags"),
          toggle("Subcategories", "tag", s.subcategories !== false, (v) => set("subcategories", v), "Show subcategories"),
          h("span.row.authorseg", { title: "Authors" }, seg([{ value: "none", icon: "user-slash", title: "Hide authors" },
            { value: "usernames", icon: "user", title: "Author usernames" }, { value: "initials", icon: "signature", title: "Author initials" }],
          s.authors || "none", (v) => set("authors", v), "sm")),
          // answers under each question, as a key at the end of the packet, or not at all
          h("span.row.authorseg", { title: "Answers" }, seg([{ value: true, icon: "key", title: "Show answers" },
            { value: "end", icon: "list-ol", title: "Answer key" }, { value: false, icon: "eye-slash", title: "Hide answers" }],
          s.answers === "end" ? "end" : s.answers !== false, (v) => set("answers", v), "sm"))),
        colors)));

  /** A TU or B pill in the chosen color; clicking it opens the color picker. */
  function colorPill(text, title, key) {
    const cur = () => "#" + (s[key] || DEFAULTS[key]);
    const pill = h("span.pill.colorpill", { style: { background: cur(), borderColor: cur() } }, text, " ", icon("palette"));
    const inp = h("input", { type: "color", value: cur(), oninput: (e) => { pill.style.background = pill.style.borderColor = e.target.value; },
      onchange: (e) => set(key, e.target.value.slice(1).toUpperCase()) });
    return h("label.colorpick", { title }, pill, inp);
  }
}

/** The factory settings (what "Reset to default" restores). */
export const DEFAULTS = { logo: null, discord: true, toptext: "", font: "serif1", size: 11, paper: "white", greyscale: false, ids: false, date: false, difficulty: false,
  tags: false, answers: true, authors: "initials", subcategories: false,
  color1: "674EA7", color2: "0B5394" };

export const GRADES = ["", "6", "7", "8", "9", "10", "11", "12", "unc"];

// ---------------------------------------------------------------- PDF presets
// Besides your own defaults ("Mine"), a school has a preset of its own and one per tag (captains set them); "Site" is
// the site's own settings.  The presets come from /api/presets (kept for the page's life).
let presetCache = null;
export async function presets(force = false) {
  if (!presetCache || force) {
    try { presetCache = await api.get("/api/presets"); } catch { presetCache = { presets: {}, can_edit: false }; }
  }
  return presetCache;
}
/** The settings a preset holds: "site", "mine", "school" or "#tag" (a tag without its own falls back to the school's). */
export function presetSettings(key, P) {
  if (key === "site") return { ...DEFAULTS };
  if (key === "mine") return { ...DEFAULTS, ...state.me.prefs };
  const p = P.presets || {};
  if (key === "school") return { ...DEFAULTS, ...(p[""] || state.me.prefs) };
  return { ...DEFAULTS, ...(p[key.slice(1).toLowerCase()] || p[""] || state.me.prefs) };
}
/** Which preset a packet starts from: the first of its tags with a preset, else the school's (else your own). */
export function packetPreset(tags, P) {
  const t = (tags || []).find((x) => (P.presets || {})[x.toLowerCase()]);
  return t ? "#" + t : (P.presets || {})[""] ? "school" : "mine";
}
/** A preset dropdown with Reset to default (puts that preset's settings in) and Set as default (keeps the current ones as
 *  that preset: yours, or for captains the school's or a tag's).  `get()` gives the current settings, `put(s)` shows them. */
export function presetRow(P, { tags = [], start = "mine", get, put, onKey = null }) {
  const me = state.me;
  const keys = [["site", "Site"], ["mine", "Mine"], ...(me.person?.school_id ? [["school", me.person.school_name || "School"]] : []),
    ...tags.map((t) => ["#" + t, "#" + t])];
  let key = keys.some(([k]) => k === start) ? start : "mine";
  const sel = dropdown(() => keys.map(([k, l]) => ({ key: k, label: l })), key, (o) => { key = o.key; onKey?.(key); }, "Preset");
  sel.classList.add("presetsel");
  const canSet = () => key === "mine" || ((key === "school" || key.startsWith("#")) && P.can_edit);
  return h("div.row.presetrow", sel,
    btn("btn sm", "arrow-rotate-left", "Reset to default", "Reset to default", () => put(presetSettings(key, P))),
    me.admin ? null : btn("btn sm", "thumbtack", "Set as default", "Set as default", async (e) => {
      if (!canSet()) { shake(e.currentTarget); return; }
      try {
        if (key === "mine") { const r = await api.put("/api/me/prefs", { prefs: { ...me.prefs, ...get() } }); me.prefs = r.prefs; }
        else { const r = await api.put("/api/presets", { tag: key === "school" ? "" : key.slice(1), settings: get() }); P.presets[key === "school" ? "" : key.slice(1).toLowerCase()] = r.settings; }
        toast("Saved", "ok", 1200);
      } catch (er) { fail(er); }
    }));
}

/** Your own grade (anyone can set it). */
export function myGrade(me, onSaved) {
  return h("select.box", { title: "Grade", onchange: async (e) => {
    try { const r = await api.put("/api/me/grade", { grade: e.target.value || null }); me.person.grade = r.grade; savedLater(); onSaved?.(r.grade); }
    catch (er) { fail(er); e.target.value = me.person.grade || ""; }
  } }, GRADES.map((g) => h("option", { value: g, selected: (me.person.grade || "") === g }, g || "–")));
}

export async function settingsScreen(panel) {
  const me = state.me;
  const prefs = { discord: true, size: 11, font: "serif1", paper: "white", lint: true, ...me.prefs };
  const save = async () => {
    try { const r = await api.put("/api/me/prefs", { prefs }); me.prefs = r.prefs; savedLater(); } catch (e) { fail(e); }
  };
  const cap = me.person.role === "captain" && me.person.school_id;
  const reset = btn("btn icon flat", "arrow-rotate-left", null, "Reset to default", async () => {
    Object.assign(prefs, DEFAULTS);
    await save();
    return settingsScreen(panel);
  });
  // captains choose which preset they edit: their own, the school's, or a tag's
  const P = cap ? await presets(true) : null;
  let which = "mine";
  const body = h("div");
  const drawBody = () => {
    if (which === "mine") { clear(body, settingsControls(prefs, () => save())); return; }
    const tag = which === "school" ? "" : which.slice(1);
    const st = presetSettings(which, P);
    const keep = async () => {
      try { const r = await api.put("/api/presets", { tag, settings: st }); P.presets[tag.toLowerCase()] = r.settings; savedLater(); } catch (e) { fail(e); }
    };
    clear(body, settingsControls(st, () => keep()));
  };
  let allTags = [];
  if (cap) { try { allTags = (await api.get("/api/tags")).tags; } catch { /* none */ } }
  const pick = cap ? dropdown(() => [["mine", "Mine"], ["school", me.person.school_name || "School"], ...allTags.map((t) => ["#" + t, "#" + t])].map(([k, l]) => ({ key: k, label: l })),
    which, (o) => { which = o.key; drawBody(); }, "Preset") : null;
  pick?.classList.add("presetsel");
  drawBody();
  const split = toggle("Split up", "shuffle", prefs.move_split !== false, (v) => { prefs.move_split = v; save(); }, "Split up question pairs if needed when importing/moving questions");
  split.hidden = prefs.move_blanks === false;
  clear(panel, h("div.sections",
    h("section.section.wide", h("h3", icon("file-pdf"), "Customizations", h("span.row.grow", pick, h("span.grow"), reset)), body),
    h("section.section", h("h3", icon("pen"), "Editor"), h("div.row", toggle("Lint", "spell-check", prefs.lint !== false, (v) => { prefs.lint = v; save(); }, "Detect style/formatting errors"),
      toggle("Replace blanks", "arrow-right-to-bracket", prefs.move_blanks !== false, (v) => { prefs.move_blanks = v; save(); split.hidden = !v; }, "Replace blanks when importing/moving questions"),
      split, toggle("Ctrl+F", "filter", prefs.find !== "browser", (v) => { prefs.find = v ? "filter" : "browser"; save(); }, "Ctrl+F opens filter menu"))),
    h("section.section", h("h3", icon("graduation-cap"), "Grade"), h("div.row", myGrade(me))),
    // Discord: your name there once you've verified in the server (not typed here); else the invite
    h("section.section", h("h3", icon("discord"), "Discord"),
      me.discord_linked && me.person.discord ? h("span.row", h("span.pill.mono", icon("discord"), " ", me.person.discord), h("span.okmark", { title: "Verified" }, icon("circle-check")))
        : h("a.btn", { href: me.discord_invite, target: "_blank", rel: "noopener" }, icon("discord"), " Join")),
    // a new login token (the old one stops working); this browser keeps you signed in with the new one
    h("section.section", h("h3", icon("key"), "Login token"), btn("btn", "arrows-rotate", "Reset", null, async () => {
      if (!(await confirm("The old code stops working"))) return;
      try { const r = await api.post("/api/me/code"); code.set(r.code); showCode(r.code, me.person.username); } catch (e) { fail(e); }
    }))));
}
