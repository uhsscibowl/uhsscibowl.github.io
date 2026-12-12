// House style in the browser: character conversion (§4.6), answers, numbering and pairing (§6.3),
// local checks (§5.7) and rendering with KaTeX.

export const SUBJECTS = ["Biology", "Chemistry", "Earth and Space", "Physics", "Mathematics", "Energy"];
export const SHORT = { Biology: "Bio", Chemistry: "Chem", "Earth and Space": "ESS", Physics: "Phys", Mathematics: "Math", Energy: "Energy" };
export const UPPER_SHORT = { Biology: "BIO", Chemistry: "CHEM", "Earth and Space": "ESS", Physics: "PHYS", Mathematics: "MATH", Energy: "ENERGY" };
export const LETTERS = ["W", "X", "Y", "Z"];
export const KINDS = ["SA", "MC", "IDENTIFY", "ORDER", "VISUAL"];

// ---------------------------------------------------------------- §4.6 characters
const PLAIN = { "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u2013": "-", "\u2014": "--",
  "\u2026": "...", "\u00a0": " ", "\u2009": " ", "\u202f": " ", "\u2212": "-", "\r": "" };
const MATHC = { "\u00d7": "\\times", "\u00b1": "\\pm", "\u2264": "\\le", "\u2265": "\\ge", "\u2260": "\\ne", "\u2192": "\\rightarrow",
  "\u00b0": "^\\circ", "\u00b2": "^2", "\u00b3": "^3", "\u221a": "\\sqrt{}", "\u00b5": "\\mu", "\u00b7": "\\cdot", "\u2248": "\\approx", "\u221e": "\\infty" };
const greekLower = "αβγδεζηθικλμνξοπρστυφχψωςϕϑϵ";
const greekLowerCmd = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi o pi rho sigma tau upsilon phi chi psi omega varsigma phi vartheta epsilon".split(" ");
[...greekLower].forEach((c, i) => (MATHC[c] = greekLowerCmd[i] === "o" ? "o" : "\\" + greekLowerCmd[i]));
"ΓΔΘΛΞΠΣΥΦΨΩ".split("").forEach((c, i) => (MATHC[c] = "\\" + "Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega".split(" ")[i]));
const GREEK_LATIN = Object.fromEntries([..."ΑΒΕΖΗΙΚΜΝΟΡΤΧ"].map((c, i) => [c, "ABEZHIKMNOPTX"[i]]));

const allowed = (ch) => { const o = ch.codePointAt(0); return ch === "\n" || ch === "\t" || (o >= 0x20 && o <= 0x7e) || (o >= 0xc0 && o <= 0x17f); };

/** Returns {text, removed}. */
export function convertText(s) {
  if (!s) return { text: s || "", removed: 0 };
  let out = "", removed = 0, inMath = false;
  const chars = [...s];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "\\" && i + 1 < chars.length) { out += ch + chars[++i]; continue; }
    if (ch === "$") { inMath = !inMath; out += ch; }
    else if (ch in PLAIN) out += PLAIN[ch];
    else if (ch in GREEK_LATIN) out += GREEK_LATIN[ch];
    else if (ch in MATHC) {
      let cmd = MATHC[ch];
      const nxt = chars[i + 1] || "";
      if (/[a-zA-Z]$/.test(cmd) && inMath && /[A-Za-z0-9]/.test(nxt)) cmd += " ";
      out += inMath ? cmd : "$" + cmd + "$";
    } else if (allowed(ch)) out += ch;
    else removed++;
  }
  return { text: out, removed };
}

// ---------------------------------------------------------------- answers
export const MATH = /((?<!\\)\$.*?(?<!\\)\$)/s;
export const splitMath = (s) => (s || "").split(MATH);
export const isMath = (p) => p.length > 1 && p.startsWith("$") && p.endsWith("$") && MATH.test(p);
export function upperKeepMath(s) { return splitMath(s).map((p) => (isMath(p) ? p : p.toUpperCase())).join(""); }

