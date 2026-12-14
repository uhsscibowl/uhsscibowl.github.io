// The shelf of packet cards (spec §5.1) and the create-packet dialog (§5.9, §6.1).
import { api } from "./api.js";
import { go, state } from "./app.js";
import { ask, btn, busy, clear, confirm, dialog, download, fail, h, icon, seg, toggle } from "./dom.js";
import { fetchFile } from "./api.js";
import { SHORT, SUBJECTS } from "./text.js";

const DIFFS = ["RR", "Early DE", "Mid DE", "Late DE"];

export async function packetsScreen(panel) {
  const me = state.me;
  const { packets } = await api.get("/api/packets");
  const captain = me.person.role === "captain" && me.person.school_id;
  const tabKey = "share.shelfTab";
  const groups = {
    own: packets.filter((p) => p.own && (p.can_edit || p.can_manage || p.published_at)),
    shared: packets.filter((p) => !p.own && !p.published_at),
    published: packets.filter((p) => p.published_at),
  };
  let tab = localStorage.getItem(tabKey) || (me.person.school_id ? "own" : "shared");
  const picked = new Set();
  const filters = { tag: null, level: null };

  const bulkBar = h("div.row");
  const sel = () => [...picked].map((id) => packets.find((p) => p.id === id));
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
      mine ? btn("btn icon", "hashtag", null, "Tag", async () => { const t = await ask(null, "#"); if (t) return bulk("tag", { tag: t }); }) : null,
      mine && ps.every((p) => !p.published_at) ? btn("btn icon", "trash", null, "Delete", async () => {
        if (await confirm(null, h("div.col", h("div.row", ps.map((p) => h("span.pill.sm", p.name))), h("p", "Export first?"),
          h("div.row", btn("btn", "file-csv", "CSV", "CSV", () => exportNow(ps, "csv")), btn("btn", "file-zipper", "ZIP", "ZIP", () => exportNow(ps, "zip")))), "purple"))
          return bulk("delete");
      }) : null,
      btn("btn icon flat", "xmark", null, "Clear", () => { picked.clear(); draw(); drawBulk(); }),
    ] : null);
  };
  const shelf = h("div");
  const chips = h("div.row");

  const draw = () => {
    localStorage.setItem(tabKey, tab);
    const list = groups[tab].filter((p) => (!filters.tag || p.tags.includes(filters.tag)) && (!filters.level || p.level === filters.level));
    const tags = [...new Set(groups[tab].flatMap((p) => p.tags))].sort();
    clear(chips,
      tab !== "own" ? ["HS", "MS"].map((l) => h("button.pill.sm" + (filters.level === l ? ".tu" : ""), { type: "button", onclick: () => { filters.level = filters.level === l ? null : l; draw(); } }, l)) : null,
      tags.map((t) => h("button.pill.sm" + (filters.tag === t ? ".b" : ""), { type: "button", onclick: () => { filters.tag = filters.tag === t ? null : t; draw(); } }, "#" + t)));
    const cards = (ps) => ps.map((p) => card(p, tab === "published"));
    let body;
    if (tab === "published") {
      const seasons = [...new Set(list.map((p) => p.season))].sort().reverse();
      body = seasons.map((s) => [h("div.season", s.replace("-", "–")), h("div.shelf", cards(list.filter((p) => p.season === s)
        .sort((a, b) => (b.published_at || "").localeCompare(a.published_at || ""))))]);
    } else {
      // the school's Dump packet comes first
      const sorted = list.sort((a, b) => (b.kind === "dump") - (a.kind === "dump") || (b.updated_at || "").localeCompare(a.updated_at || ""));
      body = h("div.shelf", tab === "own" && captain ? [addCard(), importCard()] : null, cards(sorted));
    }
    clear(shelf, body);
  };

  const card = (p, pdf = false) => {
    const box = h("input.pick", { type: "checkbox", title: "Select", checked: picked.has(p.id), onclick: (e) => e.stopPropagation(),
      onchange: (e) => { e.target.checked ? picked.add(p.id) : picked.delete(p.id); drawBulk(); } });
    return h("a.card" + (picked.has(p.id) ? ".picked" : "") + (p.kind === "dump" ? ".dump" : ""), { href: `#/p/${p.id}` },
      p.kind === "dump" ? null : box,
      h("div.name", p.kind === "dump" ? h("span", { title: "Unused questions" }, icon("box-archive")) : null, p.kind === "dump" ? " " : null, p.name),
      h("div.soft", { style: { fontSize: ".85rem" } }, p.school_name),
      h("div.meta",
        p.difficulty ? h("span.pill.sm", p.difficulty) : null,
        p.tags.map((t) => h("span.pill.sm.tint", "#" + t)),
        h("span.grow"),
        // a published packet's PDF was made when it was published, so it downloads right away
        pdf ? h("button.btn.sm", { type: "button", onclick: (e) => { e.preventDefault(); e.stopPropagation(); downloadPdf(e.currentTarget, p); } }, "Download ", icon("file-pdf")) : null,
        p.published_at && !pdf ? h("span.lock", icon("lock")) : null,
        h("span.count", { title: `${p.filled}/${p.count} questions` }, `${p.filled}/${p.count}`)));
  };
  const addCard = () => h("button.card.add", { type: "button", title: "New packet", onclick: () => createDialog() }, icon("plus"));
  const importCard = () => h("button.card.add", { type: "button", title: "Import", onclick: async () => {
    const { importDialog } = await import("./importer.js");
    importDialog({ perRound: true });
  } }, icon("file-import"));

  const tabs = seg([
    me.person.school_id ? { value: "own", icon: "school", label: me.person.school_name || "School", title: "Own school" } : null,
    { value: "shared", icon: "share-nodes", label: "Shared", title: "Edit access shared with you" },
    { value: "published", icon: "bullhorn", label: "Published" },
  ].filter(Boolean), tab, (v) => { tab = v; filters.tag = null; draw(); });

  clear(panel, h("div.toolbar", tabs, chips, h("span.grow"), bulkBar), shelf);
  draw();
}

