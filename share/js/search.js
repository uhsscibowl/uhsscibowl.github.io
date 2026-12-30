// Search (spec §7.1): one bar, an ⓘ listing the keys, chips for key values, question cards as results.
import { api, fetchFile } from "./api.js";
import { directory, state } from "./app.js";
import { btn, clear, debounce, download, fail, h, icon, popover } from "./dom.js";
import { SUBJECTS } from "./text.js";

const KEYS = [["author:", "author:ctimothy"], ["contributor:", "contributor:yrc"], ["sub:", "sub:chemistry"], ["cat:", 'cat:"organic chemistry"'],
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
    let vals = (await values(key)).filter((v) => v.replace(/"/g, "").toLowerCase().startsWith(part)).slice(0, 24);
    // "sub:bio" already finds biology: no need to suggest the rest of the word
    if (key === "sub" && part.length >= 3 && vals.length === 1) vals = [];
    clear(chips, vals.map((v) => h("button.pill.sm", { type: "button", onclick: () => {
      const end = inp.selectionStart ?? inp.value.length;
      const start = end - m[3].length;
      inp.value = inp.value.slice(0, start) + v + " " + inp.value.slice(end);
      inp.focus(); clear(chips); run();
    } }, v)));
  };
  // one search at a time: a newer one stops the older (its answer is never shown); the spinner stays until the newest is in
  let seq = 0, ctl = null;
  const spin = h("div.searchstate.bigspin", icon("spinner"));
  const meta = h("span.row.searchmeta");
  const run0 = async () => {
    const q = inp.value.trim();
    sessionStorage.setItem("share.q", q);
    const mine = ++seq;
    ctl?.abort();
    // a single letter isn't worth a search (slow, and nothing to find)
    if (q.replace(/-?[a-z]+:("[^"]*"|\S*)/gi, "").replace(/\s/g, "").length < 2 && !/[a-z]+:\S/i.test(q)) { clear(out); clear(meta); last = []; csv.disabled = md.disabled = true; return; }
    ctl = new AbortController();
    try {
      const { results } = await api.post("/api/search", { q }, { signal: ctl.signal });
      if (mine !== seq) return;
      last = results;
      csv.disabled = md.disabled = !results.length;
      const words = q.match(/"[^"]+"|\S+/g)?.filter((w) => !/^-|^[a-z]+:/i.test(w)).map((w) => w.replace(/"/g, "")) || [];
      if (!results.length) { clear(meta); clear(out, h("div.searchstate.none", icon("magnifying-glass"), h("div", "No questions match"))); return; }
      const { questionList } = await import("./reader.js");
      const { DEFAULTS } = await import("./settings.js");
      const ql = questionList({ questions: results, settings: { ...DEFAULTS, answers: false, subcategories: true, authors: "usernames", ids: true, tags: true },
        number: (q, i) => i + 1, extra: (r) => [badge(r), h("a.pill.sm", { href: `#/p/${r.packet_id}/q/${r.id}`, title: r.can_edit ? "Edit" : "Open" },
          icon(r.can_edit ? "pen" : "eye"), r.packet_name, h("span.soft", ` (${r.school_name})`))], mark: (el) => mark(el, words) });
      // the count and Answers sit at the right of the search bar (no gap above the results)
      clear(meta, h("span.pill.sm", { title: `${results.length} questions` }, icon("list"), ` ${results.length}`), ql.toggleAll);
      clear(out, ql.list);
    } catch (e) { if (e.name !== "AbortError" && mine === seq) { clear(out); fail(e); } }
  };
  const wait = debounce(run0, 300);
  const run = () => {
    const q = inp.value.trim();
    if (q && !out.contains(spin)) clear(out, spin);
    wait();
  };
  inp.addEventListener("input", () => { suggest(); run(); });
  inp.addEventListener("click", suggest);
  // every format, with the export window's settings, for the results
  const md = btn("btn icon", "download", null, "Export", async () => (await import("./exportdlg.js")).exportDialog([{ id: 0, name: "Search results" }], false, { questions: last }), { disabled: true });
  clear(panel, h("div.searchbar", info, inp, meta, md), chips, out);
  if (inp.value) run();
  inp.focus();
}

function badge(r) {
  const c = r.check && !r.check.stale ? r.check.verdict : null;
  return c ? h("span.badge." + { Verified: "verified", "Minor Issues": "minor", "Major Issues": "major" }[c], { title: c },
    { Verified: "✓", "Minor Issues": "!", "Major Issues": "!!" }[c]) : h("span.badge", { title: "Unchecked" });
}

/** Marks the searched words in a result's text (not inside typeset math). */
function mark(root, words) {
  const ws = words.filter((w) => w.length >= 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!ws.length) return;
  const re = new RegExp(`(${ws.join("|")})`, "gi");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest(".katex") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    if (!re.test(n.data)) continue;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    n.data.split(re).forEach((part, i) => frag.append(i % 2 ? h("mark", part) : part));
    n.replaceWith(frag);
  }
}
