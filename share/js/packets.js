// The shelf of packet cards (spec §5.1) and the create-packet dialog (§5.9, §6.1).
import { api } from "./api.js";
import { go, state } from "./app.js";
import { ask, btn, busy, clear, closePop, confirm, dialog, download, dropdown, fail, h, icon, popover, seg, shake, tagEditor, toggle, offIcon } from "./dom.js";
import { cache, fetchFile } from "./api.js";
import { offline } from "./offlinestore.js";
const offlineStore = () => offline;
import { SHORT, SUBJECTS } from "./text.js";

const DIFFS = ["RR", "Early DE", "Mid DE", "Late DE"];

export async function packetsScreen(panel) {
  const me = state.me;
  const { packets } = await api.get("/api/packets");
  const captain = me.person.role === "captain" && me.person.school_id;
  const tabKey = "share.shelfTab";
  const groups = {
    // published packets live on the Published tab only
    own: packets.filter((p) => p.own && !p.published_at && (p.can_edit || p.can_manage)),
    shared: packets.filter((p) => !p.own && !p.published_at),
    published: packets.filter((p) => p.published_at && !p.official),   // official ones have their own tab
    official: [],
  };
  let tab = localStorage.getItem(tabKey) || (me.person.school_id ? "own" : "shared");
  const picked = new Set();
  const filters = { tag: null, level: null };
  // the shelf's order: last edited by anyone, last edited by you, or last opened by you
  let order = localStorage.getItem("share.shelfOrder") || "edited";

  const bulkBar = h("div.row");
  // a picked packet hidden by a filter is left out of what the buttons do, and comes back when the filter goes
  let visible = new Set();
  const sel = () => [...picked].filter((id) => visible.has(id)).map((id) => packets.find((p) => p.id === id));
  const selectAll = () => { for (const id of visible) if (!["dump", "deleted"].includes(packets.find((p) => p.id === id)?.kind)) picked.add(id); draw(); drawBulk(); };
  const bulk = async (action, extra = {}) => {
    try { await api.post("/api/packets/bulk", { ids: [...picked], action, ...extra }); picked.clear(); return packetsScreen(panel); }
    catch (e) { fail(e); }
  };
  const drawBulk = () => {
    const ps = sel();
    const mine = ps.length && ps.every((p) => p.can_manage);
    clear(bulkBar, ps.length ? [
      h("span.pill.sm", icon("check"), String(ps.length)),
      btn("btn icon", "download", null, "Export", async () => (await import("./exportdlg.js")).exportDialog(ps)),
      mine && ps.some((p) => !p.published_at) ? btn("btn icon", "bullhorn", null, "Publish", async () => {
        const box = h("div.col"), todo = ps.filter((p) => !p.published_at);
        const ready = import("./exportdlg.js").then((m) => m.fillProblems(box, todo));
        if (await confirm(null, h("div.col", h("div.row", todo.map((p) => h("span.pill.sm", p.name))), box), "solid", ready)) return bulk("publish");
      }) : null,
      mine && ps.some((p) => p.published_at) ? btn("btn icon", "lock-open", null, "Unpublish", async () => {
        if (await confirm("Unpublish to allow editing?")) return bulk("unpublish");
      }) : null,
      mine ? btn("btn icon", "hashtag", null, "Tags", (e) => tagPop(e.currentTarget, ps)) : null,
      mine && ps.every((p) => !p.published_at) ? btn("btn icon", "trash", null, "Delete", async () => {
        if (await confirm(null, h("div.col", h("div.row", ps.map((p) => h("span.pill.sm", p.name))), h("p", "Export first?"),
          h("div.row", btn("btn", "file-csv", "CSV", "CSV", () => exportNow(ps, "csv")), btn("btn", "file-zipper", "ZIP", "ZIP", () => exportNow(ps, "zip")))), "purple"))
          return bulk("delete");
      }) : null,
      btn("btn icon flat", "xmark", null, "Clear", () => { picked.clear(); draw(); drawBulk(); }),
    ] : visible.size ? btn("btn icon flat", "check-double", null, "Select all (Ctrl+A)", selectAll) : null);
  };
  // tags of several packets at once: each tag one of them has (× takes it off all), and the same box as a packet's own
  const tagPop = async (anchor, ps) => {
    let all = [];
    try { all = (await api.get("/api/tags")).tags; } catch { /* offline: no suggestions */ }
    const have = [...new Set(ps.flatMap((p) => p.tags))].sort();
    const send = async (action, tag) => {
      try {
        await api.post("/api/packets/bulk", { ids: ps.map((p) => p.id), action, tag });
        for (const p of ps) p.tags = action === "tag" ? [...new Set([...p.tags, tag])].sort() : p.tags.filter((t) => t !== tag);
        draw();
      } catch (e) { fail(e); }
    };
    const ed = tagEditor(have, () => all, { onAdd: (t) => send("tag", t), onRemove: (t) => send("untag", t) });
    popover(anchor, ed);
    setTimeout(() => ed.focus(), 0);
  };
  const shelf = h("div");
  const chips = h("div.row");

  const draw = () => {
    localStorage.setItem(tabKey, tab);
    const list = groups[tab].filter((p) => (!filters.tag || p.tags.includes(filters.tag)) && (!filters.level || p.level === filters.level));
    visible = new Set(list.map((p) => p.id));
    drawBulk();
    const tags = [...new Set(groups[tab].flatMap((p) => p.tags))].sort();
    clear(chips,
      tab !== "own" ? ["HS", "MS"].map((l) => h("button.pill.sm" + (filters.level === l ? ".tu" : ""), { type: "button", onclick: () => { filters.level = filters.level === l ? null : l; draw(); } }, l)) : null,
      tags.map((t) => h("button.pill.sm" + (filters.tag === t ? ".b" : ""), { type: "button", onclick: () => { filters.tag = filters.tag === t ? null : t; draw(); } }, "#" + t)),
      // the chosen tag's settings (captains): rename it everywhere, and its PDF preset
      filters.tag && captain ? btn("btn icon sm", "gear", null, "Settings", () => tagDialog(filters.tag, () => packetsScreen(panel))) : null);
    const cards = (ps) => ps.map((p) => card(p, tab === "published"));
    let body, loading = null;
    orderSeg.hidden = tab === "published" || tab === "official";
    chips.hidden = bulkBar.hidden = tab === "official";   // filters and orders are for the other tabs
    // packets grouped by time (Today, This week, ... then school years); a group with nothing in it isn't shown
    const byTime = (ps, when) => {
      const out = [];
      for (const p of ps) {
        const g = timeGroup(when(p));
        if (!out.length || out[out.length - 1].label !== g) out.push({ label: g, ps: [] });
        out[out.length - 1].ps.push(p);
      }
      return out;
    };
    if (tab === "official") {
      body = h("div.officialbox", h("div.bigspin", icon("spinner")));
      loading = officialView(body, () => draw());
    } else if (tab === "published") {
      // newest first, grouped by when they were published
      const pub = (p) => p.published_at || null;
      const sorted = [...list].sort((a, b) => (pub(b) || "").localeCompare(pub(a) || ""));
      body = byTime(sorted, pub).map((g) => [h("div.season", g.label), h("div.shelf", cards(g.ps))]);
    } else {
      // first the things that are always there: new packet, import, offline packets, the Dump and Deleted packets
      const first = tab === (me.person.school_id ? "own" : "shared");
      const heaps = list.filter((p) => p.kind === "dump" || p.kind === "deleted").sort((a, b) => (a.kind === "dump" ? -1 : 1));
      const rest = list.filter((p) => !p.kind);
      const special = [tab === "own" ? [addCard(), captain ? importCard() : null] : null, first ? offlineCards() : null, cards(heaps)].flat(3).filter(Boolean);
      const when = (p) => (order === "viewed" ? p.viewed_at : order === "mine" ? p.edited_at : p.updated_at) || null;
      rest.sort((a, b) => (when(b) || "").localeCompare(when(a) || "") || (b.updated_at || "").localeCompare(a.updated_at || ""));
      body = [special.length ? h("div.shelf", special) : null,
        byTime(rest, when).map((g) => [h("div.season", g.label), h("div.shelf", cards(g.ps))])];
    }
    clear(shelf, body);
    return loading;
  };

  const card = (p, pdf = false) => {
    const box = h("input.pick", { type: "checkbox", title: "Select", checked: picked.has(p.id), onclick: (e) => e.stopPropagation(),
      onchange: (e) => { e.target.checked ? picked.add(p.id) : picked.delete(p.id); e.target.closest(".card")?.classList.toggle("picked", e.target.checked); drawBulk(); } });
    const heap = p.kind === "dump" || p.kind === "deleted";
    return h("a.card" + (picked.has(p.id) ? ".picked" : "") + (heap ? ".dump" : "") + (p.official ? ".official" : ""), { href: `#/p/${p.id}` },
      heap ? null : box,
      h("div.name", p.kind === "dump" ? h("span", { title: "Unused questions" }, icon("box-archive")) : p.kind === "deleted" ? icon("trash-can") : null, heap ? " " : null,
        // on your school's own tab nothing says its name (an official packet's own name starts with it)
        tab === "own" && p.official && p.name.startsWith(p.school_name + " ") ? p.name.slice(p.school_name.length + 1) : p.name),
      p.official || tab !== "own" ? h("div.row.soft", { style: { fontSize: ".85rem" } },
        p.official ? h("span.pill.sm.official", icon("award"), p.official_number ? `#${p.official_number}` : "") : null, tab !== "own" ? p.school_name : null) : null,
      h("div.meta",
        p.difficulty ? h("span.pill.sm", p.difficulty) : null,
        p.tags.map((t) => h("span.pill.sm.tint", "#" + t)),
        h("span.grow"),
        // a published packet's PDF was made when it was published, so it downloads right away
        pdf ? h("button.btn.sm.icon", { type: "button", title: "Download PDF", onclick: (e) => { e.preventDefault(); e.stopPropagation(); downloadPdf(e.currentTarget, p); } }, icon("file-pdf")) : null,
        p.published_at ? h("button.btn.sm.icon", { type: "button", title: "Discord", onclick: async (e) => { e.preventDefault(); e.stopPropagation(); (await import("./discord.js")).discuss(p.id); } }, icon("discord")) : null,
        pdf ? h("a.btn.sm.icon", { href: `#/read/${p.id}`, title: "Web version", onclick: (e) => e.stopPropagation() }, icon("globe")) : null,
        p.published_at && !pdf ? h("span.lock", icon("lock")) : null,
        h("span.count", { title: `${p.filled} written/${p.count} total` }, `${p.filled}/${p.count}`)));
  };
  const addCard = () => h("button.card.add", { type: "button", title: "New packet", onclick: () => createDialog() }, icon("plus"));
  const offlineCards = () => [
    // a new offline packet only without internet (online, a real packet is better)
    !cache.offline ? null : h("button.card.add.offline", { type: "button", title: "Offline packet", onclick: () => createDialog({ offline: true }) }, icon("plus"), " ", offIcon()),
    ...offlineStore().list().map((p) => h("a.card.offline", { href: `#/p/${p.id}` },
      h("div.name", offIcon(), " ", p.name),
      h("div.meta", h("span.grow"), h("span.count", { title: `${p.questions.filter((q) => q.stem.trim()).length} written/${p.questions.length} total` },
        `${p.questions.filter((q) => q.stem.trim()).length}/${p.questions.length}`)))),
  ];
  const importCard = () => h("button.card.add", { type: "button", title: "Import", onclick: async () => {
    const { importDialog } = await import("./importer.js");
    importDialog({ perRound: true });
  } }, icon("file-import"));

  const tabs = seg([
    { value: "official", icon: "award", label: "Official" },
    me.person.school_id ? { value: "own", icon: "school", label: me.person.school_name || "School", title: "Own school" } : null,
    { value: "shared", icon: "share-nodes", label: "Shared", title: "Edit access shared with you" },
    { value: "published", icon: "bullhorn", label: "Published" },
  ].filter(Boolean), tab, (v) => { tab = v; filters.tag = null; draw(); }, "iconic");   // on a phone only the chosen one has words

  const orderSeg = seg([{ value: "edited", icon: "clock-rotate-left", title: "Most recently edited" },
    { value: "mine", icon: "user-pen", title: "Most recently edited by you" },
    { value: "viewed", icon: "eye", title: "Most recently viewed by you" }], order,
  (v) => { order = v; localStorage.setItem("share.shelfOrder", v); draw(); }, "sm");
  clear(panel, h("div.toolbar", tabs, chips, h("span.grow"), bulkBar, orderSeg), shelf);
  const first = draw();
  // Ctrl+A picks every packet shown (not while typing)
  const keys = (e) => {
    if (!panel.isConnected) { document.removeEventListener("keydown", keys); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && !e.target.closest("input, textarea, [contenteditable]") && !document.querySelector("dialog[open]")) {
      e.preventDefault(); selectAll();
    }
  };
  document.addEventListener("keydown", keys);
  await first;
}

