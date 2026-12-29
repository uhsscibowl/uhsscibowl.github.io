// Search (spec §7.1): one bar, an ⓘ listing the keys, chips for key values, question cards as results.
import { api, fetchFile } from "./api.js";
import { directory, state } from "./app.js";
import { btn, clear, copyText, debounce, download, fail, h, icon, popover } from "./dom.js";
import { SUBJECTS, previewHTML } from "./text.js";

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
    const vals = (await values(key)).filter((v) => v.replace(/"/g, "").toLowerCase().startsWith(part)).slice(0, 24);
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
  const run0 = async () => {
    const q = inp.value.trim();
    sessionStorage.setItem("share.q", q);
    const mine = ++seq;
    ctl?.abort();
    // a single letter isn't worth a search (slow, and nothing to find)
    if (q.replace(/-?[a-z]+:("[^"]*"|\S*)/gi, "").replace(/\s/g, "").length < 2 && !/[a-z]+:\S/i.test(q)) { clear(out); last = []; csv.disabled = md.disabled = true; return; }
    ctl = new AbortController();
    try {
      const { results } = await api.post("/api/search", { q }, { signal: ctl.signal });
      if (mine !== seq) return;
      last = results;
      csv.disabled = md.disabled = !results.length;
      const words = q.match(/"[^"]+"|\S+/g)?.filter((w) => !/^-|^[a-z]+:/i.test(w)).map((w) => w.replace(/"/g, "")) || [];
      clear(out, results.length ? results.map((r) => result(r, words)) : h("div.searchstate.none", icon("magnifying-glass"), h("div", "No questions match")));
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
  const md = btn("btn icon", "paragraph", null, "Copy Markdown", async () => {
    const { questionMarkdown } = await import("./markdown.js");
    copyText(last.map((r, i) => questionMarkdown(r, i + 1)).join("\n---\n\n"));
  }, { disabled: true });
  clear(panel, h("div.searchbar", info, inp, md, csv), chips, out);
  if (inp.value) run();
  inp.focus();
}

function result(r, words = []) {
  const c = r.check && !r.check.stale ? r.check.verdict : null;
  const badge = c ? h("span.badge." + { Verified: "verified", "Minor Issues": "minor", "Major Issues": "major" }[c], { title: c },
    { Verified: "✓", "Minor Issues": "!", "Major Issues": "!!" }[c]) : h("span.badge", { title: "Unchecked" });
  const body = h("div", { html: previewHTML(r) });
  mark(body, words);
  const box = h("div.result." + (r.type === "TOSS-UP" ? "tu" : "b"),
    h("div.row", h("span.pill.sm." + (r.type === "TOSS-UP" ? "tu" : "b"), r.type === "TOSS-UP" ? "TU" : "B"),
      h("span.pill.sm", r.subject), r.subcategory ? h("span.pill.sm.tint", r.subcategory) : null, badge, h("span.grow"),
      r.author_name ? h("span.pill.sm", icon("pen-nib"), r.author_name) : null,
      h("a.pill.sm", { href: `#/p/${r.packet_id}/q/${r.id}`, title: r.can_edit ? "Edit" : "Open" }, icon(r.can_edit ? "pen" : "eye"), r.packet_name, h("span.soft", `(${r.school_name})`))),
    body,
    // the answer stays hidden until asked for
    h("button.pill.sm.ghost.showans", { type: "button", onclick: (e) => { box.classList.toggle("show"); e.currentTarget.replaceChildren(icon(box.classList.contains("show") ? "eye-slash" : "eye"), " ANSWER"); } },
      icon("eye"), " ANSWER"));
  return box;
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