export function mcAuto(q) {
  const i = LETTERS.indexOf(q.answer);
  if (i < 0) return "";
  return `${q.answer}) ${upperKeepMath(q.options[i] || "")}`;
}
export function composeAnswer(q) {
  if (q.kind === "MC") return (q.answer_text || "").trim() || mcAuto(q);
  return q.answer || "";
}

// ---------------------------------------------------------------- numbering and pairing (§6.3)
export function numbers(qs) {
  let n = 0;
  return qs.map((q) => { if (q.type === "TOSS-UP") n++; return Math.max(n, 1); });
}
const subj = (s) => UPPER_SHORT[s] || (s || "").toUpperCase();
export const label = (q, n) => `${q.type} ${n} ${subj(q.subject)}`;

/** Warnings shown as amber lines between rail rows: {index of the lower row: text}. */
export function railWarnings(qs) {
  const nums = numbers(qs), out = {};
  const put = (i, t) => (out[i] = out[i] ? out[i] + "\n" + t : t);
  qs.forEach((q, i) => {
    const nx = qs[i + 1];
    if (q.type === "TOSS-UP" && (!nx || nx.type === "TOSS-UP")) put(i + 1, `${label(q, nums[i])} → ${nx ? label(nx, nums[i + 1]) : "∎"}`);
    if (q.type === "BONUS" && (i === 0 || qs[i - 1].type === "BONUS")) put(i, `${i ? label(qs[i - 1], nums[i - 1]) + " → " : "∎ → "}${label(q, nums[i])}`);
    if (q.type === "TOSS-UP" && nx && nx.type === "BONUS" && nx.subject !== q.subject) put(i + 1, `${label(q, nums[i])} → ${label(nx, nums[i + 1])}`);
  });
  return out;
}

// ---------------------------------------------------------------- canonical content
export const FIELDS = ["type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes", "image", "parts"];
export const CHECK_FIELDS = ["type", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "parts", "image"];
const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
export const canon = (q, fields = FIELDS) => JSON.stringify(sortKeys(Object.fromEntries(fields.map((f) => [f, q[f] ?? null]))));
export function hasContent(q) {
  return !!(q.stem.trim() || q.answer.trim() || q.options.some((o) => o.trim()) || q.image ||
    q.parts.some((p) => p.stem.trim() || p.answer.trim() || p.options.some((o) => o.trim())));
}

// ---------------------------------------------------------------- local checks (§5.7)
const ELEMENTS = new Set(("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr " +
  "Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm").split(" "));
const NOT_FORMULAS = new Set(["SN1", "SN2", "E1", "E2", "CO1", "NO1"]);
const FORMULA = /(?<![\w$\\{])((?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*){2,}|[A-Z][a-z]?\d*(?=\^?\d*[+-](?![\w])))(\^?\d*[+-])?(?![\w}])/g;
const UNITS = [["m/s\\^?2", "meters per second squared"], ["m/s", "meters per second"], ["kg", "kilograms"], ["mL", "milliliters"],
  ["L", "liters"], ["atm", "atmospheres"], ["\\$\\^\\\\circ\\$C", "degrees Celsius"], ["K", "kelvin"], ["J", "joules"], ["N", "newtons"]];
const COUNT = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const LABEL_BEFORE = /(figure|fig\.|vitamin|point|panel|part|type|choice|statement|option|group|blood|hepatitis|column|row|plan|grade|class)\s*$/i;
const LABEL_AFTER = /^(-|\s?orbital|\s?wave|\s?horizon|\s?band|\s?type|\s?ray|\s?group)/i;
const GUIDE_NEEDED = /\\int|\\sum|\\lim|\||\b[a-zA-Z]\s*'?\s*\(|\\hat|\\binom|\\(sin|cos|tan|sec|csc|cot|log|ln)\s*\^|\\(sin|cos|tan|log|ln)\s*\(?[^)$]*[+\-*/^]/;

