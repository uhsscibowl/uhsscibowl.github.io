// Import (spec §8): files or pasted text -> staging (edited with the normal card) -> Import.
import { api } from "./api.js";
import { state } from "./app.js";
import { btn, clear, copyText, dialog, errText, fail, h, icon, seg, toast, toggle } from "./dom.js";
import { Editor } from "./editor.js";
import { SUBJECTS, canon, convertText, newId } from "./text.js";

export function importDialog({ packetId = null, perRound = false, onDone = null } = {}) {
  const d = dialog({ style: { maxWidth: "min(1280px, 97vw)", width: "97vw" } });
  d.style.maxWidth = "min(1280px, 97vw)";
  d.style.width = "97vw";
  const body = h("div");
  d.append(h("div.row", h("h2", { style: { margin: 0 } }, icon("file-import")), h("span.grow"), btn("btn icon flat", "xmark", null, "Close", () => d.close())), body);
  sourceStep(body, (rows, source, rawText) => stagingStep(body, d, rows, { packetId, perRound, onDone, source, rawText }));
}

function htmlToMarkdown(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walk = (n) => {
    if (n.nodeType === 3) return n.textContent.replace(/\s+/g, " ");
    if (n.nodeType !== 1) return "";
    const t = n.tagName.toLowerCase();
    const inner = [...n.childNodes].map(walk).join("");
    const st = n.getAttribute("style") || "";
    const bold = t === "b" || t === "strong" || /font-weight:\s*(bold|[6-9]00)/.test(st);
    const ital = t === "i" || t === "em" || /font-style:\s*italic/.test(st);
    let s = inner;
    if (bold && s.trim()) s = `**${s.trim()}**` + (inner.endsWith(" ") ? " " : "");
    else if (ital && s.trim()) s = `*${s.trim()}*` + (inner.endsWith(" ") ? " " : "");
    if (/^h[1-6]$/.test(t)) return `\n# ${s.trim()}\n`;
    if (t === "br") return "\n";
    if (["p", "div", "li", "tr"].includes(t)) return s + "\n";
    return s;
  };
  return walk(doc.body).replace(/\n{3,}/g, "\n\n").trim();
}

function sourceStep(body, next) {
  let file = null;
  const ta = h("textarea.box", { rows: 14, placeholder: "Paste questions (any format)", style: { width: "100%" } });
  ta.addEventListener("paste", (e) => {
    const html = e.clipboardData.getData("text/html");
    if (!html) return;
    e.preventDefault();
    ta.setRangeText(htmlToMarkdown(html), ta.selectionStart, ta.selectionEnd, "end");
  });
  const fileLabel = h("span.soft");
  const drop = h("div.drop", { title: "CSV · TeX · ZIP · DOCX · TXT" }, icon("file-arrow-up"), fileLabel);
  const take = async (f) => {
    file = null;
    if (/\.docx$/i.test(f.name)) {
      await loadMammoth();
      const r = await window.mammoth.convertToMarkdown({ arrayBuffer: await f.arrayBuffer() });
      ta.value = r.value.replace(/\\([*_\[\]().#+-])/g, "$1");
      fileLabel.textContent = f.name;
      return;
    }
    if (/\.(txt|md)$/i.test(f.name)) { ta.value = await f.text(); fileLabel.textContent = f.name; return; }
    file = f;
    fileLabel.textContent = f.name;
  };
  drop.addEventListener("click", () => { const f = h("input", { type: "file", accept: ".csv,.tex,.zip,.docx,.txt,.md" }); f.onchange = () => f.files[0] && take(f.files[0]); f.click(); });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) take(e.dataTransfer.files[0]); });
  const go = btn("btn solid", "arrow-right", null, "Next", async () => {
    try {
      const fd = new FormData();
      fd.append("text", ta.value);
      fd.append("kind", "auto");
      if (file) fd.append("file", file, file.name);
      const r = await api.post("/api/import/parse", fd);
      next(r.rows, r.source, ta.value);
    } catch (e) { fail(e); }
  });
  clear(body, h("div.col", h("div.row", { style: { alignItems: "stretch" } }, h("div", { style: { flex: "0 0 220px" } }, drop), h("div.grow", ta)),
    h("div.actions",
      // the parsing prompt, for formatting the questions in any AI chat first; its JSON reply can be pasted here
      btn("btn icon", "robot", null, "AI prompt", async () => { try { await copyText((await api.post("/api/prompt", { kind: "parse" })).text); } catch (e) { fail(e); } }),
      h("span.grow"), go)));
}

