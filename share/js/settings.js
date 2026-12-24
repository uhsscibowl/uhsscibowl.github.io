// Settings (spec §10.4): export defaults and the Lint toggle; captains also set their Discord name.
import { api, imageURL } from "./api.js";
import { state } from "./app.js";
import { btn, clear, fail, h, icon, savedLater, seg, toast, toggle } from "./dom.js";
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
    h("div.row", { style: { alignItems: "flex-start", gap: "1rem" } }, logo,
      h("div.col", { style: { flex: "1", minWidth: "0" } },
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
  clear(panel, h("div.sections",
    h("section.section.wide", h("h3", icon("file-pdf"), "Customizations", h("span.grow"), reset), settingsControls(prefs, () => save())),
    h("section.section", h("h3", icon("pen"), "Editor"), h("div.row", toggle("Lint", "spell-check", prefs.lint !== false, (v) => { prefs.lint = v; save(); }))),
    h("section.section", h("h3", icon("graduation-cap"), "Grade"), h("div.row", myGrade(me))),
    cap ? h("section.section", h("h3", icon("discord"), "Discord"),
      h("input.box.mono", { value: me.person.discord || "", placeholder: "Discord", onchange: async (e) => {
        try { const r = await api.put("/api/me/discord", { discord: e.target.value }); me.person.discord = r.discord; savedLater(); } catch (er) { fail(er); }
      } })) : null));
}
