// Generate (#/gen, not in the site's tabs): practice packets drawn from an outside question bank, kept apart from
// Roundshare's own questions.  Filters and a category sequence make a packet for some people (leaving out what each has
// read, if asked); it gets a PDF and a web version.  Read lists record what everyone has read.  See backend gen.py.
import { api, fetchFile } from "./api.js";
import { directory, state } from "./app.js";
import { btn, clear, combo, confirm, dialog, download, fail, h, icon, picker, seg, shake, toast, toggle } from "./dom.js";
import { SHORT, SUBJECTS } from "./text.js";

const STAGES = [["rr", "RR"], ["early", "Early DE"], ["mid", "Mid DE"], ["late", "Late DE"], ["other", "Other"]];
const STYLES = [["SA", "SA"], ["MC", "MC"], ["IDENTIFY", "Identify"], ["ORDER", "Order"]];
const BANKS = [["tournament", "Tournaments"], ["doe", "DOE"], ["practice", "Practice"], ["visual", "Visual"]];
const KEY = "share.gen";   // the last choices, in this browser

export async function genScreen(panel, parts) {
  if (parts[0] === "read" && parts[1]) return readGen(panel, parts[1]);
  clear(panel, h("div.bigspin", icon("spinner")));
  const [meta, dir] = await Promise.all([api.get("/api/gen/meta"), directory()]);
  const me = state.me;
  const saved = JSON.parse(localStorage.getItem(KEY) || "null") || {};
  const st = { count: 25, tu: true, b: true, vb: false, seq: [...SUBJECTS], random: false, banks: ["tournament", "visual"], sets: [],
    subcategories: {}, levels: ["HS"], stages: [], styles: [], ...saved, name: "" };
  const users = [{ id: me.person.id, name: me.person.username, unread: true }];
  const keep = () => localStorage.setItem(KEY, JSON.stringify({ ...st, name: undefined }));

  // ---------------------------------------------------------------- the packet
  const pills = (opts, list, onChange = keep) => h("div.row", opts.map(([v, l]) => h("button.pill.sm" + (list.includes(v) ? ".b" : ".ghost"),
    { type: "button", onclick: (e) => { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); else list.push(v); e.currentTarget.className = "pill sm " + (list.includes(v) ? "b" : "ghost"); onChange(); } }, l)));
  const subBox = h("div.row.gensubs");
  const drawSubs = () => clear(subBox, st.seq.filter((s, i) => st.seq.indexOf(s) === i).map((s) => {
    const have = (meta.subcategories[s] || []).map(([n]) => n);
    if (!have.length) return null;
    const cur = (st.subcategories[s] ||= []);
    return h("div.row.gensub", h("span.pill.sm", SHORT[s] || s), chipList(cur, () => have, keep));
  }));
  const { subjectStrip } = await import("./editor.js");
  const strip = subjectStrip(st.seq, () => { keep(); drawSubs(); });
  const setNames = () => meta.sets.filter((x) => st.banks.includes(x.bank) || (x.bank === "visual" && st.vb)).map((x) => x.name);
  const name = h("input.box", { placeholder: "Name", style: { flex: "1", minWidth: "12em" }, oninput: (e) => (st.name = e.target.value) });
  const count = h("input.box.mono", { type: "number", min: 1, max: 200, value: st.count, title: "Pairs", style: { width: "6em" }, oninput: (e) => { st.count = Number(e.target.value) || 1; keep(); } });
  const userBox = h("div.col");
  const drawUsers = () => clear(userBox, h("div.row", users.map((u, i) => h("span.pill.sm.genuser",
    h("label.row", { title: "Unread only" }, h("input", { type: "checkbox", checked: u.unread, onchange: (e) => (u.unread = e.target.checked) }), icon("user"), u.name),
    h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { users.splice(i, 1); drawUsers(); } }, "×")))),
  picker("+", () => dir.people.filter((p) => !users.some((u) => u.id === p.id)).map((p) => ({ key: p.id, label: p.username, icon: "user" })),
    (o) => { users.push({ id: o.key, name: o.label, unread: true }); drawUsers(); }));
  drawUsers();
  // PDF settings: from a preset, behind the gear
  const { presetRow, presetSettings, presets, settingsControls } = await import("./settings.js");
  const P = await presets();
  let pdf = presetSettings((P.presets || {})[""] ? "school" : "mine", P);
  const pdfBox = h("div.pubpdf", { hidden: true });
  const drawPdf = () => clear(pdfBox, settingsControls(pdf, (k, v) => (pdf[k] = v)), presetRow(P, { start: "mine", get: () => ({ ...pdf }), put: (x) => { pdf = { ...x }; drawPdf(); } }));
  drawPdf();
  const go = btn("btn solid", "wand-magic-sparkles", "Generate", null, async () => {
    if (!st.tu && !st.b && !st.vb) { shake(go, typeRow); return; }
    try {
      const r = await api.post("/api/gen/packets", { name: st.name, users: users.map((u) => ({ id: u.id, unread: u.unread })), settings: pdf,
        params: { count: st.count, types: { tu: st.tu, b: st.b, vb: st.vb }, subjects: [...new Set(st.seq)], order: st.seq, random: st.random,
          banks: st.vb ? [...new Set([...st.banks, "visual"])] : st.banks.filter((b) => b !== "visual"), sets: st.sets, subcategories: st.subcategories,
          levels: st.levels, stages: st.stages, styles: st.styles } });
      toast(`${r.count} questions`, "ok", 1500);
      name.value = ""; st.name = "";
      drawPackets();
    } catch (e) { fail(e); }
  });
  const typeRow = h("div.row",
    toggle("TU", null, st.tu, (v) => { st.tu = v; keep(); }, "Toss-ups"), toggle("B", null, st.b, (v) => { st.b = v; keep(); }, "Bonuses"),
    toggle("VB", null, st.vb, (v) => { st.vb = v; keep(); }, "Visual bonuses"));
  const filters = h("div.col.genfilters",
    h("div.row", h("span.label", "Banks"), pills(BANKS.filter(([v]) => v !== "visual"), st.banks)),
    h("div.row", h("span.label", "Sets"), chipList(st.sets, setNames, keep)),
    h("div.row", h("span.label", "Level"), pills([["HS", "HS"], ["MS", "MS"], ["other", "Other"]], st.levels)),
    h("div.row", h("span.label", "Round"), pills(STAGES, st.stages)),
    h("div.row", h("span.label", "Style"), pills(STYLES, st.styles)),
    subBox);
  drawSubs();
  const genBox = h("section.section.wide", h("h3", icon("wand-magic-sparkles"), "Generate", h("span.grow"), h("span.soft.sm", { title: "Questions" }, `${meta.count || 0}`)),
    h("div.row", name, count, typeRow),
    h("div.row", seg([{ value: false, icon: "arrow-right-long", title: "Sequence" }, { value: true, icon: "shuffle", title: "Random" }], st.random, (v) => { st.random = v; keep(); }, "sm"), strip),
    filters,
    h("div.row", h("span.label", icon("users")), userBox),
    pdfBox,
    h("div.actions", btn("btn icon", "gear", null, "Settings", () => { pdfBox.hidden = !pdfBox.hidden; }), h("span.grow"), go));

  // ---------------------------------------------------------------- generated packets
  const listBox = h("div.shelf");
  const drawPackets = async () => {
    const { packets } = await api.get("/api/gen/packets");
    clear(listBox, packets.length ? packets.map((p) => h("div.card.gencard",
      h("div.name", p.name), h("div.soft", { style: { fontSize: ".85rem" } }, (p.own ? "" : p.owner + " · ") + p.created_at.slice(0, 10)),
      h("div.row", p.users.map((u) => h("span.pill.sm.ghost", u.name))),
      h("div.meta", h("span.count", { title: `${p.count} questions` }, String(p.count)), h("span.grow"),
        h("a.btn.sm.icon", { href: `#/gen/read/${p.id}`, title: "Web version" }, icon("globe")),
        btn("btn sm icon", "file-pdf", null, "PDF", async () => { try { const { blob, name: n } = await fetchFile(`/api/gen/packets/${p.id}/pdf`, {}); download(blob, n); } catch (e) { fail(e); } }),
        p.own ? btn("btn sm icon", "user-plus", null, "Share", () => shareDialog(p, dir, drawPackets)) : null,
        p.own ? btn("btn sm icon", "trash", null, "Delete", async () => {
          const un = h("input", { type: "checkbox" });
          if (!(await confirm([icon("trash"), " ", p.name], h("label.row.check", un, "Mark unread"), "purple"))) return;
          try { await api.del(`/api/gen/packets/${p.id}?unread=${un.checked ? 1 : 0}`); drawPackets(); } catch (e) { fail(e); }
        }) : null))) : h("p.soft", "No questions yet"));
  };

  // ---------------------------------------------------------------- read lists
  const readBox = h("section.section.wide", h("h3", icon("book-open"), "Read"));
  const reads = await readsPanel(meta, dir);
  readBox.append(reads);
  clear(panel, h("div.col.gen", genBox, h("section.section.wide", h("h3", icon("layer-group"), "Packets"), listBox), readBox));
  drawPackets();
}