/** The Official tab: seasons (newest first) and their roundshare dates as nested accordions, each date's official
 *  packets alphabetically with their question counts and whether they are released to your whole school (a captain's
 *  click on the mark releases it, to the school or some of it); a red pill counts the ones not yet released. */
async function officialView(box, redraw) {
  const me = state.me, cap = me.person.role === "captain" && me.person.school_id;
  let r;
  try { r = await api.get("/api/official"); } catch (e) { clear(box); fail(e); return; }
  const today = new Date().toISOString().slice(0, 10);
  const us = (iso) => { const [y, m, d] = iso.split("-"); return `${+m}/${+d}/${y.slice(2)}`; };
  const seasonName = (start) => { const [y, m] = start.split("-").map(Number); const a = m >= 7 ? y : y - 1; return `${a}–${String(a + 1).slice(2)}`; };
  const left = (ps) => ps.filter((p) => !p.released).length;
  const redPill = (n) => (n ? h("span.pill.sm.bad", { title: `${n} unreleased` }, String(n)) : null);
  const mark = (p) => {
    // your own packet: how many schools have released it to their people; a click lists every school
    if (p.releases) {
      const n = p.releases.filter((s) => s.released).length;
      return h("button.omark.rel" + (n ? ".on" : ""), { type: "button", title: "Released by", onclick: (e) => popover(e.currentTarget, h("table.reltable", h("tbody",
        p.releases.map((s) => h("tr", h("td", h("span.omark" + (s.released ? ".on" : s.partial ? ".partial" : ""), icon(s.released || s.partial ? "circle-check" : "circle"))), h("td", s.name)))))) },
      icon("circle-check"), h("span", String(n)));
    }
    const ic = icon(p.released ? "circle-check" : "circle");
    if (!cap || p.mine) return h("span.omark" + (p.released ? ".on" : ""), ic);
    return h("button.omark" + (p.released ? ".on" : "") + (p.partial ? ".partial" : ""), { type: "button", title: "Release",
      onclick: () => releaseQuick(p, () => officialView(box, redraw)) }, ic);
  };
  const tool = (ic, title, fn) => h("button.omark.dc", { type: "button", title, onclick: fn }, icon(ic));
  const row = (p) => h("tr" + (p.unpublished ? ".off" : ""),
    h("td", p.can_open ? h("a", { href: `#/p/${p.id}` }, p.label) : h("span.soft", icon("lock"), " ", p.label, p.unpublished ? " (unpublished)" : "")),
    // what a published card has: the web version, the PDF, every export
    h("td.tools", p.can_open ? [h("a.omark.dc", { href: `#/read/${p.id}`, title: "Web version" }, icon("globe")),
      tool("file-pdf", "Download PDF", (e) => downloadPdf(e.currentTarget, p)),
      tool("download", "Export", async () => (await import("./exportdlg.js")).exportDialog([{ id: p.id, name: p.label, published_at: true, snapshot: p.snapshot }], false, { published: true }))] : null),
    h("td.num", { title: `${p.count} questions` }, String(p.count)),
    h("td.mk", p.can_open ? h("button.omark.dc", { type: "button", title: "Discord", onclick: async () => (await import("./discord.js")).discuss(p.id) }, icon("discord")) : null),
    h("td.mk", mark(p)));
  const seasons = r.seasons.map((se, si) => {
    const all = se.dates.flatMap((d) => d.packets);
    return h("details.oseason", { open: si === 0 },
      h("summary", h("b", seasonName(se.start)), redPill(left(all))),
      se.dates.filter((d) => d.packets.length).map((d) => h("details.odate", { open: d.packets.length > 0 && (d.date <= r.next || d.date <= today) && si === 0 },
        h("summary", h("span", us(d.date)), h("span.soft", ` #${d.number}`), redPill(left(d.packets))),
        h("table.otable", h("tbody", d.packets.map(row))))));
  });
  clear(box, seasons);
}

