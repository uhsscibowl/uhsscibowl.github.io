// The web version of a published packet (#/read/<id>): the same packet as its PDF, with its customizations, as an
// accessible page: real text to select and copy, a copy button and details per question, answers that show or hide
// (all at once, or one by one), the PDF download and the export window.  Signed-in people who can see the packet only.
import { api, fetchFile, imageURL } from "./api.js";
import { btn, clear, copyText, dialog, download, fail, h, icon } from "./dom.js";
import { DEFAULTS } from "./settings.js";
import { questionMarkdown, searchGoogle } from "./markdown.js";
import { LETTERS, composeAnswer, numbers, renderText, singlePart } from "./text.js";

export async function readerScreen(panel, [id]) {
  const p = await api.get(`/api/packets/${id}`);
  renderPacket(panel, {
    account: panel.account,
    official: p.official ? { number: p.official_number } : null,
    title: p.name, school: p.school_name, level: p.level, difficulty: p.difficulty, tags: p.tags, date: p.first_published_at || p.published_at,
    contacts: p.contacts, questions: p.questions.filter((q) => q.stem.trim() || q.kind === "VISUAL"), settings: { ...DEFAULTS, ...(p.pdf_settings || {}) },
    link: readLink(p.id),
    discuss: p.id,
    packet: p.id,
    pdf: async () => { const { blob, name } = await fetchFile("/api/export", { packet_ids: [p.id], format: "pdf" }); download(blob, name); },
    exporter: async () => (await import("./exportdlg.js")).exportDialog([p], false, { published: true }),
    details: (q) => [["ID", q.id], ["Category", q.subject], ["Subcategory", q.subcategory], ["Author", q.author?.name],
      ["Contributors", (q.contributors || []).map((c) => c.name).join(", ")], ["Check", q.check?.verdict], ["Round", q.check?.difficulty],
      ["Neg-bait", q.check?.neg_bait != null ? String(q.check.neg_bait) : null]],
  });
}

/** The page's own address for a packet's web version (anyone who can see the packet can open it). */
export function readLink(id) { return `${location.origin}${location.pathname}#/read/${id}`; }

/** Questions as the web version shows them (colored boxes, copy, Search Google, details, answers to show or hide):
 *  returns {list, toggleAll, draw}.  Used by the web version and by search.  `o`: questions, settings, and optional
 *  details(q), giveBack(ids), imageUrl(q), number(q, i) (default: the packet's numbering), extra(q) (more in the title line),
 *  mark(el) (after each question is drawn, e.g. search marks its words). */