/** Chips with suggestions (sets, subcategories): `list` is changed in place. */
function chipList(list, all, onChange) {
  const box = h("span.row.chiplist");
  const draw = () => {
    const inp = h("input.box.sm", { placeholder: "+", size: 10 });
    clear(box, list.map((x, i) => h("span.pill.sm.tint", x, h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { list.splice(i, 1); onChange(); draw(); } }, "×"))),
      combo(inp, () => all().filter((x) => !list.includes(x))));
    inp.addEventListener("input", () => {
      const v = inp.value.trim(), hit = all().find((x) => x.toLowerCase() === v.toLowerCase());
      if (hit && !list.includes(hit)) { list.push(hit); onChange(); draw(); box.querySelector("input")?.focus(); }
    });
  };
  draw();
  return box;
}

function shareDialog(p, dir, after) {
  const ids = p.shared.map((x) => x.id);
  const list = h("div.row");
  const draw = () => clear(list, ids.map((id, i) => h("span.pill.sm", dir.people.find((x) => x.id === id)?.username || "?",
    h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { ids.splice(i, 1); draw(); } }, "×"))));
  draw();
  const d = dialog(h("h2", icon("user-plus"), " ", p.name), list,
    picker("+", () => dir.people.filter((x) => !ids.includes(x.id) && x.id !== state.me.person.id).map((x) => ({ key: x.id, label: x.username, icon: "user" })),
      (o) => { ids.push(o.key); draw(); }),
    h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
      btn("btn solid icon", "check", null, "Share", async () => { try { await api.put(`/api/gen/packets/${p.id}`, { shared: ids }); d.close(); after(); } catch (e) { fail(e); } })));
}

