// Export dialog (spec §10): CSV / TeX / PDF, pairing warnings, one-off overrides of the export defaults.
import { api, fetchFile } from "./api.js";
import { state } from "./app.js";
import { btn, clear, dialog, download, fail, h, icon, seg } from "./dom.js";
import { settingsControls } from "./settings.js";

const WARN = {
  tu_tu: (w) => w.labels.join(" → "), b_b: (w) => w.labels.join(" → "), subject: (w) => w.labels.join(" → "),
  empty: (w) => [icon("file"), ` ${w.count}`], major: (w) => [h("span.badge.major", "!!"), ` ${w.count}`],
  unchecked: (w) => [h("span.badge"), ` ${w.count}`], many_items: (w) => [icon("list-ol"), " > 9 · ", w.count],
};

export async function exportDialog(packets, unsaved = false) {
  let format = localStorage.getItem("share.exportFormat") || "pdf";
  let csvMode = "combined";
  const overrides = {};
  const warnBox = h("div.col");
  const settingsBox = h("div", { hidden: true });
  const status = h("span");
  const go = btn("btn solid", "download", null, "Download", async () => {
    go.disabled = true;
    clear(status, h("span.pill.sm", icon("spinner")));
    try {
      const { blob, name } = await fetchFile("/api/export", { packet_ids: packets.map((p) => p.id), format, csv_mode: csvMode, settings: overrides });
      download(blob, name);
      d.close();
    } catch (e) { fail(e); clear(status); }
    go.disabled = false;
  });
  const csvSeg = seg([{ value: "combined", icon: "file-csv", title: "One file" }, { value: "separate", icon: "copy", title: "Per packet" }], csvMode, (v) => (csvMode = v), "sm");
  csvSeg.hidden = format !== "csv" || packets.length < 2;
  const d = dialog(
    h("h2", icon("download"), " ", packets.length === 1 ? packets[0].name : `${packets.length}`),
    unsaved ? h("div.pill.warn", "Unsaved changes") : null,
    h("div.row",
      seg([{ value: "pdf", icon: "file-pdf", label: "PDF" }, { value: "tex", icon: "file-code", label: "TeX" }, { value: "csv", icon: "file-csv", label: "CSV" }],
        format, (v) => { format = v; localStorage.setItem("share.exportFormat", v); csvSeg.hidden = v !== "csv" || packets.length < 2; gear.hidden = v === "csv"; if (v === "csv") settingsBox.hidden = true; }),
      csvSeg, h("span.grow")),
    warnBox,
    settingsBox,
    h("div.actions", status, btn("btn icon", "xmark", null, "Cancel", () => d.close()), go));
  const gear = btn("btn icon", "gear", null, "Settings", () => { settingsBox.hidden = !settingsBox.hidden; });
  gear.hidden = format === "csv";
  d.querySelector(".row").append(gear);
  clear(settingsBox, settingsControls({ ...state.me.prefs }, (k, v) => (overrides[k] = v)));
  try {
    const { warnings } = await api.post("/api/export/check", { packet_ids: packets.map((p) => p.id) });
    if (warnings.length) {
      clear(warnBox, h("b", "Invalid packet order"), warnings.map((pw) => h("div.col",
        packets.length > 1 ? h("span.soft", pw.name) : null,
        h("div.row", pw.warnings.map((w) => h("span.pill.sm.warn", ...[WARN[w.code]?.(w) ?? w.code].flat()))))));
      go.title = "Download anyway";
    }
  } catch (e) { fail(e); }
}