let mammothLoading = null;
function loadMammoth() {
  if (window.mammoth) return Promise.resolve();
  mammothLoading = mammothLoading || new Promise((res, rej) => document.head.append(h("script", { src: "vendor/mammoth.browser.min.js", onload: res, onerror: rej })));
  return mammothLoading;
}

const FLAG = { couldnt_parse: "Couldn't parse", removed_chars: "Unsupported character removed", unknown_subject: "Unknown subject" };

function stagingStep(body, d, rows, opts) {
  const host = h("div.panel", { style: { borderRadius: "var(--r-lg)", minHeight: "60vh" } });
  clear(body, host);
  const ed = new StagingEditor(host, rows, opts, d);
  ed.start();
}

class StagingEditor extends Editor {
  constructor(panel, rows, opts, dlg) {
    super(panel, null, null);
    this.opts = opts; this.dlg = dlg;
    this.p = { id: null, name: "Import", can_edit: true, can_manage: false, review: null, tags: [], contacts: [] };
    this.qs = rows.map((r) => this.stage(r));
    this.cur = this.qs[0]?.id || null;
    this.target = opts.packetId;
    this.perRound = false;
    this.targetQs = [];
  }

  stage(r) {
    const q = { ...r.q, id: newId(), version: 1, contributors: [], check: null };
    q._flags = [...(r.flags || [])];
    if (r.needs_ai) q._flags.push("needs_ai");
    q._raw = r.raw || "";
    q._row = { round: r.round || "", set: r.set || "", level: r.level || "", id: r.id || "" };
    q._orig = canon(q);
    q._checked = null;
    return q;
  }

  async start() {
    const { packets } = await api.get("/api/packets");
    this.targets = packets.filter((p) => p.can_edit);
    if (!this.target && this.targets.length && !this.opts.perRound) this.target = this.targets[0].id;
    this.perRound = !!this.opts.perRound;
    await this.loadTarget();
    this.draw();
  }

  async loadTarget() {
    this.targetQs = [];
    this.targetLevel = null;
    if (this.target && !this.perRound) {
      try { const p = await api.get(`/api/packets/${this.target}`); this.targetQs = p.questions; this.targetLevel = p.level; this.targetName = p.name; } catch { /* ignore */ }
    }
  }