function eachText(s, fn) { // call fn(text, offset) for every non-math segment
  let off = 0;
  for (const p of splitMath(s)) { if (!isMath(p)) fn(p, off); off += p.length; }
}

export function formulas(s) {
  const out = [];
  eachText(s, (t, off) => {
    for (const m of t.matchAll(FORMULA)) {
      const body = m[1], charge = m[2] || "";
      const syms = body.match(/[A-Z][a-z]?/g) || [];
      if (!/\d/.test(body + charge) && !charge) continue;
      if (!syms.every((x) => ELEMENTS.has(x)) || NOT_FORMULAS.has(body)) continue;
      if (syms.length < 2 && !charge) continue;
      out.push([off + m.index, off + m.index + m[0].length]);
    }
  });
  return out;
}

function unitHits(s) {
  const out = [];
  eachText(s, (t, off) => {
    for (const [pat, word] of UNITS) {
      const re = new RegExp(`(?<![\\w.])(\\d[\\d,]*(?:\\.\\d+)?)\\s?(${pat})(?![\\w/])`, "g");
      for (const m of t.matchAll(re)) out.push({ at: [off + m.index, off + m.index + m[0].length], num: m[1], word });
    }
  });
  return out;
}

function bareVariables(s) {
  const out = [];
  eachText(s, (t, off) => {
    for (const m of t.matchAll(/(?<![\w'\\/-])([B-HJ-Zb-z])(?![\w'/-])/g)) {
      const before = t.slice(0, m.index), after = t.slice(m.index + 1);
      if (LABEL_BEFORE.test(before) || LABEL_AFTER.test(after)) continue;
      if (/\(read:[^)]*$/.test(before)) continue;
      out.push([off + m.index, off + m.index + 1]);
    }
  });
  return out;
}

function guidesNeeded(s) {
  const out = [];
  let off = 0;
  const parts = splitMath(s);
  parts.forEach((p, i) => {
    if (isMath(p) && GUIDE_NEEDED.test(p) && !/^\s*\(read:/.test(parts[i + 1] || "")) out.push([off, off + p.length]);
    off += p.length;
  });
  return out;
}

const lowerOutsideMath = (s) => {
  let bad = false;
  eachText(s, (t) => { for (const w of t.match(/[A-Za-z]+/g) || []) if (/[a-z]/.test(w) && !/[A-Z]/.test(w) && !/^\(?read$/.test(w)) bad = true; });
  return bad && !/^\s*$/.test(s);
};
const capWords = (s) => splitMath(s).map((p) => isMath(p) ? p : p.replace(/\(read:[^)]*\)|[A-Za-z]+/g, (w) =>
  w.startsWith("(read:") || /[A-Z]/.test(w) ? w : w.toUpperCase())).join("");
const readStripped = (s) => s.replace(/\(read:[^)]*\)/g, "");

function itemProblems(list, path, out) {
  list.forEach((o, i) => {
    if (/\.\s*$/.test(o) && !/\.\.\.\s*$/.test(o)) out.push({ text: "Trailing period", path: [...path, i], fix: (v) => v.replace(/\.\s*$/, "") });
    const first = o.trim()[0];
    const word = (o.trim().match(/^[A-Za-z]+/) || [""])[0];
    if (first && /[a-z]/.test(first) && !/[A-Z]/.test(word.slice(1)) && !/^(pH|mRNA|tRNA|rRNA|e|d|p|s|f)$/.test(word))
      out.push({ text: "Lowercase item", path: [...path, i], fix: (v) => v.replace(/^(\s*)([a-z])/, (m, a, b) => a + b.toUpperCase()) });
  });
}

/**
 * Local checks for one question (or a visual part).  Each: {text, path: field path, at?: [start,end], fix?: value => value, dismiss?: key}.
 */