export function questionList(o) {
  const s = o.settings || DEFAULTS;
  let all = s.answers === true;   // answers under each question show at first; hidden or "at the end": hidden
  const shown = new Map();
  const colors = s.greyscale ? ["#444444", "#444444"] : ["#" + (s.color1 || DEFAULTS.color1), "#" + (s.color2 || DEFAULTS.color2)];
  const list = h("div.rd-list", { style: { "--c1": colors[0], "--c2": colors[1] } });
  const toggleAll = btn("btn", "key", null, "Answers", () => { all = !all; shown.clear(); draw(); });
  const draw = () => {
    toggleAll.classList.toggle("solid", all);
    const nums = numbers(o.questions);
    clear(list, o.questions.map((q, i) => question(q, o.number ? o.number(q, i) : nums[i], i)));
  };
  const question = (q, n, i) => {
    const tu = q.type === "TOSS-UP", one = singlePart(q);
    const open = shown.has(q.id) ? shown.get(q.id) : all;
    const head = h("div.rd-head",
      h("b", `${q.kind === "VISUAL" ? "VISUAL BONUS" : q.type} ${n}`), h("span", " · ", q.subject),
      s.subcategories && q.subcategory ? h("span.soft", ` (${q.subcategory})`) : null,
      h("span.soft", " · ", h("i", fmtName(one || q))),
      h("span.grow"),
      o.extra ? o.extra(q) : null,
      s.authors === "usernames" && (q.author?.name || q.author_name) ? h("span.soft.sm", q.author?.name || q.author_name) : null,
      s.authors === "initials" && q.author ? h("span.soft.sm", q.author.initials || q.author_initials || "NA") : null,
      s.ids ? h("span.soft.sm.mono", q.id) : null,
      copyBtn(() => questionMarkdown(q, n)),
      btn("btn icon flat sm", "google", null, "Search Google", () => searchGoogle(q)),
      o.details ? btn("btn icon flat sm", "circle-info", null, "Details", () => infoDialog(q, o.details(q))) : null,
      o.giveBack ? btn("btn icon flat sm", "rotate-left", null, "Return rest", async () => {
        const rest = o.questions.slice(i).map((x) => x.id);
        if (await o.giveBack(rest)) { o.questions = o.questions.slice(0, i); draw(); }
      }) : null);
    const body = h("div.rd-body", { html: q.kind === "VISUAL" && !one ? renderText(q.stem) : "" });
    if (q.kind === "VISUAL") {
      const img = h("img.rd-img", { alt: "" });
      if (o.imageUrl) o.imageUrl(q).then((u) => (img.src = u)).catch(() => {});
      else if (q.image) imageURL(q.image).then((u) => (img.src = u)).catch(() => {});
      body.append(img);
      if (one) body.append(part(one));
      else for (const p of q.parts) body.append(h("div.rd-part", h("b", `${p.label}) `), h("i", fmtName(p), " "), part(p)));
    } else body.append(part(q));
    // the answer sits in the dashed box: a click shows or hides it
    const ans = h("button.rd-ans" + (open ? ".open" : ""), { type: "button", "aria-label": "Answer", onclick: () => { shown.set(q.id, !open); draw(); } },
      open ? answers(q) : h("span.soft", icon("eye"), " ANSWER"));
    const el = h("article.rd-q", { style: { "--acc": tu ? colors[0] : colors[1] } }, head, body, ans);
    o.mark?.(body);
    return el;
  };
  const part = (x) => {
    const el = h("div", { html: renderText(x.stem) });
    if (x.kind === "MC") el.append(h("div.rd-choices", x.options.map((c, i) => h("div", { html: `<b>${LETTERS[i]})</b> ${renderText(c)}` }))));
    if (x.kind === "IDENTIFY" || x.kind === "ORDER") el.append(h("ol.rd-items", x.options.map((c) => h("li", { html: renderText(c) }))));
    return el;
  };
  const answers = (q) => {
    const xs = q.kind === "VISUAL" ? (singlePart(q) ? [["", singlePart(q)]] : q.parts.map((p) => [p.label + ") ", p])) : [["", q]];
    return h("div.col", xs.map(([lab, x]) => h("div",
      h("div", { html: `<b>ANSWER:</b> ${lab}${renderText(composeAnswer(x) || "–")}` }),
      x.accept?.length ? h("div.sm", { html: `<b>ACCEPT:</b> ${x.accept.map(renderText).join("; ")}` }) : null,
      x.reject?.length ? h("div.sm", { html: `<b>DO NOT ACCEPT:</b> ${x.reject.map(renderText).join("; ")}` }) : null)),
    q.notes ? h("div.sm.soft", { html: `<b>NOTE:</b> ${renderText(q.notes)}` }) : null);
  };
  draw();
  return { list, toggleAll, draw, colors };
}

/** A packet as a page: `o` gives its title line, questions, PDF settings (colors, answers, IDs, authors, subcategories)
 *  and what the PDF and export buttons and each question's details do.  Also used for generated packets. */