/** A captain releases another school's official packet to their whole school, or to some groups or people of it. */
async function releaseQuick(p, after) {
  const me = state.me;
  const { directory } = await import("./app.js");
  const dir = await directory();
  const mine = me.person.school_id;
  let whole = true;
  const chosen = [];
  const pills = h("div.row.wrap");
  const drawPills = () => clear(pills, chosen.map((e, i) => h("span.pill.sm", icon(e.group_id ? "users" : "user"), e.name,
    h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { chosen.splice(i, 1); drawPills(); } }, "×"))));
  const { picker } = await import("./dom.js");
  const pick = picker("+", () => [
    ...(dir.groups || []).filter((g) => g.school_id === mine).map((g) => ({ key: "g" + g.id, label: g.name, icon: "users", e: { group_id: g.id, name: g.name } })),
    ...dir.people.filter((x) => x.school_id === mine && x.id !== me.person.id).map((x) => ({ key: "p" + x.id, label: x.username, icon: "user", e: { person_id: x.id, name: x.username } })),
  ].filter((o) => !chosen.some((c) => (c.group_id && c.group_id === o.e.group_id) || (c.person_id && c.person_id === o.e.person_id))), (o) => { chosen.push(o.e); drawPills(); });
  const sub = h("div.col", { hidden: true }, pills, pick);
  const d = dialog(h("h2", icon("share-from-square"), " ", p.label),
    seg([{ value: true, icon: "school", label: me.person.school_name || "School" }, { value: false, icon: "user-check", label: "Chosen" }], true,
      (v) => { whole = v; sub.hidden = v; }),
    h("div", { style: { marginTop: "10px" } }, sub),
    h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
      btn("btn solid icon", "check", null, "Release", async (e) => {
        const entries = whole ? [{ school_id: mine }] : chosen;
        if (!entries.length) { shake(e.currentTarget, pick); return; }
        try { await api.put(`/api/packets/${p.id}/release`, { entries }); d.close(); after(); } catch (er) { fail(er); }
      })));
}