/** Read lists: add whole rounds or question IDs (for yourself, anyone, and for captains the school or a group), and see
 *  a person's list addition by addition, removing any of it. */
async function readsPanel(meta, dir) {
  const me = state.me, cap = me.person.role === "captain";
  const box = h("div.col");
  let who = me.person.id;
  const targets = [{ person_id: me.person.id, name: me.person.username }];
  const rounds = [];
  const setInp = h("input.box", { placeholder: "Set", size: 22 });
  const roundBox = h("div.row");
  const drawRounds = () => {
    const s = meta.sets.find((x) => x.name === setInp.value.trim());
    clear(roundBox, s ? s.rounds.map((r) => h("button.pill.sm" + (rounds.some((x) => x.set === s.name && x.round === r.round) ? ".b" : ".ghost"), { type: "button",
      onclick: () => { const i = rounds.findIndex((x) => x.set === s.name && x.round === r.round); if (i >= 0) rounds.splice(i, 1); else rounds.push({ set: s.name, round: r.round }); drawRounds(); drawPicked(); } }, r.round)) : null);
  };
  setInp.addEventListener("input", drawRounds);
  const picked = h("div.row");
  const drawPicked = () => clear(picked, rounds.map((r, i) => h("span.pill.sm.tint", `${r.set} ${r.round}`,
    h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { rounds.splice(i, 1); drawPicked(); drawRounds(); } }, "×"))));
  const ids = h("textarea.box", { rows: 2, placeholder: "Question IDs", style: { width: "100%" } });
  const file = h("input", { type: "file", accept: ".txt,.csv", hidden: true, onchange: async (e) => { const f = e.target.files[0]; if (f) ids.value += (ids.value ? "\n" : "") + (await f.text()); } });
  const tbox = h("div.row");
  const drawTargets = () => clear(tbox, targets.map((t, i) => h("span.pill.sm", icon(t.school_id ? "school" : t.group_id ? "users" : "user"), t.name,
    h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { targets.splice(i, 1); drawTargets(); } }, "×"))),
  picker("+", () => [
    ...(cap ? [{ key: "s", label: me.person.school_name, icon: "school", t: { school_id: me.person.school_id, name: me.person.school_name } },
      ...(dir.groups || []).filter((g) => g.school_id === me.person.school_id).map((g) => ({ key: "g" + g.id, label: g.name, icon: "users", t: { group_id: g.id, name: g.name } }))] : []),
    ...dir.people.map((p) => ({ key: "p" + p.id, label: p.username, icon: "user", t: { person_id: p.id, name: p.username } }))],
  (o) => { targets.push(o.t); drawTargets(); }));
  drawTargets();
  const list = h("div.col");
  const whoSel = h("select.box", { title: "Read", onchange: (e) => { who = Number(e.target.value); drawList(); } },
    dir.people.map((p) => h("option", { value: p.id, selected: p.id === who }, p.username)));
  const drawList = async () => {
    const { batches, count } = await api.get(`/api/gen/reads?person_id=${who}`);
    const del = async (b, body) => { try { await api.del(`/api/gen/reads/${b.id}`, body); drawList(); } catch (e) { fail(e); } };
    clear(list, h("div.soft", { title: `${count} questions` }, icon("book-open"), ` ${count}`), batches.map((b) => {
      const more = h("div.row", { hidden: true }, b.qids.map((q) => h("span.pill.sm.mono", q, h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => del(b, { qids: [q] }) }, "×"))));
      return h("div.genbatch",
        h("div.row", h("b", b.by || "?"), h("span.soft", b.at.slice(0, 10)), b.source.startsWith("packet:") ? icon("wand-magic-sparkles") : null, h("span.grow"),
          btn("btn flat sm icon", "trash", null, "Remove", () => del(b, {}))),
        b.rounds.length ? h("div.row", b.rounds.map((r) => h("span.pill.sm.tint", `${r.set} ${r.round}`,
          h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => del(b, { rounds: [r] }) }, "×")))) : null,
        b.qids.length ? h("button.pill.sm.ghost", { type: "button", title: `${b.qids.length} questions`, onclick: () => (more.hidden = !more.hidden) }, icon("list"), ` ${b.qids.length}`) : null,
        more);
    }));
  };
  clear(box,
    h("div.row", tbox),
    h("div.row", combo(setInp, () => meta.sets.map((s) => s.name)), roundBox), picked,
    h("div.row", ids, btn("btn icon", "upload", null, "Upload", () => file.click()), file),
    h("div.actions", btn("btn solid", "plus", "Add", null, async (e) => {
      const q = ids.value.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
      if (!rounds.length && !q.length) { shake(e.currentTarget, [setInp, ids]); return; }
      try { await api.post("/api/gen/reads", { targets, rounds, qids: q }); rounds.splice(0); ids.value = ""; drawPicked(); drawRounds(); drawList(); toast("Saved", "ok", 1000); }
      catch (er) { fail(er); }
    })),
    h("hr.soft"),
    h("div.row", whoSel), list);
  drawList();
  return box;
}

