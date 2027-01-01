// Export dialog (spec §10): CSV / TeX / PDF, pairing warnings, one-off overrides of the export defaults.
import { api, fetchFile } from "./api.js";
import { state } from "./app.js";
import { btn, clear, copyText, dialog, download, fail, h, hint, icon, seg, toast } from "./dom.js";
import { DEFAULTS, packetPreset, presetRow, presetSettings, presets, settingsControls } from "./settings.js";

// Pairing problems are listed under "Invalid packet order"; counts (unchecked, major issues, empty,
// long lists) are separate pills with tooltips.
const ORDER = new Set(["tu_tu", "b_b", "subject"]);
const COUNTS = {
  unchecked: { body: (w) => [h("span.badge"), ` ${w.count} unchecked`] },
  major: { body: (w) => [h("span.badge.major", "!!"), ` ${w.count} Major Issues`] },
  empty: { body: (w) => [icon("file"), ` ${w.count} empty ${w.count === 1 ? "question" : "questions"}`] },
  many_items: { body: (w) => [icon("list-ol"), ` ${w.count} long ${w.count === 1 ? "list" : "lists"}`] },
};
// what each packet-order pill means (its tooltip)
const ORDER_TIP = { tu_tu: "No bonus", b_b: "No toss-up", subject: "Categories differ" };

export async function exportDialog(packets, unsaved = false, opts = {}) {
  let format = opts.format || localStorage.getItem("share.exportFormat") || "pdf";
  if (format === "tex") format = "zip";
  let csvMode = "combined";
  const overrides = {};
  let touched = false;   // a published packet downloads its snapshot unless a setting is changed here
  const warnBox = h("div.col");
  const settingsBox = h("div", { hidden: true });
  const go = btn("btn solid", "download", null, "Download", async () => {
    try {
      if (format === "md") {   // Markdown is made here, from the same converter as Copy Markdown
        const { questionMarkdown } = await import("./markdown.js");
        const { numbers } = await import("./text.js");
        const parts = [];
        if (opts.questions) parts.push("# Search results\n\n" + opts.questions.map((q, i) => questionMarkdown(q, i + 1)).join("\n---\n\n"));
        for (const p of opts.questions ? [] : packets) {
          const full = await api.get(`/api/packets/${p.id}`);
          const qs = full.questions.filter((q) => q.stem.trim());
          const nums = numbers(qs);
          parts.push(`# ${full.name}\n\n` + qs.map((q, i) => questionMarkdown(q, nums[i])).join("\n---\n\n"));
        }
        const name = (packets.length === 1 ? packets[0].name : "packets").replace(/[^\w .-]+/g, "_") + ".md";
        download(new Blob([parts.join("\n\n")], { type: "text/markdown" }), name);
      } else {
        const { blob, name } = await fetchFile("/api/export", { ...(opts.questions ? { question_ids: opts.questions.map((q) => q.id) } : { packet_ids: packets.map((p) => p.id) }), format, csv_mode: csvMode,
          settings: packets.every((p) => p.published_at) && !touched ? undefined : overrides });
        download(blob, name);
      }
      d.close();
    } catch (e) { fail(e); }
  });
  const csvSeg = seg([{ value: "combined", icon: "file-csv", title: "One file" }, { value: "separate", icon: "copy", title: "Per packet" }], csvMode, (v) => (csvMode = v), "sm");
  csvSeg.hidden = format !== "csv" || packets.length < 2;
  const d = dialog(
    h("h2", icon(opts.published ? "bullhorn" : "download"), " ", packets.length === 1 ? packets[0].name : `${packets.length}`),
    unsaved ? h("div.pill.warn", "Unsaved changes") : null,
    h("div.row",
      seg([{ value: "pdf", icon: "file-pdf", label: "PDF" }, { value: "zip", icon: "file-zipper", label: "ZIP", title: "ZIP (Overleaf)" }, { value: "csv", icon: "file-csv", label: "CSV" },
        { value: "plaintex", icon: "file-lines", label: "TeX", title: "Plain TeX" }, { value: "md", icon: "paragraph", label: "MD", title: "Markdown" },
        { value: "json", icon: "code", label: "JSON", title: "JSON" }],
        format, (v) => { format = v; localStorage.setItem("share.exportFormat", v); csvSeg.hidden = v !== "csv" || packets.length < 2; gear.hidden = v !== "pdf" && v !== "zip"; if (gear.hidden) settingsBox.hidden = true; }, "wraps"),
      csvSeg, h("span.grow")),
    warnBox,
    settingsBox,
    h("div.actions", h("span.grow"), btn("btn icon", "xmark", null, "Cancel", () => d.close()), go));
  const gear = hint(btn("btn icon", "gear", null, "Settings", () => { settingsBox.hidden = !settingsBox.hidden; }), "export-settings");
  gear.hidden = format !== "pdf" && format !== "zip";
  d.querySelector(".row").append(gear);
  // the settings for this download, from a preset (the packet's tag's or school's, else your own); the row below changes
  // which preset, puts one in, or keeps these as one
  const P = state.me.admin ? { presets: {}, can_edit: false } : await presets();
  const tags = [...new Set(packets.flatMap((p) => p.tags || []))];
  const startKey = packets.length === 1 && packets[0].pdf_settings ? "mine" : packetPreset(tags, P);
  const drawSettings = (base) => {
    for (const k of Object.keys(overrides)) delete overrides[k];
    Object.assign(overrides, base);
    clear(settingsBox, settingsControls({ ...base }, (k, v) => { overrides[k] = v; touched = true; }),
      state.me.admin ? null : presetRow(P, { tags, start: startKey, get: () => ({ ...overrides }), put: (st) => { drawSettings(st); touched = true; } }));
  };
  drawSettings(packets.length === 1 && packets[0].pdf_settings ? { ...DEFAULTS, ...packets[0].pdf_settings } : presetSettings(startKey, P));
  go.hidden = true;
  // published packets can't be changed: nothing to warn about
  const open = packets.filter((p) => !p.published_at);
  const n = opts.questions || opts.published || !open.length ? 0 : await fillProblems(warnBox, open);
  go.hidden = false;
  if (n) go.title = "Download anyway";
}

/** The packets' problems (pairing order, unchecked, major issues, empty, long lists) into `box`, with a
 *  spinner until they load.  Resolves to the number of packets with problems.  Used before downloading and publishing. */
export async function fillProblems(box, packets) {
  clear(box, h("span.bigspin.sm.problems-spin", h("i.fa-solid.fa-spinner")));
  try {
    const { warnings } = await api.post("/api/export/check", { packet_ids: packets.map((p) => p.id) });
    const rows = warnings.map((pw) => {
      const order = pw.warnings.filter((w) => ORDER.has(w.code));
      const counts = pw.warnings.filter((w) => COUNTS[w.code]);
      if (!order.length && !counts.length) return null;
      return h("div.warnset",
        packets.length > 1 ? h("b", pw.name) : null,
        order.length ? h("div.col", h("span.label", "Invalid packet order"),
          h("div.row", order.map((w) => h("span.pill.sm.warn", { title: ORDER_TIP[w.code] }, w.labels.join(" → "))))) : null,
        counts.length ? h("div.row", counts.map((w) => h("span.pill.sm", ...COUNTS[w.code].body(w)))) : null);
    }).filter(Boolean);
    clear(box, rows);
    return rows.length;
  } catch (e) { clear(box); fail(e); return 0; }
}
