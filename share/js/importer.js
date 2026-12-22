// Import (spec §8): one or more files and pastes, in a chosen order -> where they go (a packet, after a chosen
// question, or a new packet) -> parsing (the site's own parser, or AI) -> staging (edited with the normal card)
// -> Import, then optionally a packet review with the captain's choices.
import { api } from "./api.js";
import { state } from "./app.js";
import { btn, clear, combo, dialog, errText, fail, h, hint, icon, message, seg, shake, sortable, toast, toggle } from "./dom.js";
import { Editor, reviewControls, reviewSettings, subjectStrip } from "./editor.js";
import { SUBJECTS, canon, emptyQuestion, label, leadIn, newId, numbers, sortQuestions } from "./text.js";

const DIFFS = ["RR", "Early DE", "Mid DE", "Late DE"];

// What was put into the import window survives closing it (Escape, a click outside): it comes back when the window
// opens again for the same place, until Import finishes or Discard inputs clears it.
let kept = null;   // {key, body, ctx}

export function importDialog({ packetId = null, perRound = false, onDone = null } = {}) {
  const d = dialog({ style: { maxWidth: "min(1280px, 97vw)", width: "97vw" } });
  d.style.maxWidth = "min(1280px, 97vw)";
  d.style.width = "97vw";
  const key = `${packetId}:${perRound}`;
  if (kept && kept.key !== key) kept = null;
  if (!kept) {
    const body = h("div"), ctx = { d, onDone, done: () => { kept = null; } };
    kept = { key, body, ctx };
    const fresh = () => sourceStep(body, { packetId, perRound },
      (rows, opts) => stagingStep(body, ctx, rows, { ...opts, onDone }),
      ctx.discard);
    ctx.discard = () => { clear(body); fresh(); };
    fresh();
  }
  kept.ctx.d = d;
  d.append(h("div.row", h("h2", { style: { margin: 0 } }, icon("file-import")), h("span.grow"), btn("btn icon flat", "xmark", null, "Close", () => d.close())), kept.body);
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

/** Step 1: inputs (files and paste boxes, reorderable), where they go, order, AI feedback and its options. */
function sourceStep(body, { packetId, perRound }, next, discard) {
  const me = state.me.person;
  const captain = me.role === "captain" && !!me.school_id;
  const st = { dest: packetId ? "existing" : captain ? "new" : "existing", packet: packetId, after: null, name: "", difficulty: null,
    sort: false, seq: [...SUBJECTS], random: false, complete: true, gaps: true, drop: false, ai: false };
  if (perRound && captain) st.dest = "round";
  const initial = JSON.stringify(st);
  // {kind: "file"|"paste", file?, ta?, skip, foreign, count}: skip = "Skip AI parsing?" (Yes: the site reads it as it is);
  // foreign = the site can't read it, so AI must; count = the questions the site found in it
  const sources = [];
  const textual = (src) => src.kind === "paste" || (src.kind === "file" && /\.(docx|txt|md)$/i.test(src.file.name));
  const list = h("div.sources");
  const newPaste = () => {
    const ta = h("textarea.box", { rows: 7, placeholder: "Paste questions (any format)", style: { width: "100%" } });
    const src = { kind: "paste", ta, skip: true, foreign: false, count: null };
    ta.addEventListener("paste", (e) => {
      const html = e.clipboardData.getData("text/html");
      if (!html) return;
      e.preventDefault();
      ta.setRangeText(htmlToMarkdown(html), ta.selectionStart, ta.selectionEnd, "end");
      ta.dispatchEvent(new Event("input"));
    });
    let timer = null;
    ta.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => sniff(src, ta.value), 600); refreshDiscard(); });
    return src;
  };
  const drawSources = () => {
    const many = sources.length > 1;
    clear(list, sources.map((src, i) => {
      const switchRow = textual(src) ? h("div.row.skiprow", h("span.soft", "Skip AI parsing?"),
        seg([{ value: true, label: "Yes", title: "Will parse automatically" }, { value: false, label: "No", title: "AI will parse" }], src.skip,
          (v) => {
            // the site can't read it: say so, but the choice is the person's (unreadable parts show as Couldn't parse)
            if (v && src.foreign) toast("Doesn't seem to follow website format (AI parsing needed)", "warn");
            src.skip = v; src.chose = true; refreshDiscard(); drawSources();
          }, "sm"),
        src.skip && src.count != null && !src.jsonError ? h("span.pill.sm", { title: `${src.count} questions` }, icon("layer-group"), " ", src.count) : null,
        src.jsonError ? jsonErrorPill(src.jsonError) : null) : null;
      const skipSeg = switchRow?.querySelector(".seg");
      // the site can read it (and AI parsing is chosen): Yes pulses, since the site's parser keeps it verbatim
      if (skipSeg && !src.skip && !src.foreign && src.count) skipSeg.querySelector("button")?.classList.add("hint");
      return h("div.source", { "data-i": i },
        h("div.row.head", many ? h("span.handle", { title: "Drag" }, icon("grip-vertical")) : null,
          src.kind === "file" ? h("span.pill.sm", icon("file"), " ", src.file.name) : h("span.pill.sm", icon("paste"), " ", "Paste"),
          h("span.grow"),
          btn("btn flat sm icon", "xmark", null, "Remove", () => { sources.splice(i, 1); drawSources(); refreshDiscard(); })),
        src.kind === "paste" ? src.ta : null,
        switchRow);
    }));
    sortable(list, { handle: ".handle", onEnd: (ev) => { const [m] = sources.splice(ev.oldIndex, 1); sources.splice(ev.newIndex, 0, m); drawSources(); } });
  };
  // does the site's own parser read this text, and how many questions does it find?
  const sniff = async (src, text) => {
    if (!text.trim()) { src.foreign = false; src.count = null; drawSources(); return; }
    try {
      const fd = new FormData();
      fd.append("kind", "auto"); fd.append("text", text.slice(0, 200000));
      const res = await api.post("/api/import/parse", fd);
      const rows = res.rows;
      src.jsonError = res.json_error || null;   // meant as JSON (an AI chat's reply) but unreadable: where and why
      src.foreign = !rows.length || rows.every((r) => r.needs_ai || (r.flags || []).includes("couldnt_parse"));
      src.count = rows.filter((r) => !r.needs_ai && !(r.flags || []).includes("couldnt_parse")).length;
    } catch { src.foreign = false; src.count = null; }
    if (src.foreign && !src.chose) src.skip = false;   // AI parses what the site can't read, unless the person chose otherwise
    drawSources();
  };
  const addFiles = async (files) => {
    for (const f of files) {
      const src = { kind: "file", file: f, skip: true, foreign: false, count: null };
      sources.push(src);
      if (textual(src)) fileText(f).then((t) => sniff(src, t || "")).catch(() => {});
    }
    drawSources(); refreshDiscard();
  };
  const drop = h("div.drop.sm", { title: "CSV · TeX · ZIP · DOCX · TXT" }, icon("file-arrow-up"));
  drop.addEventListener("click", () => { const f = h("input", { type: "file", multiple: true, accept: ".csv,.tex,.zip,.docx,.txt,.md" }); f.onchange = () => addFiles(f.files); f.click(); });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); });
  const pasteBtn = btn("btn sm", "paste", "Paste", null, () => { const src = newPaste(); sources.push(src); drawSources(); setTimeout(() => src.ta.focus(), 0); });
  // files the site can't read (PDF...): the site's parsing prompt for any AI chat, with the AI Options below
  const copyPrompt = async () => {
    try {
      const r = await api.post("/api/prompt", { kind: "parse", settings: st.ai && ctl ? ctl.value() : null });
      const c = r.counts;
      await navigator.clipboard.writeText(r.text);
      message(c ? `Copied prompt with ${c.suggest + c.apply} AI customizations (${c.suggest} suggest, ${c.apply} apply, ${c.off} off)` : "Copied",
        { kind: "ok", detail: "Paste to your favorite AI (add or upload raw questions)", ms: 5000 });
    } catch (er) { fail(er); }
  };
  const external = h("div.col.external", h("span.soft", "PDF or other file?"),
    hint(btn("btn sm", "robot", "Copy prompt", "Copy prompt to parse using external AI", copyPrompt), "import-prompt"));
  // the way out when the site's AI is unavailable (shown in the error)
  const externalFix = () => [h("div.row", h("span", "Use external AI instead:"), btn("btn sm", "robot", "Copy prompt", null, copyPrompt)),
    h("p.soft", "Then paste reply (with Skip AI parsing: Yes)")];

  // destination
  const destBox = h("div.col");
  let targets = [];
  const drawDest = async () => {
    if (st.dest === "existing") {
      if (!targets.length) targets = (await api.get("/api/packets")).packets.filter((p) => p.can_edit && !p.published_at);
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
        targets.map((p) => h("option", { value: p.id, selected: p.id === st.packet }, `${p.name} (${p.school_name})`)));
      clear(destBox, h("div.row", pick, after));
      fill();
    } else if (st.dest === "new") {
      clear(destBox, h("div.row",
        h("input.box", { placeholder: "Name", value: st.name, oninput: (e) => (st.name = e.target.value) }),
        seg([{ value: null, label: "–", title: "None" }, ...DIFFS.map((x) => ({ value: x, label: x }))], st.difficulty, (v) => (st.difficulty = v), "sm")));
    } else clear(destBox);
  };
  // one packet per round: the rounds come from the inputs (a CSV's round column, or what an AI finds in a paste)
  const dest = seg([{ value: "existing", icon: "layer-group", title: "Existing packet" },
    captain ? { value: "new", icon: "plus", title: "New packet" } : null,
    captain ? { value: "round", icon: "clone", title: "Create packet per round (AI)" } : null].filter(Boolean), st.dest,
  (v) => { st.dest = v; drawDest(); refreshDiscard(); });
  drawDest();

  // order (random order draws from every subject, so the sequence is hidden)
  const strip = subjectStrip(st.seq, (v) => (st.seq = v));
  const orderBox = h("div.col", { hidden: !st.sort },
    seg([{ value: false, icon: "arrow-right-long", title: "Sequence" }, { value: true, icon: "shuffle", title: "Random" }], st.random, (v) => { st.random = v; }, "sm"),
    strip,
    h("div.row", toggle(null, "puzzle-piece", st.complete, (v) => (st.complete = v), "Complete pairs with blank questions"),
      toggle(null, "square-plus", st.gaps, (v) => (st.gaps = v), "Fill gaps with blank pairs")));
  const order = h("div.row",
    toggle(null, "arrow-down-wide-short", st.sort, (v) => { st.sort = v; orderBox.hidden = !v; refreshDiscard(); }, "Automatically reorder questions"),
    toggle(null, "eraser", st.drop, (v) => { st.drop = v; refreshDiscard(); }, "Delete blank questions"));

  // AI feedback (captains): a packet review with these choices right after the import (one per new packet), and the
  // same choices go into the copied prompt for an external AI
  const rv = reviewSettings();
  const reviewBox = h("div.col.aiopts", { hidden: true });
  let ctl = null;
  const aiRow = h("div.row", { hidden: !captain }, h("span.soft", "AI?"),
    seg([{ value: true, label: "Yes", icon: "wand-magic-sparkles", title: "AI feedback, customizable" }, { value: false, label: "No", title: "Will copy verbatim" }],
      st.ai, (v) => { st.ai = v; drawReview(); refreshDiscard(); }, "sm"));
  function drawReview() {
    reviewBox.hidden = !captain || !st.ai;
    if (!reviewBox.hidden && !ctl) { ctl = reviewControls(rv); clear(reviewBox, h("div.row", icon("list-check"), h("b", "AI Options"), ctl.all), ctl); }
  }
  drawReview();
  sources.push(newPaste());
  drawSources();
  const left = state.me.reviews_left;

  // Discard shows once something was entered or a setting changed
  const discardBtn = btn("btn icon sm", "trash-can-arrow-up", null, "Discard inputs and reset settings", discard, { hidden: true });
  function refreshDiscard() {
    discardBtn.hidden = !(JSON.stringify(st) !== initial || sources.some((s) => s.kind === "file" || s.ta.value.trim()) || sources.length !== 1);
  }

  const go = btn("btn solid", "arrow-right", null, "Next", async (e) => {
    const used = sources.filter((s) => s.kind !== "paste" || s.ta.value.trim());
    if (!used.length) { shake(e.currentTarget, sources.map((s) => s.ta).filter(Boolean)); return; }
    if (st.dest === "new" && !st.name.trim()) { shake(e.currentTarget, destBox.querySelector("input")); return; }
    try {
      const got = await parseAll(used, st, captain);
      next(got.rows, { st, review: st.ai && captain && ctl ? ctl : null, ext: got });
    } catch (er) { if (er?.code !== "cancelled") fail(er, { fix: externalFix }); }
  });
  clear(body, h("div.col.importstep",
    h("div.row", { style: { alignItems: "flex-start" } }, h("div.col", { style: { flex: "0 0 160px" } }, drop, pasteBtn, external), h("div.grow", list)),
    h("div.row", dest, destBox),
    order, orderBox,
    aiRow, reviewBox,
    h("div.actions",
      discardBtn,
      captain && left != null ? h("span.pill.sm", { title: `${left} advanced AI calls left today` }, icon("list-check"), " ", left) : null,
      h("span.grow"), go)));
}