  flags(q) {
    const out = [...q._flags];
    const key = (x) => (x.stem || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (key(q) && (this.targetQs.some((t) => key(t) === key(q)) || this.qs.some((o) => o !== q && key(o) === key(q)))) out.push("duplicate");
    if (!this.perRound && this.targetLevel && q._row.level && q._row.level.toUpperCase() !== this.targetLevel) out.push("level");
    if (!this.perRound && this.targetName && q._row.set && q._row.set !== this.targetName) out.push("set");
    return [...new Set(out)];
  }

  flagPill(f) {
    const text = FLAG[f] || { needs_ai: "Needs AI", duplicate: "Duplicate", level: "Level differs", set: "Set differs" }[f] || f;
    return h("span.pill.sm." + (f === "couldnt_parse" || f === "duplicate" ? "bad" : "warn"), text);
  }

  topbar() {
    const cap = state.me.person.role === "captain" && state.me.person.school_id;
    const pick = h("select.box", { title: "Target", onchange: async (e) => { this.target = Number(e.target.value); await this.loadTarget(); this.drawRail(); this.drawCard(); } },
      this.targets.map((p) => h("option", { value: p.id, selected: p.id === this.target }, `${p.name} · ${p.school_name}`)));
    pick.disabled = this.perRound;
    const per = cap ? toggle("Per round", "layer-group", this.perRound, async (v) => { this.perRound = v; pick.disabled = v; await this.loadTarget(); this.drawRail(); }, "Per round") : null;
    const needs = this.qs.filter((q) => q._flags.includes("needs_ai")).length;
    this.importBtn = btn("btn solid", "file-import", "Import", "Import", () => this.commit());
    return h("div.topbar",
      h("span.pill", icon("layer-group"), String(this.qs.length)),
      btn("btn purple", "wand-magic-sparkles", needs ? String(needs) : null, "AI parse", () => this.aiParse()),
      h("span.grow"), per, pick, this.importBtn);
  }

  railBox() {
    return h("div.rail", this.rail, h("div.foot",
      btn("btn sm", null, "+ TU", "Add toss-up", () => this.add(["TOSS-UP"])),
      btn("btn sm", null, "+ B", "Add bonus", () => this.add(["BONUS"])),
      h("span.grow"),
      btn("btn sm icon", "trash", null, "Remove", () => this.deleteSelected())));
  }

  drawerBox() { return null; }
  checkButton() { return null; }
  reviewButton() { return null; }
  status() {}

  badge(q) {
    const f = this.flags(q);
    if (f.includes("couldnt_parse") || f.includes("duplicate")) return h("span", { style: { color: "var(--red)" }, title: f.join(" ") }, icon("circle-exclamation"));
    if (f.length) return h("span", { style: { color: "var(--amber)" }, title: f.join(" ") }, icon("triangle-exclamation"));
    return h("span", { style: { color: "var(--green)" } }, icon("check"));
  }

  conflictBox(q) {
    const f = this.flags(q);
    return h("div.col", f.length ? h("div.row", f.map((x) => this.flagPill(x))) : null, q._raw ? h("details", h("summary", icon("code")), h("div.raw", q._raw)) : null);
  }

  async deleteSelected() {
    const ids = this.selection();
    this.qs = this.qs.filter((q) => !ids.includes(q.id));
    this.sel.clear();
    this.cur = this.qs[0]?.id || null;
    this.drawRail(); this.drawCard();
  }

  async aiParse() {
    const flagged = this.qs.filter((q) => q._flags.includes("needs_ai"));
    const text = flagged.length ? flagged.map((q) => q._raw || q.stem).join("\n\n") : this.opts.rawText || this.qs.map((q) => q._raw).join("\n\n");
    if (!text.trim()) return;
    clear(this.panel.querySelector(".topbar"), h("span.pill", icon("spinner")));
    try {
      const r = await api.post("/api/import/ai", { text });
      if (r.budget) state.me.budget = r.budget;
      const fresh = r.rows.map((x) => this.stage(x));
      if (flagged.length) {
        const first = this.qs.indexOf(flagged[0]);
        this.qs = this.qs.filter((q) => !flagged.includes(q));
        this.qs.splice(Math.max(0, first), 0, ...fresh);
      } else this.qs = fresh;
      this.cur = fresh[0]?.id || this.qs[0]?.id;
    } catch (e) { fail(e); }
    this.draw();
  }

  async commit() {
    const rows = this.qs.map((q) => ({ q: Object.fromEntries(["type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes", "image", "parts"].map((k) => [k, q[k]])),
      round: q._row.round, set: q._row.set, level: q._row.level, id: q._row.id }));
    if (!rows.length) return;
    this.importBtn.disabled = true;
    try {
      const r = await api.post("/api/import/commit", this.perRound ? { per_round: true, rows } : { packet_id: this.target, rows });
      toast(`+${r.created}`, "ok");
      this.dlg.close();
      if (this.opts.onDone) this.opts.onDone();
      else if (r.packets.length === 1) location.hash = `#/p/${r.packets[0]}`;
      else location.hash = "#/packets?" + Date.now();
    } catch (e) { toast(errText(e), "bad"); this.importBtn.disabled = false; }
  }
}

void SUBJECTS; void convertText; void seg;
