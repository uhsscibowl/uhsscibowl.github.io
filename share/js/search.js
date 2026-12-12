// Search (spec §7.1): one bar, an ⓘ listing the keys, chips for key values, question cards as results.
import { api, fetchFile } from "./api.js";
import { directory, state } from "./app.js";
import { btn, clear, debounce, download, fail, h, icon, popover } from "./dom.js";
import { SUBJECTS, previewHTML } from "./text.js";

const KEYS = [["author:", "author:timothy"], ["contributor:", "contributor:yanru"], ["sub:", "sub:chem"], ["cat:", 'cat:"organic chemistry"'],
  ["type:", "type:tu"], ["kind:", "kind:mc"], ["packet:", 'packet:"Dec 3"'], ["school:", "school:hunter"], ["tag:", "tag:practice"],
  ["season:", "season:2026-27"], ["level:", "level:ms"], ["check:", "check:verified"], ["published:", "published:yes"]];

export async function searchScreen(panel) {
  const inp = h("input.box", { placeholder: "Search", value: sessionStorage.getItem("share.q") || "", "aria-label": "Search" });
  const chips = h("div.keychips");
  const out = h("div.results");
  const info = btn("btn icon flat", "circle-info", null, "Keys", (e) => popover(e.currentTarget, h("table.grid.keys", KEYS.map(([k, ex]) =>
    h("tr", { style: { cursor: "pointer" }, onclick: () => { inp.value = (inp.value + " " + k).trim(); inp.focus(); suggest(); } }, h("td", k), h("td.mono.soft", ex))))));
  let last = [];
  const csv = btn("btn icon", "file-csv", null, "Results CSV", async () => {
    try { const { blob, name } = await fetchFile("/api/export/questions", { ids: last.map((r) => r.id) }); download(blob, name); } catch (e) { fail(e); }
  }, { disabled: true });

  const values = async (key) => {
    const dir = await directory();
    const tags = key === "tag" ? (await api.get("/api/tags")).tags : [];
    return {
      sub: SUBJECTS.map((s) => s.split(" ")[0].toLowerCase()),
      cat: [...new Set(Object.values(state.me.subcategories || {}).flat())].map((c) => (c.includes(" ") ? `"${c.toLowerCase()}"` : c.toLowerCase())), type: ["tu", "b"], kind: ["sa", "mc", "identify", "order", "visual"],
      check: ["verified", "minor", "major", "none"], level: ["hs", "ms"], published: ["yes", "no"],
      school: dir.schools.map((s) => (s.name.includes(" ") ? `"${s.name}"` : s.name)),
      author: dir.people.map((p) => p.username), contributor: dir.people.map((p) => p.username),
      tag: tags.map((t) => (t.includes(" ") ? `"${t}"` : t)), season: [state.me.season],
    }[key] || [];
  };
  const suggest = async () => {
    const m = inp.value.slice(0, inp.selectionStart ?? inp.value.length).match(/(-?)([a-z]+):("?[^"\s]*)$/i);
    if (!m) { clear(chips); return; }
    const key = m[2].toLowerCase(), part = m[3].replace(/^"/, "").toLowerCase();
    const vals = (await values(key)).filter((v) => v.replace(/"/g, "").toLowerCase().startsWith(part)).slice(0, 24);
    clear(chips, vals.map((v) => h("button.pill.sm", { type: "button", onclick: () => {
      const end = inp.selectionStart ?? inp.value.length;
      const start = end - m[3].length;
      inp.value = inp.value.slice(0, start) + v + " " + inp.value.slice(end);
      inp.focus(); clear(chips); run();
    } }, v)));
  };
  const run = debounce(async () => {
    const q = inp.value.trim();
    sessionStorage.setItem("share.q", q);
    if (!q) { clear(out); last = []; csv.disabled = true; return; }
    try {
      const { results } = await api.post("/api/search", { q });
      last = results;
      csv.disabled = !results.length;
      clear(out, results.length ? results.map(result) : h("span.soft", "∅"));
    } catch (e) { fail(e); }
  }, 300);
  inp.addEventListener("input", () => { suggest(); run(); });
  inp.addEventListener("click", suggest);
  clear(panel, h("div.searchbar", info, inp, csv), chips, out);
  if (inp.value) run();
  inp.focus();
}

function result(r) {
  const c = r.check && !r.check.stale ? r.check.verdict : null;
  const badge = c ? h("span.badge." + { Verified: "verified", "Minor Issues": "minor", "Major Issues": "major" }[c], { title: c },
    { Verified: "✓", "Minor Issues": "!", "Major Issues": "!!" }[c]) : h("span.badge", { title: "Unchecked" });
  return h("div.result." + (r.type === "TOSS-UP" ? "tu" : "b"),
    h("div.row", h("span.pill.sm." + (r.type === "TOSS-UP" ? "tu" : "b"), r.type === "TOSS-UP" ? "TU" : "B"),
      h("span.pill.sm", r.subject), r.subcategory ? h("span.pill.sm.tint", r.subcategory) : null, badge, h("span.grow"),
      r.author_name ? h("span.pill.sm", icon("pen-nib"), r.author_name) : null,
      h("a.pill.sm", { href: `#/p/${r.packet_id}/q/${r.id}`, title: r.can_edit ? "Edit" : "Open" }, icon(r.can_edit ? "pen" : "eye"), r.packet_name, h("span.soft", "· " + r.school_name))),
    h("div", { html: previewHTML(r) }));
}
