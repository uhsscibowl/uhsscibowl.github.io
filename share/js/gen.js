// Generate (#/gen, not in the site's tabs): practice packets drawn from an outside question bank, kept apart from
// Roundshare's own questions.  Filters and a category sequence make a packet for some people (leaving out what each has
// read, if asked); it gets a PDF and a web version.  Read lists record what everyone has read.  See backend gen.py.
import { api, fetchFile } from "./api.js";
import { directory, state } from "./app.js";
import { btn, clear, combo, confirm, copyText, dialog, download, dropdown, fail, h, icon, message, picker, shake, toast, toggle } from "./dom.js";
import { SUBJECTS } from "./text.js";

const STAGES = [["rr", "RR"], ["early", "Early DE"], ["mid", "Mid DE"], ["late", "Late DE"], ["other", "Other"]];
const STYLES = [["SA", "SA"], ["MC", "MC"], ["IDENTIFY", "Identify"], ["ORDER", "Order"]];
const BANKS = [["tournament", "Tournaments"], ["doe", "DOE"], ["practice", "Practice"]];   // whole banks, chosen among the sets
const KEY = "share.gen.v3";   // the last choices, in this browser

export async function genScreen(panel, parts) {
  if (parts[0] === "read" && parts[1]) return readGen(panel, parts[1]);
  clear(panel, h("div.bigspin", icon("spinner")));
  const [meta, dir] = await Promise.all([api.get("/api/gen/meta"), directory()]);
  const me = state.me;
  const saved = JSON.parse(localStorage.getItem(KEY) || "null") || {};
  const st = { count: 24, tu: true, b: true, vb: false, subjects: [...SUBJECTS], sets: [],
    subcategories: {}, levels: ["HS"], stages: [], styles: [], ...saved, name: "" };
  const users = [{ id: me.person.id, name: me.person.username, unread: true }];
  const keep = () => localStorage.setItem(KEY, JSON.stringify({ ...st, name: undefined }));

  // ---------------------------------------------------------------- the packet
  const pills = (opts, list, onChange = keep) => h("div.row", opts.map(([v, l]) => h("button.pill.sm" + (list.includes(v) ? ".b" : ".ghost"),
    { type: "button", onclick: (e) => { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); else list.push(v); e.currentTarget.className = "pill sm " + (list.includes(v) ? "b" : "ghost"); onChange(); } }, l)));
  // categories, each on its own line: on or off, and when on its subcategories (none: any)
  const catBox = h("div.gencats");
  const drawCats = () => clear(catBox, SUBJECTS.map((s) => {
    const on = st.subjects.includes(s);
    const have = (meta.subcategories[s] || []).map(([n]) => n);
    return h("div.gencat",
      h("button.pill.sm" + (on ? ".b" : ".ghost"), { type: "button", "aria-pressed": String(on),
        onclick: () => { if (on) st.subjects = st.subjects.filter((x) => x !== s); else st.subjects = SUBJECTS.filter((x) => x === s || st.subjects.includes(x)); keep(); drawCats(); } }, s),
      on && have.length ? chipList((st.subcategories[s] ||= []), () => have, keep) : null);
  }));
  drawCats();
  // the Sets box also takes whole banks (listed first)
  const setNames = () => [...BANKS.map(([, l]) => l), ...meta.sets.filter((x) => x.bank !== "visual" || st.vb).map((x) => x.name).sort((a, b) => a.localeCompare(b))];
  const name = h("input.box", { placeholder: "Name", style: { flex: "1", minWidth: "12em" }, oninput: (e) => (st.name = e.target.value) });
  const count = h("input.box.mono", { type: "number", min: 1, max: 200, value: st.count, title: "Pairs", style: { width: "6em" }, oninput: (e) => { st.count = Number(e.target.value) || 1; keep(); } });
  const userBox = h("div.row.genusers");
  const drawUsers = () => clear(userBox, users.map((u, i) => h("span.pill.sm.genuser",
    h("label.row", { title: "Unread only" }, h("input", { type: "checkbox", checked: u.unread, onchange: (e) => (u.unread = e.target.checked) }), icon("user"), u.name),
    h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { users.splice(i, 1); drawUsers(); } }, "×"))),
  h("div.genpick", picker("+", () => peopleOptions(dir).filter((o) => !users.some((u) => u.id === o.key)),
    (o) => { users.push({ id: o.key, name: o.name, unread: true }); drawUsers(); })));
  drawUsers();
  // PDF settings: from a preset, behind the gear
  const { presetRow, presetSettings, presets, settingsControls } = await import("./settings.js");
  const P = await presets();
  let pdf = presetSettings((P.presets || {})[""] ? "school" : "mine", P);
  const pdfBox = h("div.pubpdf", { hidden: true });
  const drawPdf = () => clear(pdfBox, settingsControls(pdf, (k, v) => (pdf[k] = v)), presetRow(P, { start: "mine", get: () => ({ ...pdf }), put: (x) => { pdf = { ...x }; drawPdf(); } }));
  drawPdf();
  const go = btn("btn solid", null, "Generate", null, async () => {
    if (!st.tu && !st.b && !st.vb) { shake(go, typeRow); return; }
    if (!st.subjects.length) { shake(go, catBox); return; }
    try {
      const subjects = SUBJECTS.filter((x) => st.subjects.includes(x));
      const r = await api.post("/api/gen/packets", { name: st.name, users: users.map((u) => ({ id: u.id, unread: u.unread })), settings: pdf,
        params: { count: st.count, types: { tu: st.tu, b: st.b, vb: st.vb }, subjects, order: subjects, random: true,
          banks: [...BANKS.filter(([, l]) => st.sets.includes(l)).map(([k]) => k), ...(st.vb ? ["visual"] : [])],
          sets: st.sets.filter((x) => !BANKS.some(([, l]) => l === x)),
          subcategories: Object.fromEntries(subjects.map((x) => [x, st.subcategories[x] || []])),
          levels: st.levels, stages: st.stages, styles: st.styles } });
      toast(`${r.count} questions`, "ok", 1500);
      name.value = ""; st.name = "";
      drawPackets();
      reads.refresh();
    } catch (e) { fail(e); }
  });
  const typeRow = h("div.row",
    toggle("TU", null, st.tu, (v) => { st.tu = v; keep(); }, "Toss-ups"), toggle("B", null, st.b, (v) => { st.b = v; keep(); }, "Bonuses"),
    toggle("VB", null, st.vb, (v) => { st.vb = v; keep(); }, "Visual bonuses"));
  const setBox = chipList(st.sets, setNames, keep);
  const line = (label, ...kids) => [h("span.label", label), h("div.genval", ...kids)];
  const genBox = h("section.gensec",
    h("h2.genhead", "Generate", h("span.grow"), h("span.soft.sm", { title: "Questions" }, `${meta.count || 0}`), panel.account || null),
    h("div.row.genmain", name, count, typeRow),
    h("hr.gendiv"),
    h("div.genrows", line("Categories", catBox)),
    h("hr.gendiv"),
    h("div.genrows",
      line("Sets", setBox, btn("btn icon flat sm", "copy", null, "Copy", () => copyText(st.sets.join("; "))),
        btn("btn icon flat sm", "paste", null, "Paste", () => {
          const ta = h("textarea.box", { rows: 8, style: { width: "100%" } });
          const d = dialog(h("h2", icon("paste"), " Sets"), ta, h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
            btn("btn solid icon", "check", null, "Done", (e) => {
              const { got, miss } = setsFrom(ta.value, setNames());
              if (!got.length && ta.value.trim()) { shake(e.currentTarget, ta); return; }   // blank: no sets chosen (every set)
              st.sets.splice(0, st.sets.length, ...got); keep(); setBox.redraw(); d.close();
              if (miss.length) message(`${miss.length} unknown`, { kind: "warn", detail: miss.join("; ") });
            })));
          setTimeout(() => ta.focus(), 0);
        })),
      line("Level", pills([["HS", "HS"], ["MS", "MS"], ["other", "Other"]], st.levels)),
      line("Round", pills(STAGES, st.stages)),
      line("Style", pills(STYLES, st.styles))),
    h("hr.gendiv"),
    h("div.genrows", line(icon("users"), userBox)),
    h("hr.gendiv"),
    pdfBox,
    h("div.genactions", btn("btn icon", "gear", null, "PDF settings", () => { pdfBox.hidden = !pdfBox.hidden; }), h("span.grow"), go));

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
  const readBox = h("section.gensec", h("h2.genhead", icon("book-open"), "Read"));
  const reads = await readsPanel(meta, dir);
  readBox.append(reads);
  clear(panel, h("div.gen", genBox, h("hr.genbig"), h("section.gensec", h("h2.genhead", icon("layer-group"), "Packets"), listBox), h("hr.genbig"), readBox));
  drawPackets();
}

