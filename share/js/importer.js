// Import (spec §8): one or more files and pastes, in a chosen order -> where they go (a packet, after a chosen
// question, or a new packet) -> parsing (the site's own parser, or AI) -> staging (edited with the normal card)
// -> Import, then optionally a packet review with the captain's choices.
import { api } from "./api.js";
import { state } from "./app.js";
import { btn, clear, copyText, dialog, errText, fail, h, hint, icon, seg, shake, sortable, toast, toggle } from "./dom.js";
import { Editor, reviewControls, reviewSettings, subjectStrip } from "./editor.js";
import { SUBJECTS, canon, emptyQuestion, label, leadIn, newId, numbers, sortQuestions } from "./text.js";

const DIFFS = ["RR", "Early DE", "Mid DE", "Late DE"];

export function importDialog({ packetId = null, perRound = false, onDone = null } = {}) {
  const d = dialog({ style: { maxWidth: "min(1280px, 97vw)", width: "97vw" } });
  d.style.maxWidth = "min(1280px, 97vw)";
  d.style.width = "97vw";
  const body = h("div");
  d.append(h("div.row", h("h2", { style: { margin: 0 } }, icon("file-import")), h("span.grow"), btn("btn icon flat", "xmark", null, "Close", () => d.close())), body);
  sourceStep(body, { packetId, perRound }, (rows, opts) => stagingStep(body, d, rows, { ...opts, onDone }));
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

let mammothLoading = null;
function loadMammoth() {
  if (window.mammoth) return Promise.resolve();
  mammothLoading = mammothLoading || new Promise((res, rej) => document.head.append(h("script", { src: "vendor/mammoth.browser.min.js", onload: res, onerror: rej })));
  return mammothLoading;
}

/** A file's text if it is a document (DOCX, TXT, MD); null for structured files (CSV, TeX, ZIP) that the server reads. */
async function fileText(f) {
  if (/\.docx$/i.test(f.name)) {
    await loadMammoth();
    const r = await window.mammoth.convertToMarkdown({ arrayBuffer: await f.arrayBuffer() });
    return r.value.replace(/\\([*_\[\]().#+-])/g, "$1");
  }
  if (/\.(txt|md)$/i.test(f.name)) return f.text();
  return null;
}

/** Step 1: sources (files and pastes, reorderable), destination, order, and how to parse. */
function sourceStep(body, { packetId, perRound }, next) {
  const me = state.me.person;
  const captain = me.role === "captain" && !!me.school_id;
  const sources = [];            // {kind: "file"|"paste", file?, text?, el}
  const st = { dest: packetId ? "existing" : captain ? "new" : "existing", packet: packetId, after: null, name: "", difficulty: null,
    sort: false, seq: [...SUBJECTS], random: false, fill: false, drop: false, here: false, ai: false };
  if (perRound && captain) st.dest = "new";
  const list = h("div.sources");
  const drawSources = () => {
    clear(list, sources.map((src, i) => {
      const row = h("div.source", { "data-i": i },
        h("span.handle", { title: "Drag" }, icon("grip-vertical")),
        src.kind === "file" ? h("span.pill.sm", icon("file"), " ", src.file.name) : null,
        src.kind === "paste" ? src.ta : null,
        btn("btn flat sm icon", "xmark", null, "Remove", () => { sources.splice(i, 1); drawSources(); }));
      return row;
    }));
    sortable(list, { handle: ".handle", onEnd: (ev) => { const [m] = sources.splice(ev.oldIndex, 1); sources.splice(ev.newIndex, 0, m); drawSources(); } });
  };
  const addPaste = (text = "") => {
    const ta = h("textarea.box", { rows: 8, placeholder: "Paste questions (any format)", value: text, style: { width: "100%" } });
    ta.addEventListener("paste", (e) => {
      const html = e.clipboardData.getData("text/html");
      if (!html) return;
      e.preventDefault();
      ta.setRangeText(htmlToMarkdown(html), ta.selectionStart, ta.selectionEnd, "end");
    });
    sources.push({ kind: "paste", ta });
    drawSources();
    setTimeout(() => ta.focus(), 0);
  };
  const addFiles = (files) => { for (const f of files) sources.push({ kind: "file", file: f }); drawSources(); };
  const drop = h("div.drop.sm", { title: "CSV · TeX · ZIP · DOCX · TXT" }, icon("file-arrow-up"));
  drop.addEventListener("click", () => { const f = h("input", { type: "file", multiple: true, accept: ".csv,.tex,.zip,.docx,.txt,.md" }); f.onchange = () => addFiles(f.files); f.click(); });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); });
  addPaste();

  // destination
  const destBox = h("div.col");
  let targets = [];
  const drawDest = async () => {
    if (st.dest === "existing") {
      if (!targets.length) targets = (await api.get("/api/packets")).packets.filter((p) => p.can_edit);
      if (!st.packet && targets.length) st.packet = targets[0].id;
      const after = h("select.box", { title: "Position", onchange: (e) => (st.after = e.target.value === "end" ? null : e.target.value) },
        h("option", { value: "end" }, "↓"), h("option", { value: "", selected: st.after === "" }, "Insert at start"));
      const fill = async () => {
        try {
          const p = await api.get(`/api/packets/${st.packet}`);
          const nums = numbers(p.questions);
          p.questions.forEach((q, i) => after.append(h("option", { value: q.id, selected: st.after === q.id }, label(q, nums[i]))));
        } catch { /* keep the end */ }
      };
      const pick = h("select.box", { title: "Packet", onchange: (e) => { st.packet = Number(e.target.value); st.after = null; drawDest(); } },
        targets.map((p) => h("option", { value: p.id, selected: p.id === st.packet }, `${p.name} · ${p.school_name}`)));
      clear(destBox, h("div.row", pick, after));
      fill();
    } else if (st.dest === "new") {
      clear(destBox, h("div.row",
        h("input.box", { placeholder: "Name", value: st.name, oninput: (e) => (st.name = e.target.value) }),
        seg([{ value: null, label: "–", title: "None" }, ...DIFFS.map((x) => ({ value: x, label: x }))], st.difficulty, (v) => (st.difficulty = v), "sm")));
    } else clear(destBox);
  };
  const dest = seg([{ value: "existing", icon: "layer-group", title: "Packet" },
    captain ? { value: "new", icon: "plus", title: "New packet" } : null,
    captain ? { value: "round", icon: "clone", title: "Per round" } : null].filter(Boolean), st.dest, (v) => { st.dest = v; drawDest(); });
  drawDest();

  // order
  const orderBox = h("div.col", { hidden: !st.sort },
    seg([{ value: false, icon: "arrow-right-long", title: "Sequence" }, { value: true, icon: "shuffle", title: "Random" }], st.random, (v) => (st.random = v), "sm"),
    subjectStrip(st.seq, (v) => (st.seq = v)),
    toggle(null, "square-plus", st.fill, (v) => (st.fill = v), "Fill gaps with blanks"));
  const order = h("div.row",
    toggle(null, "arrow-down-wide-short", st.sort, (v) => { st.sort = v; orderBox.hidden = !v; }, "Sort"),
    toggle(null, "eraser", st.drop, (v) => (st.drop = v), "Delete blank questions"));

  // parsing: made on this site (no AI needed to read it)?  AI?  For captains, AI means Gemini 4 Hydrogen, which
  // copies the questions verbatim and can then review the packet with the choices below.
  const rv = reviewSettings();
  const reviewBox = h("div.col", { hidden: true });
  let ctl = null;
  const drawReview = () => {
    reviewBox.hidden = !(st.ai && captain && st.dest !== "round");
    if (!reviewBox.hidden && !ctl) { ctl = reviewControls(rv); clear(reviewBox, h("div.row", icon("list-check"), h("span.grow"), ctl.all), ctl); }
  };
  const left = state.me.reviews_left;
  const parse = h("div.row",
    h("span.row", h("span.soft", "Made on this site?"), seg([{ value: true, label: "Yes" }, { value: false, label: "No" }], st.here, (v) => (st.here = v), "sm")),
    h("span.row", h("span.soft", "AI?"), seg([{ value: true, label: "Yes", icon: "wand-magic-sparkles" }, { value: false, label: "No" }], st.ai, (v) => { st.ai = v; drawReview(); }, "sm"),
      captain && left != null ? h("span.pill.sm", { title: "Packet review" }, icon("list-check"), " ", left) : null));

  const go = btn("btn solid", "arrow-right", null, "Next", async (e) => {
    sources.forEach((s) => s.kind === "paste" && s.ta.classList.remove("bad"));
    const used = sources.filter((s) => s.kind === "file" || s.ta.value.trim());
    if (!used.length) { shake(e.currentTarget, sources.map((s) => s.ta).filter(Boolean)); return; }
    if (st.dest === "new" && !st.name.trim()) { shake(e.currentTarget, destBox.querySelector("input")); return; }
    try {
      const rows = await parseAll(used, st, captain);
      next(rows, { st, review: st.ai && captain && ctl ? ctl : null });
    } catch (er) { fail(er); }
  });
  clear(body, h("div.col.importstep",
    h("div.row", { style: { alignItems: "flex-start" } }, h("div", { style: { flex: "0 0 140px" } }, drop,
      btn("btn sm", "paste", null, "Paste", () => addPaste(), { style: { marginTop: "8px", width: "100%" } })), h("div.grow", list)),
    h("div.row", dest, destBox),
    order, orderBox,
    parse, reviewBox,
    h("div.actions",
      // the parsing prompt, for any AI chat; its JSON reply can be pasted here
      btn("btn icon", "robot", null, "AI prompt", async () => { try { await copyText((await api.post("/api/prompt", { kind: "parse" })).text); } catch (er) { fail(er); } }),
      h("span.grow"), go)));
}

/** Parse every source in order.  Structured files always go through the site's parser; text goes through it too
 *  when it was made on this site or AI is off, and otherwise through AI (one request per run of consecutive texts). */
async function parseAll(used, st, captain) {
  const rows = [];
  let run = [];
  const flush = async () => {
    if (!run.length) return;
    const text = run.join("\n\n");
    run = [];
    const r = await api.post("/api/import/ai", { text, heavy: captain });
    if (r.budget) state.me.budget = r.budget;
    if (r.reviews_left != null) state.me.reviews_left = r.reviews_left;
    rows.push(...r.rows);
  };
  const local = async (fd) => (await api.post("/api/import/parse", fd)).rows;
  for (const s of used) {
    const text = s.kind === "paste" ? s.ta.value : await fileText(s.file);
    if (text != null && st.ai && !st.here) { run.push(text); continue; }
    await flush();
    const fd = new FormData();
    fd.append("kind", "auto");
    if (text != null) fd.append("text", text); else { fd.append("text", ""); fd.append("file", s.file, s.file.name); }
    rows.push(...await local(fd));
  }
  await flush();
  return rows;
}

const FLAG = { couldnt_parse: "Couldn't parse", removed_chars: "Unsupported character removed", unknown_subject: "Unknown subject", altered: "Text changed" };

function stagingStep(body, d, rows, opts) {
  const host = h("div.panel", { style: { borderRadius: "var(--r-lg)", minHeight: "60vh" } });
  clear(body, host);
  const ed = new StagingEditor(host, rows, opts, d);
  ed.start();
}

class StagingEditor extends Editor {
  constructor(panel, rows, opts, dlg) {
    super(panel, null, null);
    this.opts = opts; this.dlg = dlg; this.st = opts.st;
    this.p = { id: null, name: "Import", can_edit: true, can_manage: false, review: null, tags: [], contacts: [] };
    let qs = rows.map((r) => this.stage(r));
    const st = this.st;
    if (st.sort || st.drop) {
      const blank = (type, subject) => { const q = emptyQuestion(type, subject); q._flags = []; q._raw = ""; q._row = {}; q._orig = canon(q); q._checked = null; q.contributors = []; return q; };
      qs = st.sort ? sortQuestions(qs, { seq: st.seq, random: st.random, fill: st.fill, drop: st.drop }, blank) : qs.filter((q) => q.stem.trim() || q.answer.trim());
    }
    this.qs = qs;
    this.cur = this.qs[0]?.id || null;
    this.targetQs = [];
  }

  stage(r) {
    const q = { dismissed: [], ...r.q, id: newId(), version: 1, contributors: [], check: null };
    // the importer deletes question numbers, subjects and formats left at the start of a question ("1) Biology")
    q.stem = q.stem.slice(leadIn(q.stem).length);
    q.parts = (q.parts || []).map((p) => ({ ...p, stem: p.stem.slice(leadIn(p.stem).length) }));
    q._flags = [...(r.flags || [])];
    if (r.needs_ai) q._flags.push("needs_ai");
    q._raw = r.raw || "";
    q._row = { round: r.round || "", set: r.set || "", level: r.level || "", id: r.id || "" };
    q._orig = canon(q);
    q._checked = null;
    return q;
  }

  async start() {
    if (this.st.dest === "existing" && this.st.packet) {
      try { const p = await api.get(`/api/packets/${this.st.packet}`); this.targetQs = p.questions; this.targetLevel = p.level; this.targetName = p.name; } catch { /* ignore */ }
    }
    this.draw();
  }

  flags(q) {
    const out = [...q._flags];
    const key = (x) => (x.stem || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (key(q) && (this.targetQs.some((t) => key(t) === key(q)) || this.qs.some((o) => o !== q && key(o) === key(q)))) out.push("duplicate");
    if (this.targetLevel && q._row.level && q._row.level.toUpperCase() !== this.targetLevel) out.push("level");
    if (this.targetName && q._row.set && q._row.set !== this.targetName) out.push("set");
    return [...new Set(out)];
  }

  flagPill(f) {
    const text = FLAG[f] || { needs_ai: "Needs AI", duplicate: "Duplicate", level: "Level differs", set: "Set differs" }[f] || f;
    return h("span.pill.sm." + (f === "couldnt_parse" || f === "duplicate" || f === "altered" ? "bad" : "warn"), text);
  }

  topbar() {
    const st = this.st;
    const needs = this.qs.filter((q) => q._flags.includes("needs_ai")).length;
    this.importBtn = btn("btn solid", "file-import", "Import", "Import", () => this.commit());
    const where = st.dest === "new" ? h("span.pill", icon("plus"), " ", st.name) : st.dest === "round" ? h("span.pill", icon("clone"))
      : h("span.pill", icon("layer-group"), " ", this.targetName || "");
    return h("div.topbar",
      h("span.pill", icon("layer-group"), String(this.qs.length)),
      needs ? hint(btn("btn purple", "wand-magic-sparkles", String(needs), "AI parse", () => this.aiParse()), "ai-parse") : null,
      h("span.grow"), where, this.opts.review ? h("span.pill.sm.review", { title: "Packet review" }, icon("list-check")) : null, this.importBtn);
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
  pendingIds() { return []; }
  status() {}

  badge(q) {
    const f = this.flags(q);
    if (f.includes("couldnt_parse") || f.includes("duplicate") || f.includes("altered")) return h("span", { style: { color: "var(--red)" }, title: f.join(" ") }, icon("circle-exclamation"));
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
    const text = flagged.map((q) => q._raw || q.stem).join("\n\n");
    if (!text.trim()) return;
    clear(this.panel.querySelector(".topbar"), h("span.pill", h("i.fa-solid.fa-spinner.spinning")));
    try {
      const me = state.me.person;
      const r = await api.post("/api/import/ai", { text, heavy: me.role === "captain" && !!me.school_id && this.st.ai });
      if (r.budget) state.me.budget = r.budget;
      if (r.reviews_left != null) state.me.reviews_left = r.reviews_left;
      const fresh = r.rows.map((x) => this.stage(x));
      const first = this.qs.indexOf(flagged[0]);
      this.qs = this.qs.filter((q) => !flagged.includes(q));
      this.qs.splice(Math.max(0, first), 0, ...fresh);
      this.cur = fresh[0]?.id || this.qs[0]?.id;
    } catch (e) { fail(e); }
    this.draw();
  }

  async commit() {
    const st = this.st;
    const rows = this.qs.map((q) => ({ q: Object.fromEntries(["type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes", "image", "parts", "dismissed"].map((k) => [k, q[k]])),
      round: q._row.round, set: q._row.set, level: q._row.level, id: q._row.id }));
    if (!rows.length) return;
    this.importBtn.disabled = true;
    const body = st.dest === "round" ? { per_round: true, rows }
      : st.dest === "new" ? { new_packet: { name: st.name.trim(), difficulty: st.difficulty }, rows }
        : { packet_id: st.packet, rows, ...(st.after !== null ? { after: st.after } : {}) };
    try {
      const r = await api.post("/api/import/commit", body);
      toast(`+${r.created}`, "ok");
      // then the packet review with the captain's choices
      if (this.opts.review && r.packets.length === 1) {
        this.opts.review.remember();
        try { await api.post(`/api/packets/${r.packets[0]}/review`, { settings: this.opts.review.value() }); if (state.me.reviews_left) state.me.reviews_left--; }
        catch (e) { fail(e); }
      }
      this.dlg.close();
      if (this.opts.onDone) this.opts.onDone();
      else if (r.packets.length === 1) location.hash = `#/p/${r.packets[0]}`;
      else location.hash = "#/packets?" + Date.now();
    } catch (e) { toast(errText(e), "bad"); this.importBtn.disabled = false; }
  }
}