export function lint(q, dismissed = new Set()) {
  const out = [];
  const textFields = [["stem"], ["notes"], ...q.options.map((_, i) => ["options", i]), ...q.parts.flatMap((p, i) =>
    [["parts", i, "stem"], ...p.options.map((_, j) => ["parts", i, "options", j])])];
  for (const path of textFields) {
    const v = get(q, path);
    if (!v) continue;
    const dollars = (v.match(/(?<!\\)\$/g) || []).length;
    if (dollars % 2) {
      const money = v.match(/(?<!\\)\$(?=\d[\d,.]*(?:\s|$|[.,;?!)]))/);
      if (money) out.push({ text: "Use \\$", path, at: [money.index, money.index + 1], fix: (s) => s.replace(/(?<!\\)\$(?=\d[\d,.]*(?:\s|$|[.,;?!)]))/, "\\$") });
      else out.push({ text: "Unbalanced $", path });
    }
    for (const [a, b] of formulas(v)) out.push({ text: "Wrap chemical formula in \\ce", path, at: [a, b], fix: (s) => s.slice(0, a) + "$\\ce{" + s.slice(a, b) + "}$" + s.slice(b) });
    for (const u of unitHits(v)) out.push({ text: "Write units in words", path, at: u.at, fix: (s) => s.slice(0, u.at[0]) + u.num + " " + (u.num === "1" && u.word.endsWith("s") && u.word !== "kelvin" ? u.word.slice(0, -1) : u.word) + s.slice(u.at[1]) });
    for (const [a, b] of bareVariables(v)) {
      const key = path.join(".") + ":" + v.slice(Math.max(0, a - 8), b + 8);
      if (!dismissed.has(key)) out.push({ text: "Bare variable", path, at: [a, b], dismiss: key, fix: (s) => s.slice(0, a) + "$" + s.slice(a, b) + "$" + s.slice(b) });
    }
    for (const [, b] of guidesNeeded(v)) out.push({ text: "Add pronunciation guide", path, at: [b, b], guide: b });
  }
  const answerish = (path, v) => { if (v && lowerOutsideMath(readStripped(v))) out.push({ text: "Answers use capitals", path, fix: capWords }); };
  const kindChecks = (x, base) => {
    if (x.kind === "SA") answerish([...base, "answer"], x.answer);
    x.accept.forEach((a, i) => answerish([...base, "accept", i], a));
    x.reject.forEach((a, i) => answerish([...base, "reject", i], a));
    if (x.kind === "MC") {
      itemProblems(x.options, [...base, "options"], out);
      if (x.options.some((o) => !o.trim())) out.push({ text: "Empty choice", path: [...base, "options"] });
      const seen = x.options.map((o) => o.trim().toLowerCase()).filter(Boolean);
      if (new Set(seen).size !== seen.length) out.push({ text: "Duplicate choice", path: [...base, "options"] });
      if (!LETTERS.includes(x.answer)) out.push({ text: "No answer", path: [...base, "answer"] });
    }
    if (x.kind === "IDENTIFY" || x.kind === "ORDER") {
      itemProblems(x.options, [...base, "options"], out);
      const n = x.options.length;
      const words = (x.stem.toLowerCase().match(/[a-z]+/g) || []);
      const said = words.map((w) => COUNT.indexOf(w)).filter((i) => i > 1);
      if (said.length && !said.includes(n)) out.push({ text: "Number of items doesn't match question text", path: [...base, "stem"] });
      if (!x.answer) out.push({ text: "No answer", path: [...base, "answer"] });
      if (x.kind === "ORDER" && x.answer && new Set(x.answer.split("")).size !== n) out.push({ text: "Missing item", path: [...base, "answer"] });
    }
  };
  if (q.kind === "VISUAL") {
    if (!q.image) out.push({ text: "No image", path: ["image"] });
    q.parts.forEach((p, i) => { kindChecks(p, ["parts", i]); if (!p.answer) out.push({ text: "No answer", path: ["parts", i, "answer"] }); });
  } else kindChecks(q, []);
  // drop exact duplicates (same text and path)
  const seen = new Set();
  return out.filter((x) => { const k = x.text + x.path.join("."); if (seen.has(k) && !x.at) return false; seen.add(k); return true; });
}