/** People for the pickers: your school's captains, your school, other schools' captains, everyone else.  Option keys are
 *  person ids; labels name the school for other schools ("ctimothy (University)"). */
function peopleOptions(dir) {
  const mine = state.me.person.school_id;
  const school = (p) => dir.schools.find((x) => x.id === p.school_id)?.name;
  const rank = (p) => (p.school_id === mine && mine ? 0 : 2) + (p.role === "captain" ? 0 : 1);
  return [...dir.people].sort((a, b) => rank(a) - rank(b) || String(school(a) || "").localeCompare(String(school(b) || "")) || a.username.localeCompare(b.username))
    .map((p) => ({ key: p.id, name: p.username, icon: p.role === "captain" ? "star" : "user",
      label: p.school_id && p.school_id !== mine && school(p) ? `${p.username} (${school(p)})` : p.username }));
}

/** Question IDs from anything pasted or uploaded: a table's first column (CSV, TSV, a spreadsheet's copy), or every word
 *  of a plain list; quotes and a header are fine (the server keeps only IDs the bank has). */
function idsFrom(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const delim = ["\t", ",", ";", "|"].find((d) => lines.length > 1 && lines.filter((l) => l.includes(d)).length >= lines.length / 2);
  const cells = delim ? lines.map((l) => l.split(delim)[0]) : lines.flatMap((l) => l.split(/[\s,;|]+/));
  return [...new Set(cells.map((x) => x.trim().replace(/^["'\[(]+|["'\])]+$/g, "")).filter((x) => /^[A-Za-z0-9_-]{3,24}$/.test(x)))];
}

/** Sets (and whole banks) from a pasted list: one per line or separated by semicolons; names matched loosely. */
function setsFrom(text, all) {
  const key = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, "");
  const byKey = new Map(all.map((x) => [key(x), x]));
  const got = [], miss = [];
  for (const piece of String(text || "").split(/\r?\n|;/).map((x) => x.trim()).filter(Boolean)) {
    const hit = byKey.get(key(piece));
    if (hit) { got.push(hit); continue; }
    const subs = piece.split(",").map((x) => byKey.get(key(x))).filter(Boolean);   // a comma-separated list
    if (subs.length) got.push(...subs); else miss.push(piece);
  }
  return { got: [...new Set(got)], miss };
}

/** Chips with suggestions (sets, subcategories): `list` is changed in place. */
function chipList(list, all, onChange) {
  const box = h("span.row.chiplist");
  const draw = () => {
    const inp = h("input.box.sm", { placeholder: "+", size: 10 });
    clear(box, list.map((x, i) => h("span.pill.sm.tint", x, h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { list.splice(i, 1); onChange(); draw(); } }, "×"))),
      combo(inp, () => all().filter((x) => !list.includes(x)), Infinity));
    inp.addEventListener("input", () => {
      const v = inp.value.trim(), hit = all().find((x) => x.toLowerCase() === v.toLowerCase());
      if (hit && !list.includes(hit)) { list.push(hit); onChange(); draw(); box.querySelector("input")?.focus(); }
    });
  };
  draw();
  box.redraw = draw;
  return box;
}

function shareDialog(p, dir, after) {
  const ids = p.shared.map((x) => x.id);
  const list = h("div.row");
  const draw = () => clear(list, ids.map((id, i) => h("span.pill.sm", dir.people.find((x) => x.id === id)?.username || "?",
    h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { ids.splice(i, 1); draw(); } }, "×"))));
  draw();
  const d = dialog(h("h2", icon("user-plus"), " ", p.name), list,
    picker("+", () => peopleOptions(dir).filter((o) => !ids.includes(o.key) && o.key !== state.me.person.id),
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
  const file = h("input", { type: "file", hidden: true, onchange: async (e) => { const f = e.target.files[0]; if (f) ids.value += (ids.value ? "\n" : "") + (await f.text()); } });
  const tbox = h("div.row");
  const drawTargets = () => clear(tbox, targets.map((t, i) => h("span.pill.sm", icon(t.school_id ? "school" : t.group_id ? "users" : "user"), t.name,
    h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { targets.splice(i, 1); drawTargets(); } }, "×"))),
  picker("+", () => [
    ...(cap ? [{ key: "s", label: me.person.school_name, icon: "school", t: { school_id: me.person.school_id, name: me.person.school_name } },
      ...(dir.groups || []).filter((g) => g.school_id === me.person.school_id).map((g) => ({ key: "g" + g.id, label: g.name, icon: "users", t: { group_id: g.id, name: g.name } }))] : []),
    ...peopleOptions(dir).map((o) => ({ ...o, key: "p" + o.key, t: { person_id: o.key, name: o.name } }))],
  (o) => { targets.push(o.t); drawTargets(); }));
  drawTargets();
  const list = h("div.col");
  const whoSel = dropdown(() => peopleOptions(dir), who, (o) => { who = o.key; drawList(); }, "Read list");
  const total = h("span.soft.gencount");
  const drawList = async () => {
    const got = await api.get(`/api/gen/reads?person_id=${who}`).catch((e) => { if (e.message !== "demo") fail(e); });
    if (!got) return;   // e.g., the tutorial is open over this page
    const { batches, count } = got;
    const del = async (b, body) => { try { await api.del(`/api/gen/reads/${b.id}`, body); drawList(); } catch (e) { fail(e); } };
    clear(total, h("span", { title: `${count} questions` }, icon("book-open"), ` ${count}`));
    clear(list, batches.map((b) => {
      const more = h("div.row", { hidden: true }, b.qids.map((q) => h("span.pill.sm.mono", q, h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => del(b, { qids: [q] }) }, "×"))));
      return h("div.genbatch",
        h("div.row", h("b", b.by || "?"), h("span.soft", b.at.slice(0, 10)), b.source.startsWith("packet:") ? icon("layer-group") : null, h("span.grow"),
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
    h("div.row.genids", ids, btn("btn icon", "upload", null, "Upload", () => file.click()), file),
    h("div.actions", btn("btn solid", "plus", "Add", null, async (e) => {
      const q = idsFrom(ids.value), addBtn = e.currentTarget;
      if (!rounds.length && !q.length) { shake(addBtn, [setInp, ids]); return; }
      try {
        const r = await api.post("/api/gen/reads", { targets, rounds, qids: q });
        if (q.length && !r.ids && !rounds.length) { shake(addBtn, [ids]); return; }
        rounds.splice(0); ids.value = ""; drawPicked(); drawRounds(); drawList();
        toast(q.length ? `${r.ids} questions` : "Saved", "ok", 1200);
      }
      catch (er) { fail(er); }
    })),
    h("hr.gendiv"),
    h("div.row.genwho", whoSel, total), list);
  drawList();
  box.refresh = drawList;
  return box;
}

/** A generated packet's web version: the same page as a published packet's, with each question's set and round. */
async function readGen(panel, id) {
  const p = await api.get(`/api/gen/packets/${id}`);
  const { renderPacket } = await import("./reader.js");
  const imgs = new Map();
  renderPacket(panel, {
    account: panel.account,
    byline: h("span.row", h("span", icon("user"), " ", p.owner), p.shared.length ? h("span", { title: "Shared" }, icon("user-group"), " ", p.shared.join(", ")) : null),
    title: p.name, questions: p.questions, settings: p.settings, link: `${location.origin}${location.pathname}#/gen/read/${p.id}`,
    imageUrl: (q) => {
      if (!imgs.has(q.image_name)) imgs.set(q.image_name, api.raw("GET", `/api/gen/image/${q.image_name}`).then((r) => r.blob()).then((b) => URL.createObjectURL(b)));
      return imgs.get(q.image_name);
    },
    pdf: async () => { const { blob, name } = await fetchFile(`/api/gen/packets/${p.id}/pdf`, {}); download(blob, name); },
    exporter: () => genExport(p),
    giveBack: p.own && (async (rest) => {
      if (!(await confirm([icon("rotate-left"), " Return rest"], h("p", `${rest.length} questions`), "purple"))) return false;
      try { await api.post(`/api/gen/packets/${p.id}/unread`, { qids: rest }); return true; } catch (e) { fail(e); return false; }
    }),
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