/** A generated packet's web version: the same page as a published packet's, with each question's set and round. */
async function readGen(panel, id) {
  const p = await api.get(`/api/gen/packets/${id}`);
  const { renderPacket } = await import("./reader.js");
  const imgs = new Map();
  renderPacket(panel, {
    title: p.name, school: p.school_name, questions: p.questions, settings: p.settings, link: `${location.origin}${location.pathname}#/gen/read/${p.id}`,
    imageUrl: (q) => {
      if (!imgs.has(q.image_name)) imgs.set(q.image_name, api.raw("GET", `/api/gen/image/${q.image_name}`).then((r) => r.blob()).then((b) => URL.createObjectURL(b)));
      return imgs.get(q.image_name);
    },
    pdf: async () => { const { blob, name } = await fetchFile(`/api/gen/packets/${p.id}/pdf`, {}); download(blob, name); },
    exporter: () => genExport(p),
    details: (q) => [["ID", q.id], ["Set", q.set_name], ["Round", q.round], ["Number", q.num], ["Category", q.subject], ["Subcategory", q.subcategory],
      ["Level", q.level], ["Stage", (STAGES.find(([k]) => k === q.stage) || [])[1]], ["Difficulty", q.difficulty_d != null ? q.difficulty_d.toFixed(2) : null]],
  });
}

function genExport(p) {
  const fmt = (f, ic, lab, title) => btn("btn sm", ic, lab, title, async () => {
    try {
      const { blob, name } = f === "pdf" ? await fetchFile(`/api/gen/packets/${p.id}/pdf`, {}) : await fetchFile(`/api/gen/packets/${p.id}/export`, { format: f });
      download(blob, name);
    } catch (e) { fail(e); }
  });
  const d = dialog(h("h2", icon("download"), " ", p.name), h("div.row", fmt("pdf", "file-pdf", "PDF", "PDF"), fmt("zip", "file-zipper", "ZIP", "ZIP (Overleaf)"),
    fmt("csv", "file-csv", "CSV", "CSV"), fmt("plaintex", "file-lines", "TeX", "Plain TeX"), fmt("json", "code", "JSON", "JSON")),
  h("div.actions", btn("btn icon", "xmark", null, "Close", () => d.close())));
}
