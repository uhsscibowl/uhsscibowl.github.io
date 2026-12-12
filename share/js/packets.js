// The shelf of packet cards (spec §5.1) and the create-packet dialog (§5.9, §6.1).
import { api } from "./api.js";
import { state } from "./app.js";
import { btn, clear, dialog, fail, h, icon, seg, toggle } from "./dom.js";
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

  const exportBtn = btn("btn", "download", null, "Export", async () => {
    const { exportDialog } = await import("./exportdlg.js");
    exportDialog([...picked].map((id) => packets.find((p) => p.id === id)));
  }, { disabled: true });
  const shelf = h("div");
  const chips = h("div.row");

  const draw = () => {
    localStorage.setItem(tabKey, tab);
    const list = groups[tab].filter((p) => (!filters.tag || p.tags.includes(filters.tag)) && (!filters.level || p.level === filters.level));
    const tags = [...new Set(groups[tab].flatMap((p) => p.tags))].sort();
    clear(chips,
      ["HS", "MS"].map((l) => h("button.pill.sm" + (filters.level === l ? ".tu" : ""), { type: "button", onclick: () => { filters.level = filters.level === l ? null : l; draw(); } }, l)),
      tags.map((t) => h("button.pill.sm" + (filters.tag === t ? ".b" : ""), { type: "button", onclick: () => { filters.tag = filters.tag === t ? null : t; draw(); } }, "#" + t)));
    const cards = (ps) => ps.map(card);
    let body;
    if (tab === "published") {
      const seasons = [...new Set(list.map((p) => p.season))].sort().reverse();
      body = seasons.map((s) => [h("div.season", s.replace("-", "–")), h("div.shelf", cards(list.filter((p) => p.season === s)
        .sort((a, b) => (b.published_at || "").localeCompare(a.published_at || ""))))]);
    } else {
      const sorted = list.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
      body = h("div.shelf", tab === "own" && captain ? [addCard(), importCard()] : null, cards(sorted));
    }
    clear(shelf, body);
  };

  const card = (p) => {
    const box = h("input.pick", { type: "checkbox", title: "Select", checked: picked.has(p.id), onclick: (e) => e.stopPropagation(),
      onchange: (e) => { e.target.checked ? picked.add(p.id) : picked.delete(p.id); exportBtn.disabled = !picked.size; } });
    return h("a.card." + p.level.toLowerCase(), { href: `#/p/${p.id}` },
      box,
      p.published_at ? h("span.lock", { title: "Published" }, icon("lock")) : null,
      h("div.name", p.name),
      h("div.soft", { style: { fontSize: ".85rem" } }, p.school_name),
      h("div.meta",
        h("span.pill.sm." + (p.level === "HS" ? "b" : "tu"), p.level),
        p.difficulty ? h("span.pill.sm", p.difficulty) : null,
        p.tags.map((t) => h("span.pill.sm.tint", "#" + t)),
        h("span.grow"),
        h("span.count", { title: "Questions" }, `${p.filled}/${p.count}`)));
  };
  const addCard = () => h("button.card.add", { type: "button", title: "New packet", onclick: () => createDialog() }, icon("plus"));
  const importCard = () => h("button.card.add", { type: "button", title: "Import", onclick: async () => {
    const { importDialog } = await import("./importer.js");
    importDialog({ perRound: true });
  } }, icon("file-import"));

  const tabs = seg([
    me.person.school_id ? { value: "own", icon: "school", label: me.person.school_name || "School", title: "Own school" } : null,
    { value: "shared", icon: "share-nodes", label: "Shared", title: "Shared" },
    { value: "published", icon: "bullhorn", label: "Published", title: "Published" },
  ].filter(Boolean), tab, (v) => { tab = v; filters.tag = null; draw(); });

  clear(panel, h("div.toolbar", tabs, chips, h("span.grow"), exportBtn), shelf);
  draw();
}

export function createDialog() {
  const s = { name: "", level: "HS", difficulty: null, print: false, n: "", mode: "sequence", seq: [...SUBJECTS], pick: new Set(SUBJECTS) };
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
        seg([{ value: "HS", label: "HS" }, { value: "MS", label: "MS" }], "HS", (v) => (s.level = v)),
        seg([{ value: null, label: "–", title: "None" }, ...DIFFS.map((x) => ({ value: x, label: x }))], null, (v) => (s.difficulty = v), "sm"),
        toggle(null, "print", false, (v) => (s.print = v), "Print difficulty")),
      h("div.row", { style: { marginTop: ".5rem" } },
        h("input.box.mono", { type: "number", min: 0, placeholder: "Pairs", style: { width: "7em" }, oninput: (e) => (s.n = e.target.value) }),
        seg([{ value: "sequence", icon: "arrow-right-long", title: "Sequence" }, { value: "random", icon: "shuffle", title: "Random" }], "sequence",
          (v) => { s.mode = v; drawSeq(); })),
      seqBox),
    h("div.actions", err, btn("btn icon", "xmark", null, "Cancel", () => d.close()),
      btn("btn solid", "check", null, "Create", async () => {
        try {
          const subjects = s.mode === "sequence" ? s.seq : [...s.pick];
          const r = await api.post("/api/packets", { name: s.name, level: s.level, difficulty: s.difficulty, print_difficulty: s.print,
            preload: { n: Number(s.n) || 0, mode: s.mode, subjects } });
          d.close();
          location.hash = `#/p/${r.id}`;
        } catch (e) { err.hidden = false; err.textContent = (await import("./dom.js")).errText(e); }
      })));
  drawSeq();
  setTimeout(() => name.focus(), 0);
  return d;
}