/** The steps of an AI parse, in a window that stays until it finishes or is cancelled (a click outside does nothing). */
function progressWindow(onCancel) {
  const steps = [["finding", "Finding AI"], ["generating", "Generating"], ["parsing", "Parsing response"]];
  const list = h("table.steps");
  const info = h("div.col.soft.tried");
  const d = dialog({ class: "progress" }, h("h2", icon("wand-magic-sparkles")), list, info,
    h("div.actions", btn("btn", "xmark", "Cancel", null, () => { onCancel(); d.close(); })));
  d.dataset.sticky = "1";
  const show = (p = {}) => {
    const at = Math.max(0, steps.findIndex(([k]) => k === (p.step || "finding")));
    clear(list, h("tbody", steps.map(([k, t], i) => h("tr.step" + (i < at ? ".done" : i === at ? ".now" : ""),
      h("td.ic", i < at ? icon("check") : i === at ? h("span.pulse.ai") : icon("circle", "regular")), h("td", t),
      h("td", i === at && p.model && k !== "finding" ? h("span.pill.sm.ghost.mono", p.model.replace(/^.*\//, "")) : null)))));
    clear(info, (p.tried || []).map((t) => h("div.row", icon("xmark"), h("span.mono", t.model.replace(/^.*\//, "")), t.key ? h("span", `#${t.key}`) : null, t.why ? h("span", t.why) : null)),
      p.retries_left != null ? h("div", `${p.retries_left} retries left`) : null);
  };
  show();
  return { d, show, close: () => d.open && d.close() };
}

/** AI import with its steps shown: returns the rows, or throws (code "cancelled" if the person stopped it). */
export async function aiImport(text, heavy) {
  let job = null, cancelled = false;
  const win = progressWindow(() => { cancelled = true; if (job) api.post(`/api/import/ai/${job}/cancel`).catch(() => {}); });
  try {
    let r = await api.post("/api/import/ai", { text, heavy });
    while (r.job) {
      job = r.job;
      win.show(r.progress || {});
      if (cancelled) throw Object.assign(new Error("cancelled"), { code: "cancelled" });
      await new Promise((res) => setTimeout(res, 1200));
      if (cancelled) throw Object.assign(new Error("cancelled"), { code: "cancelled" });
      r = await api.get(`/api/import/ai/${r.job}`);
    }
    if (r.budget) state.me.budget = r.budget;
    if (r.reviews_left != null) state.me.reviews_left = r.reviews_left;
    return r.rows;
  } finally { win.close(); }
}

/** Parse every input in order.  Structured files (CSV, TeX, ZIP) and inputs set to skip AI parsing go through the
 *  site's parser (an external AI's reply too, with its suggestions); the rest go through AI (one request per run of
 *  consecutive texts).  Returns {rows, changes, applied, cannot} (changes and applied point at rows). */
async function parseAll(used, st, captain) {
  const out = { rows: [], changes: [], applied: [], cannot: [] };
  let run = [];
  const flush = async () => {
    if (!run.length) return;
    const text = run.join("\n\n");
    run = [];
    out.rows.push(...await aiImport(text, captain));
  };
  for (const s of used) {
    const text = s.kind === "paste" ? s.ta.value : await fileText(s.file);
    if (text != null && !s.skip) { run.push(text); continue; }
    await flush();
    const fd = new FormData();
    fd.append("kind", "auto");
    if (text != null) fd.append("text", text); else { fd.append("text", ""); fd.append("file", s.file, s.file.name); }
    const r = await api.post("/api/import/parse", fd);
    if (r.json_error) message("Couldn't parse", { kind: "bad", extra: jsonErrorBox(r.json_error) });
    const base = out.rows.length;
    out.rows.push(...r.rows);
    for (const c of r.changes || []) out.changes.push({ ...c, row: c.row + base });
    for (const a of r.applied || []) out.applied.push({ ...a, row: a.row + base });
    out.cannot.push(...(r.cannot || []));
  }
  await flush();
  return out;
}

/** An AI chat's JSON that can't be read: line and column, the parser's reason, and the text there. */
function jsonErrorPill(e) {
  return h("span.pill.sm.bad", { title: `${e.why}: ${e.near}` }, icon("triangle-exclamation"), ` JSON ${e.line}:${e.col}`);
}
function jsonErrorBox(e) {
  return h("div.col", h("span", h("b", `JSON ${e.line}:${e.col}`), " ", e.why), h("pre.raw", e.near));
}

const FLAG = { couldnt_parse: "Couldn't parse", removed_chars: "Unsupported character removed", unknown_subject: "Unknown subject", altered: "Text changed" };

function stagingStep(body, ctx, rows, opts) {
  const host = h("div.panel", { style: { borderRadius: "var(--r-lg)", minHeight: "60vh" } });
  clear(body, host);
  const ed = new StagingEditor(host, rows, opts, ctx);
  ed.start();
}

class StagingEditor extends Editor {
  constructor(panel, rows, opts, ctx) {
    super(panel, null, null);
    this.opts = opts; this.ctx = ctx; this.st = opts.st;
    // no packet-order stars here: the order is the destination's business, after the import
    this.p = { id: null, name: "Import", can_edit: true, can_manage: false, review: null, tags: [], contacts: [], ignored: ["no_bonus", "no_tossup", "subject"] };
    let qs = rows.map((r) => this.stage(r));
    // an external AI's reply (the customizable prompt): its suggestions and the changes it made, shown like a review
    const ext = opts.ext || {};
    if ((ext.changes || []).length || (ext.applied || []).length || (ext.cannot || []).length) {
      const sugs = (ext.changes || []).filter((c) => qs[c.row]).map((c, i) => {
        const q = qs[c.row];
        const fields = Object.fromEntries(Object.entries(c.fields || {}).filter(([k]) => k in q));
        return { id: i + 1, qid: q.id, kinds: c.kinds, fields, reason: c.reason, status: "pending",
          before: Object.fromEntries(Object.keys(fields).map((k) => [k, structuredClone(q[k])])) };
      }).filter((x) => Object.keys(x.fields).length);
      const applied = (ext.applied || []).filter((a) => qs[a.row]).map((a) => ({ qid: qs[a.row].id, kinds: a.kinds, reason: a.reason, before: a.before }));
      this.p.review = { id: "staged", status: "done", result: { version: 2, suggestions: sugs, applied, packet: [], refs: {}, originals: {},
        cannot: (ext.cannot || []).map((note) => ({ ref: null, note })), summary: "" } };
    }
    const st = this.st;
    if (st.drop) qs = qs.filter((q) => q.stem.trim() || q.answer.trim());
    if (st.sort) {
      const blank = (type, subject) => { const q = emptyQuestion(type, subject); q._flags = []; q._raw = ""; q._row = {}; q._orig = canon(q); q._checked = null; q.contributors = []; return q; };
      qs = sortQuestions(qs, { seq: st.seq, random: st.random, complete: st.complete, gaps: st.gaps, drop: false }, blank);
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
    q._row = { round: r.round || "", set: r.set || "", level: r.level || "", id: r.id || "", author: r.author || "" };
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
    const raw = FLAG[f] || { needs_ai: "Needs AI", duplicate: "Duplicate", level: "Level differs", set: "Set differs" }[f] || f;
    const text = raw.charAt(0).toUpperCase() + raw.slice(1);   // the AI's own notes sometimes start lowercase
    return h("span.pill.sm." + (f === "couldnt_parse" || f === "duplicate" || f === "altered" ? "bad" : "warn"), text);
  }

  topbar() {
    const st = this.st;
    const needs = this.qs.filter((q) => q._flags.includes("needs_ai")).length;
    this.importBtn = btn("btn solid", "file-import", "Import", "Import", () => this.commit());
    const where = st.dest === "new" ? h("span.pill", icon("plus"), " ", st.name) : st.dest === "round" ? h("span.pill", icon("clone"))
      : h("span.pill", icon("layer-group"), " ", this.targetName || "");
    return h("div.topbar",
      // back to an empty import window (what was staged here is dropped)
      btn("btn icon sm", "trash-can-arrow-up", null, "Discard inputs and reset settings", () => this.ctx.discard()),
      h("span.pill", { title: `${this.qs.length} questions` }, icon("layer-group"), String(this.qs.length)),
      needs ? hint(btn("btn purple", "wand-magic-sparkles", String(needs), "AI parse", () => this.aiParse()), "ai-parse") : null,
      this.pendingIds().length ? btn("btn icon purple" + (this.walk ? " solid" : ""), "forward", String(this.pendingIds().length), "Go through all AI suggestions", () => this.toggleWalk()) : null,
      h("span.grow"), where, this.opts.review ? h("span.pill.sm.review", { title: "AI Options" }, icon("list-check")) : null, this.importBtn);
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

  // suggestions in the import window are decided here, before anything is saved
  async decide(it, accept) {
    const q = this.qs.find((x) => x.id === it.qid);
    if (q && accept) for (const [k, v] of Object.entries(it.fields)) q[k] = structuredClone(v);
    it.status = accept ? "accepted" : "rejected";
    this.drawReview(); this.drawRail(); this.drawCard(); this.topbarRefresh();
    if (this.walk) this.nextPending(true);
  }

  async acceptLike(sg) {
    const key = [...sg.kinds].sort().join(",");
    for (const it of this.rv().result.suggestions.filter((x) => x.status === "pending" && [...x.kinds].sort().join(",") === key)) await this.decide(it, true);
  }

  topbarRefresh() { const t = this.panel.querySelector(".topbar"); if (t) t.replaceWith(this.topbar()); }

  badge(q) {
    const f = this.flags(q);
    if (f.includes("couldnt_parse") || f.includes("duplicate") || f.includes("altered")) return h("span", { style: { color: "var(--red)" }, title: f.join(" ") }, icon("circle-exclamation"));
    if (f.length) return h("span", { style: { color: "var(--amber)" }, title: f.join(" ") }, icon("triangle-exclamation"));
    return h("span", { style: { color: "var(--green)" } }, icon("check"));
  }

  conflictBox(q) {
    const f = this.flags(q);
    return h("div.col", q._row.author ? h("div.row", h("span.pill.sm", { title: "Author" }, icon("pen-nib"), q._row.author)) : null,
      f.length ? h("div.row", f.map((x) => this.flagPill(x))) : null, q._raw ? h("details", h("summary", icon("code")), h("div.raw", q._raw)) : null);
  }

  async deleteSelected() {
    const ids = this.selection();
    this.qs = this.qs.filter((q) => !ids.includes(q.id));
    this.sel.clear();
    this.cur = this.qs[0]?.id || null;
    this.drawRail(); this.drawCard();
  }

  /** Authors named in the import: {name: person id}.  Names that aren't real usernames get one window, all at once:
   *  each becomes an existing person, a new student (the same new username for several names makes one person and one
   *  code; the codes download as a file), or no author.  Returns null if cancelled. */
  async resolveAuthors(names) {
    let found = {};
    try { found = (await api.post("/api/people/lookup", { usernames: names })).found; } catch (e) { fail(e); return null; }
    const unknown = names.filter((n) => !found[n]);
    if (!unknown.length) return found;
    let dir = { people: [] };
    try { dir = await (await import("./app.js")).directory(); } catch { /* no suggestions */ }
    const usernames = (dir.people || []).map((p) => p.username);
    const choice = Object.fromEntries(unknown.map((n) => [n, { mode: "new", name: n.toLowerCase().replace(/[^a-z]/g, "").slice(0, 10) }]));
    const rows = unknown.map((n) => {
      const c = choice[n];
      const inp = h("input.box.mono", { value: c.name, style: { width: "11em" }, oninput: (e) => (c.name = e.target.value.trim().toLowerCase()) });
      c.inp = inp;
      const box = combo(inp, () => (c.mode === "existing" ? usernames : []));
      return h("div.row.nw", h("span.pill.sm", icon("pen-nib"), n),
        seg([{ value: "existing", icon: "user-check", title: "Existing person" }, { value: "new", icon: "user-plus", title: "New person" },
          { value: "none", icon: "xmark", title: "Discard" }], c.mode, (v) => { c.mode = v; box.hidden = v === "none"; }, "sm"), box);
    });
    return new Promise((res) => {
      let done = false;
      const ok = btn("btn solid icon", "check", null, "Confirm", async () => {
        const bad = [];
        for (const n of unknown) {
          const c = choice[n];
          if (c.mode !== "none" && !/^[a-z]{3,10}$/.test(c.name)) bad.push(c.inp);
        }
        if (bad.length) { shake(ok, bad); return; }
        try {
          const lookup = (await api.post("/api/people/lookup", { usernames: unknown.map((n) => choice[n].name) })).found;
          const missing = unknown.filter((n) => choice[n].mode === "existing" && !lookup[choice[n].name]).map((n) => choice[n].inp);
          if (missing.length) { shake(ok, missing); return; }
          // new people, once each (several names may share one new username)
          const fresh = [...new Set(unknown.filter((n) => choice[n].mode === "new" && !lookup[choice[n].name]).map((n) => choice[n].name))];
          let made = [];
          if (fresh.length) made = (await api.post("/api/school/people", { usernames: fresh })).people;
          const ids = { ...lookup, ...Object.fromEntries(made.map((p) => [p.username, p.id])) };
          const out = { ...found };
          for (const n of unknown) if (choice[n].mode !== "none" && ids[choice[n].name]) out[n] = ids[choice[n].name];
          done = true; d.close(); res(out);
          if (made.length) (await import("./people.js")).codesDialog(made);
        } catch (e) { fail(e); }
      });
      const d = dialog({ class: "roomy" }, h("h2", icon("user-pen")), h("div.col", rows),
        h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()), ok));
      d.addEventListener("close", () => { if (!done) res(null); });
    });
  }

  async aiParse() {
    const flagged = this.qs.filter((q) => q._flags.includes("needs_ai"));
    const text = flagged.map((q) => q._raw || q.stem).join("\n\n");
    if (!text.trim()) return;
    clear(this.panel.querySelector(".topbar"), h("span.pill.purple", h("span.pulse")));
    try {
      const me = state.me.person;
      const fresh = (await aiImport(text, me.role === "captain" && !!me.school_id)).map((x) => this.stage(x));
      const first = this.qs.indexOf(flagged[0]);
      this.qs = this.qs.filter((q) => !flagged.includes(q));
      this.qs.splice(Math.max(0, first), 0, ...fresh);
      this.cur = fresh[0]?.id || this.qs[0]?.id;
    } catch (e) { fail(e); }
    this.draw();
  }

  async commit() {
    const st = this.st;
    // a captain's import keeps the authors it names (real people; unknown names are settled first)
    let authors = {};
    const me = state.me.person;
    const named = [...new Set(this.qs.map((q) => q._row.author).filter(Boolean))];
    if (named.length && me.role === "captain" && me.school_id) {
      const got = await this.resolveAuthors(named);
      if (got === null) return;
      authors = got;
    }
    const rows = this.qs.map((q) => ({ q: Object.fromEntries(["type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes", "image", "parts", "dismissed"].map((k) => [k, q[k]])),
      round: q._row.round, set: q._row.set, level: q._row.level, id: q._row.id, author_id: authors[q._row.author] || undefined }));
    if (!rows.length) return;
    this.importBtn.disabled = true;
    const body = st.dest === "round" ? { per_round: true, rows }
      : st.dest === "new" ? { new_packet: { name: st.name.trim(), difficulty: st.difficulty }, rows }
        : { packet_id: st.packet, rows, ...(st.after !== null ? { after: st.after } : {}) };
    try {
      const r = await api.post("/api/import/commit", body);
      toast(`+${r.created}`, "ok");
      // then the packet review with the captain's choices
      if (this.opts.review) {   // one review per packet (per round: one each), while daily calls last
        this.opts.review.remember();
        for (const pid of r.packets) {
          try { await api.post(`/api/packets/${pid}/review`, { settings: this.opts.review.value() }); if (state.me.reviews_left) state.me.reviews_left--; }
          catch (e) { fail(e); break; }
        }
      }
      this.ctx.done();
      this.ctx.d.close();
      if (this.opts.onDone) this.opts.onDone();
      else if (r.packets.length === 1) location.hash = `#/p/${r.packets[0]}`;
      else location.hash = "#/packets?" + Date.now();
    } catch (e) { fail(e); this.importBtn.disabled = false; }
  }
}