async function exportNow(ps, format) {
  try { const { blob, name } = await fetchFile("/api/export", { packet_ids: ps.map((p) => p.id), format, csv_mode: "separate" }); download(blob, name); }
  catch (e) { fail(e); }
}

export function createDialog() {
  const s = { name: "", difficulty: null, n: "24", mode: "sequence", seq: [...SUBJECTS], pick: new Set(SUBJECTS) };
  const name = h("input.box", { placeholder: "Name", style: { width: "100%" }, oninput: (e) => (s.name = e.target.value) });
  const seqBox = h("div.row");
  const drawSeq = () => {
    clear(seqBox, s.mode === "sequence"
      ? h("div.strip", { id: "seqstrip" }, s.seq.map((x, i) => h("span.pill", { "data-s": x },
        SHORT[x] || x, h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { s.seq.splice(i, 1); drawSeq(); } }, icon("xmark")))),
        h("select.box", { title: "Add", onchange: (e) => { if (e.target.value) { s.seq.push(e.target.value); drawSeq(); } } },
          h("option", { value: "" }, "+"), SUBJECTS.map((x) => h("option", { value: x }, SHORT[x]))))
      : SUBJECTS.map((x) => h("button.pill" + (s.pick.has(x) ? ".b" : ".ghost"), { type: "button", onclick: () => { s.pick.has(x) ? s.pick.delete(x) : s.pick.add(x); drawSeq(); } }, SHORT[x])));
    const strip = seqBox.querySelector("#seqstrip");
    if (strip && window.Sortable) window.Sortable.create(strip, { draggable: ".pill", onEnd: () => { s.seq = [...strip.querySelectorAll(".pill")].map((p) => p.dataset.s); } });
  };
  const err = h("span.pill.bad", { hidden: true });
  const d = dialog(h("h2", icon("plus"), " ", icon("layer-group")),
    h("div.col",
      name,
      h("div.row",
        seg([{ value: null, label: "–", title: "None" }, ...DIFFS.map((x) => ({ value: x, label: x }))], null, (v) => (s.difficulty = v), "sm")),
      h("div.row", { style: { marginTop: ".5rem" } },
        h("label.row", h("input.box.mono", { type: "number", min: 0, value: "24", title: "Pairs", style: { width: "6em" }, oninput: (e) => (s.n = e.target.value) }), h("span.soft", "Pairs")),
        seg([{ value: "sequence", icon: "arrow-right-long", title: "Sequence" }, { value: "random", icon: "shuffle", title: "Random" }], "sequence",
          (v) => { s.mode = v; drawSeq(); })),
      seqBox),
    h("div.actions", err, btn("btn icon", "xmark", null, "Cancel", () => d.close()),
      btn("btn solid", "check", null, "Create", async () => {
        try {
          const subjects = s.mode === "sequence" ? s.seq : [...s.pick];
          if (!s.name.trim()) { err.hidden = false; err.textContent = "Name needed"; return; }
          const r = await api.post("/api/packets", { name: s.name, difficulty: s.difficulty,
            preload: { n: Number(s.n) || 0, mode: s.mode, subjects } });
          // stay on this window, busy, until the new packet has loaded
          await go(`#/p/${r.id}`);
          d.close();
        } catch (e) { err.hidden = false; err.textContent = (await import("./dom.js")).errText(e); }
      })));
  drawSeq();
  setTimeout(() => name.focus(), 0);
  return d;
}

async function downloadPdf(b, p) {
  await busy(b, (async () => {
    try { const { blob, name } = await fetchFile("/api/export", { packet_ids: [p.id], format: "pdf" }); download(blob, name); } catch (e) { fail(e); }
  })());
}
