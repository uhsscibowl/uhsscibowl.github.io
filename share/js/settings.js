// Settings (spec §10.4): export defaults and the Lint toggle; captains also set their Discord name.
import { api, imageURL } from "./api.js";
import { state } from "./app.js";
import { btn, clear, fail, h, icon, seg, toast, toggle } from "./dom.js";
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

  return h("div.col",
    h("div.row", { style: { alignItems: "flex-start", gap: "1rem" } }, logo,
      h("div.col", { style: { flex: "1", minWidth: "0" } },
        h("label.col", { style: { gap: ".2rem" } }, h("span.soft", "Top text (on PDF):"),
          h("input.box", { value: s.toptext || "", maxlength: 200, style: { width: "100%" }, onchange: (e) => set("toptext", e.target.value) })),
        fonts,
        h("div.row",
          seg([{ value: 11, label: "11", title: "11 pt" }, { value: 12, label: "12", title: "12 pt" }], Number(s.size || 11), (v) => set("size", v), "sm"),
          paper,
          toggle("Show Discord", "comment", s.discord !== false, (v) => set("discord", v)),
          toggle("Show color", "palette", !s.greyscale, (v) => set("greyscale", !v)),
          toggle("Show IDs", "hashtag", !!s.ids, (v) => set("ids", v)),
          toggle("Show date", "calendar", !!s.date, (v) => set("date", v))),
        h("div.row",
          h("label.row.colorpick", { title: "Toss-up color" }, h("input", { type: "color", value: "#" + (s.color1 || DEFAULTS.color1), onchange: (e) => set("color1", e.target.value.slice(1).toUpperCase()) }), h("span.pill.sm.tu", "TU")),
          h("label.row.colorpick", { title: "Bonus color" }, h("input", { type: "color", value: "#" + (s.color2 || DEFAULTS.color2), onchange: (e) => set("color2", e.target.value.slice(1).toUpperCase()) }), h("span.pill.sm.b", "B"))))));
}

/** The factory settings (what "Reset to default" restores). */
export const DEFAULTS = { logo: null, discord: true, toptext: "", font: "serif1", size: 11, paper: "white", greyscale: false, ids: false, date: false,
  color1: "674EA7", color2: "0B5394" };

export async function settingsScreen(panel) {
  const me = state.me;
  const prefs = { discord: true, size: 11, font: "serif1", paper: "white", lint: true, ...me.prefs };
  const save = async () => {
    try { const r = await api.put("/api/me/prefs", { prefs }); me.prefs = r.prefs; toast("Saved", "ok", 1200); } catch (e) { fail(e); }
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
    cap ? h("section.section", h("h3", icon("comment"), "Discord"),
      h("input.box.mono", { value: me.person.discord || "", placeholder: "Discord", onchange: async (e) => {
        try { const r = await api.put("/api/me/discord", { discord: e.target.value }); me.person.discord = r.discord; toast("Saved", "ok", 1200); } catch (er) { fail(er); }
      } })) : null));
}