export function get(o, path) { return path.reduce((v, k) => (v == null ? v : v[k]), o); }
export function set(o, path, val) {
  const last = path[path.length - 1];
  const parent = path.slice(0, -1).reduce((v, k) => v[k], o);
  parent[last] = val;
}

// ---------------------------------------------------------------- rendering
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function renderText(s) {
  return splitMath(s || "").map((p) => {
    if (isMath(p)) {
      try { return window.katex.renderToString(p.slice(1, -1), { throwOnError: false, strict: "ignore" }); } catch { return esc(p); }
    }
    return esc(p).replace(/\\\$/g, "$").replace(/\(read: ((?:[^()]|\([^()]*\))*)\)/g, '<span class="read">(read: $1)</span>').replace(/\n/g, "<br>");
  }).join("");
}

/** The whole card, as the moderator would see it (spec §5.3 Preview). */
export function previewHTML(q) {
  const list = (opts, ordered) => `<${ordered ? "ol" : "ol type=\"A\""}>${opts.map((o) => `<li>${renderText(o)}</li>`).join("")}</${ordered ? "ol" : "ol"}>`;
  const mc = (opts) => `<div>${opts.map((o, i) => `<div><b>${LETTERS[i]})</b> ${renderText(o)}</div>`).join("")}</div>`;
  const body = (x, lead = "") => {
    let s = `<div>${lead}${renderText(x.stem)}</div>`;
    if (x.kind === "MC") s += mc(x.options);
    if (x.kind === "IDENTIFY" || x.kind === "ORDER") s += list(x.options, true);
    return s;
  };
  const ans = (x) => {
    let s = `<div class="ans">ANSWER: ${renderText(composeAnswer(x))}</div>`;
    if (x.accept.length) s += `<div>ACCEPT: ${x.accept.map(renderText).join("; ")}</div>`;
    if (x.reject.length) s += `<div>DO NOT ACCEPT: ${x.reject.map(renderText).join("; ")}</div>`;
    return s;
  };
  if (q.kind === "VISUAL") {
    return `<div>${renderText(q.stem)}</div>` + q.parts.map((p) => `<div style="margin-top:.5em">${body(p, `<b>${p.label})</b> `)}${ans(p)}</div>`).join("") +
      (q.notes ? `<div class="read">NOTE: ${renderText(q.notes)}</div>` : "");
  }
  return body(q) + ans(q) + (q.notes ? `<div class="read">NOTE: ${renderText(q.notes)}</div>` : "");
}

/** Incremental read of the check's streamed JSON: {verdict, feedback, also_accept, complete}. */
export function readPartial(text) {
  const out = {};
  const v = text.match(/"verdict"\s*:\s*"([^"]*)"/);
  if (v) out.verdict = v[1];
  const f = text.match(/"feedback"\s*:\s*"/);
  if (f) {
    let i = f.index + f[0].length, s = "";
    while (i < text.length) {
      const c = text[i];
      if (c === "\\") {
        const n = text[i + 1];
        if (n === undefined) break;
        if (n === "u") { if (i + 6 > text.length) break; s += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16)); i += 6; continue; }
        s += { n: "\n", t: "\t", '"': '"', "\\": "\\", "/": "/", r: "", b: "", f: "" }[n] ?? n;
        i += 2;
        continue;
      }
      if (c === '"') break;
      s += c;
      i++;
    }
    out.feedback = s;
  }
  try {
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    Object.assign(out, j, { complete: true });
  } catch { /* still streaming */ }
  return out;
}

export function emptyQuestion(type, subject) {
  return { id: newId(), type, subject: subject || "Biology", subcategory: "", kind: "SA", stem: "", options: [], answer: "", answer_text: "",
    accept: [], reject: [], notes: "", image: null, parts: [], version: null };
}
export function newId() {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789", b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map((x) => a[x % 36]).join("");
}
export const emptyPart = (i) => ({ label: String.fromCharCode(65 + i), kind: "SA", stem: "", options: [], answer: "", answer_text: "", accept: [], reject: [] });