/** A tag's settings: its name (renamed everywhere, merging into a tag that already has the new name, after asking) and
 *  the school's PDF preset for packets with it. */
async function tagDialog(tag, reload) {
  const { presets, presetSettings, settingsControls } = await import("./settings.js");
  const P = await presets(true);
  let all = [];
  try { all = (await api.get("/api/tags")).tags; } catch { /* none */ }
  const name = h("input.box", { value: tag, style: { flex: "1" } });
  const st = presetSettings("#" + tag, P);
  const keep = async () => {
    try { const r = await api.put("/api/presets", { tag, settings: st }); P.presets[tag.toLowerCase()] = r.settings; savedLater(); } catch (e) { fail(e); }
  };
  const d = dialog({ class: "wide" }, h("div.row", h("h2", { style: { margin: 0 } }, icon("hashtag"), " ", tag), h("span.grow"),
    btn("btn icon flat", "xmark", null, "Close", () => d.close())),
  h("div.row", { style: { margin: "8px 0 12px" } }, name, btn("btn", "pen", "Rename", null, async (e) => {
    const nu = name.value.trim().replace(/^#/, "");
    if (!nu || nu === tag) { shake(e.currentTarget, name); return; }
    const other = all.find((t) => t.toLowerCase() === nu.toLowerCase() && t.toLowerCase() !== tag.toLowerCase());
    if (other && !(await confirm(null, h("div.row", h("span.pill.tint", "#" + tag), icon("code-merge"), h("span.pill.tint", "#" + other))))) return;   // merging: asked first
    try { await api.put("/api/tags/rename", { old: tag, new: nu }); d.close(); reload(); } catch (er) { fail(er); }
  })),
  h("div.pubpdf", settingsControls(st, () => keep())));
}

/** Today, This week, This month, This year, then the school year ("2024–25"); never: "–". */
function timeGroup(iso) {
  if (!iso) return "–";
  const d = new Date(iso), n = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const days = (day(n) - day(d)) / 86400000;
  if (days < 1) return "Today";
  if (days <= n.getDay()) return "This week";   // since Sunday
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth()) return "This month";
  if (d.getFullYear() === n.getFullYear()) return "This year";
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}–${String(y + 1).slice(2)}`;
}

async function exportNow(ps, format) {
  try { const { blob, name } = await fetchFile("/api/export", { packet_ids: ps.map((p) => p.id), format, csv_mode: "separate" }); download(blob, name); }
  catch (e) { fail(e); }
}

/** New packets: one row per packet (name and difficulty), shared tags, and how to fill them: a subject sequence,
 *  random subjects (each packet drawn on its own), or, when duplicating a packet, its own layout.
 *  `from`: the packet being duplicated (its name, difficulty, tags and layout are the defaults). */
export function createDialog({ from = null, offline = false } = {}) {
  // offline: the same window makes offline packets (this browser only; no tags, nothing sent to the server)
  const cap = state.me?.person?.role === "captain";   // tags are for captains (students' packets get them from a captain)
  const s = { n: "24", mode: from ? "copy" : "sequence", seq: [...SUBJECTS], pick: new Set(SUBJECTS), tags: [...(from?.tags || [])] };
  const rows = [{ name: from ? `${from.name} (2)` : "", difficulty: from?.difficulty ?? null }];
  const rowBox = h("div.col");
  // official: every packet made here gets the same roundshare date; the name is then the school, the row's detail in
  // parentheses (optional) and the date
  const off = { on: false, date: null, dates: [] };
  const drawRows = () => clear(rowBox, rows.map((r, i) => h("div.row.nw",
    off.on ? h("span.soft", state.me.person.school_name, " (") : null,
    h("input.box", { placeholder: off.on ? "…" : "Name", value: r.name, style: { flex: "1", minWidth: off.on ? "6em" : "12em" }, oninput: (e) => (r.name = e.target.value) }),
    off.on ? h("span.soft", ")") : null,
    seg(DIFFS.map((x) => ({ value: x, label: x })), r.difficulty, (v) => (r.difficulty = v), "sm", { none: true, title: "Set difficulty" }),
    rows.length > 1 ? btn("btn flat sm icon", "xmark", null, "Remove", () => { rows.splice(i, 1); drawRows(); }) : null)));
  const addRow = btn("btn sm", "plus", "Add packet", null, () => {
    const last = rows[rows.length - 1];
    rows.push({ name: "", difficulty: last?.difficulty ?? null });
    drawRows();
    rowBox.querySelectorAll("input")[rows.length - 1]?.focus();
  });
  // tags: the same box as a packet's own (existing ones offered as you type, Enter adds a new one)
  let allTags = [];
  api.get("/api/tags").then((r) => { allTags = (r.tags || []).map((t) => t.name || t); }).catch(() => {});
  const tagBox = tagEditor(s.tags, () => allTags);
  const seqBox = h("div.row");
  const drawSeq = () => {
    pairs.hidden = s.mode === "copy";
    clear(seqBox, s.mode === "copy" ? null : s.mode === "sequence"
      ? h("div.strip", { id: "seqstrip" }, s.seq.map((x, i) => h("span.pill", { "data-s": x },
        SHORT[x] || x, h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { s.seq.splice(i, 1); drawSeq(); } }, icon("xmark")))),
        h("select.box", { title: "Add", onchange: (e) => { if (e.target.value) { s.seq.push(e.target.value); drawSeq(); } } },
          h("option", { value: "" }, "+"), SUBJECTS.map((x) => h("option", { value: x }, SHORT[x]))))
      : SUBJECTS.map((x) => h("button.pill" + (s.pick.has(x) ? ".b" : ".ghost"), { type: "button", onclick: () => { s.pick.has(x) ? s.pick.delete(x) : s.pick.add(x); drawSeq(); } }, SHORT[x])));
    const strip = seqBox.querySelector("#seqstrip");
    if (strip && window.Sortable) window.Sortable.create(strip, { draggable: ".pill", onEnd: () => { s.seq = [...strip.querySelectorAll(".pill")].map((p) => p.dataset.s); } });
  };
  const pairs = h("label.row", h("input.box.mono", { type: "number", min: 0, value: "24", title: "Pairs", style: { width: "6em" }, oninput: (e) => (s.n = e.target.value) }), h("span.soft", "Pairs"));
  const modes = [from ? { value: "copy", icon: "clone", title: "Same layout" } : null,
    { value: "sequence", icon: "arrow-right-long", title: "Sequence" }, { value: "random", icon: "shuffle", title: "Random" }].filter(Boolean);
  const create = btn("btn solid", "check", null, "Create", async (e) => {
    const empty = off.on ? [] : [...rowBox.querySelectorAll("input")].filter((x, i) => !rows[i].name.trim());
    if (empty.length) { shake(e.currentTarget, empty); return; }
    const subjects = s.mode === "sequence" ? s.seq : [...s.pick];
    if (offline) {
      const made = rows.map((r) => offlineStore().create(r.name, { difficulty: r.difficulty, n: Number(s.n) || 0, mode: s.mode, subjects }));
      d.close();
      location.hash = made.length === 1 ? `#/p/${made[0].id}` : "#/packets?" + Date.now();
      return;
    }
    const made = [];
    try {
      for (const r of rows) {
        // official: made under a passing name, then named by the template
        const name = off.on ? `official ${Date.now()} ${made.length}` : r.name.trim();
        const res = s.mode === "copy"
          ? await api.post(`/api/packets/${from.id}/template`, { name, difficulty: r.difficulty })
          : await api.post("/api/packets", { name, difficulty: r.difficulty, preload: { n: Number(s.n) || 0, mode: s.mode, subjects } });
        made.push(res.id);
        if (off.on) await api.put(`/api/packets/${res.id}/official`, { official: true, date: off.date, detail: r.name.trim() });
        if ((s.tags.length || from) && cap) await api.put(`/api/packets/${res.id}/tags`, { tags: s.tags });
      }
      // stay on this window, busy, until the new packet (or the shelf) has loaded
      await go(made.length === 1 ? `#/p/${made[0]}` : "#/packets?" + Date.now());
      d.close();
    } catch (er) { fail(er); if (made.length) { d.close(); go("#/packets?" + Date.now()); } }
  });
  const offBox = h("span.row", { hidden: true });
  const offSw = offline || !cap ? null : toggle("Official", "award", false, async (v) => {
    off.on = v;
    if (v && !off.dates.length) {
      try {
        const r = await api.get("/api/official");
        off.date = r.next;
        off.dates = r.seasons.slice().reverse().flatMap((se) => {
          const all = [];
          for (let dd = new Date(se.start + "T12:00:00Z"); dd.toISOString().slice(0, 10) <= se.end; dd.setUTCDate(dd.getUTCDate() + 14)) all.push(dd.toISOString().slice(0, 10));
          return all.map((x, i) => ({ key: x, label: `${+x.slice(5, 7)}/${+x.slice(8)}/${x.slice(0, 4)} (#${i + 1})` }));
        });
      } catch (er) { fail(er); }
      clear(offBox, dropdown(() => off.dates, off.date, (o) => (off.date = o.key), "Date"));
    }
    offBox.hidden = !v;
    drawRows();
  });
  const d = dialog({ class: "roomy" }, h("h2", icon(from ? "clone" : "plus"), offline ? [" ", offIcon()] : null),
    offSw ? h("div.row", offSw, offBox) : null,
    h("div.col", rowBox, h("div.row", addRow), offline || !cap ? null : tagBox,
      h("div.row", { style: { marginTop: ".5rem" } }, pairs, seg(modes, s.mode, (v) => { s.mode = v; drawSeq(); })),
      seqBox),
    h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()), create));
  drawRows(); drawSeq();
  setTimeout(() => rowBox.querySelector("input")?.focus(), 0);
  return d;
}

async function downloadPdf(b, p) {
  await busy(b, (async () => {
    try { const { blob, name } = await fetchFile("/api/export", { packet_ids: [p.id], format: "pdf" }); download(blob, name); } catch (e) { fail(e); }
  })());
}