export function renderPacket(panel, o) {
  const s = o.settings || DEFAULTS;
  const { list, toggleAll, colors } = questionList(o);
  const pdfBtn = o.pdf ? btn("btn", "file-pdf", "PDF", "Download PDF", () => o.pdf()) : null;
  const sub = o.byline || [o.school, o.level, s.difficulty ? o.difficulty : null, o.date && s.date ? o.date.slice(0, 10) : null].filter(Boolean).join(" · ");
  clear(panel, h("div.rd", { style: { "--c1": colors[0], "--c2": colors[1] } },
    // one row: home, the packet's buttons, and who is signed in
    h("div.row.rd-tools", h("a.btn.icon", { href: "#/", title: "Home" }, icon("house")), toggleAll,
      o.link ? btn("btn icon", "link", null, "Copy link", () => copyText(o.link)) : null,
      pdfBtn,
      o.exporter ? btn("btn icon", "download", null, "Export", () => o.exporter()) : null,
      o.discuss ? h("button.btn.icon", { type: "button", title: "Discord", onclick: async () => (await import("./discord.js")).discuss(o.discuss) }, icon("discord")) : null,
      // the packet itself (in the editor)
      o.packet ? h("a.btn.icon", { href: `#/p/${o.packet}`, title: "Open packet" }, icon("layer-group")) : null,
      h("span.grow"), o.account || null),
    // the title line stays at the top while the questions scroll
    h("header.rd-title",
      o.official ? h("span.pill.sm.official", icon("award"), o.official.number ? `#${o.official.number}` : "") : null, h("h1", o.title),
      sub ? h("span.soft", sub) : null,
      s.discord && o.contacts?.length ? h("span.soft.sm", h("span", { title: "Discord" }, icon("discord")), " ", o.contacts.join(", ")) : null,
      s.tags && o.tags?.length ? o.tags.map((t) => h("span.pill.sm.tint", "#" + t)) : null),
    s.toptext ? h("div.soft.rd-info", s.toptext) : null,
    list));
  printAs = pdfBtn ? () => pdfBtn.click() : null;
}

// Ctrl+P on a web version downloads its PDF instead of printing the page
let printAs = null;
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "p" || !printAs || !document.querySelector(".rd")) return;
  e.preventDefault();
  printAs();
}, true);

/** Copy without a message: the icon turns into a check for a moment. */
function copyBtn(text) {
  const b = h("button.btn.icon.flat.sm", { type: "button", title: "Copy", "aria-label": "Copy" }, icon("copy"));
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(text()); } catch { return copyText(text()); }
    clear(b, icon("check"));
    clearTimeout(b._t);
    b._t = setTimeout(() => clear(b, icon("copy")), 1500);
  };
  return b;
}

const fmtName = (x) => ({ MC: "Multiple Choice", VISUAL: "Visual Bonus" }[x.kind] || "Short Answer");

/** The whole question as text, for the copy button. */
function plainQuestion(q, n) {
  const strip = (t) => String(t || "");
  const lines = [`${q.kind === "VISUAL" ? "VISUAL BONUS" : q.type} ${n} — ${q.subject} — ${fmtName(singlePart(q) || q)}`];
  const one = (x, lab = "") => {
    lines.push(lab + strip(x.stem));
    if (x.kind === "MC") x.options.forEach((c, i) => lines.push(`${LETTERS[i]}) ${strip(c)}`));
    if (x.kind === "IDENTIFY" || x.kind === "ORDER") x.options.forEach((c, i) => lines.push(`${i + 1}) ${strip(c)}`));
    lines.push(`ANSWER: ${lab}${strip(composeAnswer(x))}`);
    if (x.accept?.length) lines.push(`ACCEPT: ${x.accept.join("; ")}`);
    if (x.reject?.length) lines.push(`DO NOT ACCEPT: ${x.reject.join("; ")}`);
  };
  if (q.kind === "VISUAL" && !singlePart(q)) { lines.push(strip(q.stem)); q.parts.forEach((p) => one(p, `${p.label}) `)); }
  else one(singlePart(q) || q);
  if (q.notes) lines.push(`NOTE: ${q.notes}`);
  return lines.join("\n");
}

function infoDialog(q, rows) {
  const d = dialog(h("div.row", h("h2", { style: { margin: 0 } }, icon("circle-info")), h("span.grow"), btn("btn icon flat", "xmark", null, "Close", () => d.close())),
    h("table.grid.kvtable", h("tbody", rows.filter(([, v]) => v != null && v !== "").map(([k, v]) => h("tr", h("td.soft", k), h("td", String(v)))))));
}
