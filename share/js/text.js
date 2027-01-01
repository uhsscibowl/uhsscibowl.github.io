// House style in the browser: character conversion (§4.6), answers, numbering and pairing (§6.3),
// local checks (§5.7) and rendering with KaTeX.

export const SUBJECTS = ["Biology", "Chemistry", "Earth and Space", "Physics", "Mathematics", "Energy"];
export const SHORT = { Biology: "Bio", Chemistry: "Chem", "Earth and Space": "ESS", Physics: "Phys", Mathematics: "Math", Energy: "Energy" };
/** One of the six subjects from what someone typed ("m", "Maths", "nrg", any capitalization), or null.  No guessing
 *  beyond these spellings. */
const SUBJECT_WORDS = { Mathematics: ["m", "math", "maths", "mathematics"], Biology: ["b", "bio", "biology"],
  Chemistry: ["c", "chem", "chemistry"], Physics: ["p", "phys", "physics"],
  "Earth and Space": ["e", "es", "ess", "earth", "earth and space", "earth & space", "earth and space science"],
  Energy: ["en", "nrg", "energy"] };
export function subjectFor(v) {
  const t = String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
  return Object.keys(SUBJECT_WORDS).find((k) => SUBJECT_WORDS[k].includes(t)) || null;
}
export const UPPER_SHORT = { Biology: "BIO", Chemistry: "CHEM", "Earth and Space": "ESS", Physics: "PHYS", Mathematics: "MATH", Energy: "ENERGY" };
export const LETTERS = ["W", "X", "Y", "Z"];
export const KINDS = ["SA", "MC", "IDENTIFY", "ORDER", "VISUAL"];
/** A visual bonus set to "Single question?": its one part with the question's own text (else null). */
export function singlePart(q) {
  return q?.kind === "VISUAL" && q.parts?.length === 1 && q.parts[0].single ? { ...q.parts[0], stem: q.stem } : null;
}

// ---------------------------------------------------------------- §4.6 characters
const PLAIN = { "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u02bc": "'", "\u2032": "'", "\u2033": "''",
  "\u2013": "-", "\u2014": "--", "\u2011": "-", "\u2010": "-", "\u2026": "...", "\u00a0": " ", "\u2009": " ", "\u202f": " ", "\u2002": " ", "\u2003": " ",
  "\u2212": "-", "\u2022": "-", "\r": "", "\u2061": "" };
// kept in step with backend questions.py MATHC
const MATHC = { "×": "\\times", "±": "\\pm", "∓": "\\mp", "≤": "\\le", "≥": "\\ge", "≠": "\\ne", "÷": "\\div",
  "→": "\\rightarrow", "←": "\\leftarrow", "↔": "\\leftrightarrow", "⇌": "\\rightleftharpoons", "⇒": "\\Rightarrow",
  "⇔": "\\Leftrightarrow", "↑": "\\uparrow", "↓": "\\downarrow",
  "°": "^\\circ", "º": "^\\circ", "˚": "^\\circ", "॰": "^\\circ", "℃": "^\\circ\\text{C}", "℉": "^\\circ\\text{F}",
  "√": "\\sqrt{}", "∛": "\\sqrt[3]{}", "∜": "\\sqrt[4]{}", "µ": "\\mu", "·": "\\cdot", "⋅": "\\cdot", "∙": "\\cdot",
  "∗": "\\ast", "≈": "\\approx", "≅": "\\cong", "∼": "\\sim", "≡": "\\equiv", "∝": "\\propto", "≪": "\\ll", "≫": "\\gg",
  "∞": "\\infty", "∫": "\\int", "∬": "\\iint", "∮": "\\oint", "∑": "\\sum", "∏": "\\prod", "∂": "\\partial", "∇": "\\nabla",
  "∆": "\\Delta", "Ω": "\\Omega", "ℓ": "\\ell", "ℏ": "\\hbar", "∈": "\\in", "∉": "\\notin", "⊂": "\\subset", "⊆": "\\subseteq",
  "⊃": "\\supset", "⊇": "\\supseteq", "∪": "\\cup", "∩": "\\cap", "∅": "\\emptyset", "∀": "\\forall", "∃": "\\exists",
  "¬": "\\neg", "∧": "\\wedge", "∨": "\\vee", "⊕": "\\oplus", "⊗": "\\otimes", "∠": "\\angle", "⊥": "\\perp",
  "∥": "\\parallel", "∘": "\\circ", "†": "\\dagger", "⟨": "\\langle", "⟩": "\\rangle", "⌊": "\\lfloor", "⌋": "\\rfloor",
  "⌈": "\\lceil", "⌉": "\\rceil", "ℕ": "\\mathbb{N}", "ℤ": "\\mathbb{Z}", "ℚ": "\\mathbb{Q}", "ℝ": "\\mathbb{R}",
  "ℂ": "\\mathbb{C}", "½": "\\frac{1}{2}", "⅓": "\\frac{1}{3}", "⅔": "\\frac{2}{3}", "¼": "\\frac{1}{4}", "¾": "\\frac{3}{4}",
  "⅕": "\\frac{1}{5}", "⅖": "\\frac{2}{5}", "⅗": "\\frac{3}{5}", "⅘": "\\frac{4}{5}", "⅙": "\\frac{1}{6}", "⅚": "\\frac{5}{6}",
  "⅛": "\\frac{1}{8}", "⅜": "\\frac{3}{8}", "⅝": "\\frac{5}{8}", "⅞": "\\frac{7}{8}" };
const greekLower = "αβγδεζηθικλμνξοπρστυφχψωςϕϑϵ";
const greekLowerCmd = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi o pi rho sigma tau upsilon phi chi psi omega varsigma phi vartheta epsilon".split(" ");
[...greekLower].forEach((c, i) => (MATHC[c] = greekLowerCmd[i] === "o" ? "o" : "\\" + greekLowerCmd[i]));
"ΓΔΘΛΞΠΣΥΦΨΩ".split("").forEach((c, i) => (MATHC[c] = "\\" + "Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega".split(" ")[i]));
const GREEK_LATIN = Object.fromEntries([..."ΑΒΕΖΗΙΚΜΝΟΡΤΧ"].map((c, i) => [c, "ABEZHIKMNOPTX"[i]]));
// runs of these become one subscript or superscript (H₂O -> H$_{2}$O, 10⁻³ -> 10$^{-3}$)
const SUBS = Object.fromEntries([..."₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₙ"].map((c, i) => [c, "0123456789+-=()aeoxn"[i]]));
const SUPS = Object.fromEntries([..."⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ"].map((c, i) => [c, "0123456789+-=()ni"[i]]));

const allowed = (ch) => { const o = ch.codePointAt(0); return ch === "\n" || ch === "\t" || (o >= 0x20 && o <= 0x7e) || (o >= 0xc0 && o <= 0x17f); };

/** Returns {text, removed}. */
export function convertText(s) {
  if (!s) return { text: s || "", removed: 0 };
  const out = [];
  let removed = 0, inMath = false, made = false;   // made: the text ends with a math span made here (the next joins it)
  const putMath = (cmd) => {
    if (inMath) { out.push(cmd); return; }
    if (made && out[out.length - 1] === "$") {
      out.pop();
      if (/[A-Za-z]$/.test(out[out.length - 1] || "") && /^[A-Za-z]/.test(cmd)) cmd = " " + cmd;
      out.push(cmd, "$");
    } else out.push("$", cmd, "$");
    made = true;
  };
  const chars = [...s];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch in SUBS || ch in SUPS) {
      const [table, mark] = ch in SUBS ? [SUBS, "_"] : [SUPS, "^"];
      let j = i, run = "";
      while (j < chars.length && chars[j] in table) run += table[chars[j++]];
      putMath(`${mark}{${run}}`);
      i = j - 1;
      continue;
    }
    if (ch in MATHC) {
      let cmd = MATHC[ch];
      const nxt = chars[i + 1] || "";
      if (/[a-zA-Z]$/.test(cmd) && inMath && /[A-Za-z0-9]/.test(nxt)) cmd += " ";
      putMath(cmd);
      continue;
    }
    made = false;
    if (ch === "\\" && i + 1 < chars.length) { out.push(ch + chars[++i]); continue; }
    if (ch === "$") { inMath = !inMath; out.push(ch); }
    else if (ch in PLAIN) out.push(PLAIN[ch]);
    else if (ch in GREEK_LATIN) out.push(GREEK_LATIN[ch]);
    else if (allowed(ch)) out.push(ch);
    else removed++;
  }
  return { text: out.join(""), removed };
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
export const label = (q, n) => `${q.type === "TOSS-UP" ? "TU" : "B"}${n} ${subj(q.subject)}`;   // "TU1 PHYS"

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

/** Packet-order problems for the rail's red stars: {index: [{code, key, text, ...}]}, without the ignored ones
 *  (`ignored` holds whole kinds, "subject", or single problems, "subject:<question id>").
 *  no_bonus: a toss-up with no bonus after it; no_tossup: a bonus with no toss-up before it; subject: a pair whose
 *  subjects differ (on the bonus). */
export function orderProblems(qs, ignored = []) {
  const nums = numbers(qs), out = {}, skip = new Set(ignored);
  const put = (i, p) => { if (!skip.has(p.code) && !skip.has(p.key)) (out[i] ||= []).push(p); };
  qs.forEach((q, i) => {
    const nx = qs[i + 1], pv = qs[i - 1];
    if (q.type === "TOSS-UP" && (!nx || nx.type === "TOSS-UP"))
      put(i, { code: "no_bonus", key: `no_bonus:${q.id}`, text: `${label(q, nums[i])} → ${nx ? label(nx, nums[i + 1]) : "∎"}`, n: nums[i] });
    if (q.type === "BONUS" && (!pv || pv.type === "BONUS"))
      put(i, { code: "no_tossup", key: `no_tossup:${q.id}`, text: `${pv ? label(pv, nums[i - 1]) : "∎"} → ${label(q, nums[i])}`, n: nums[i] });
    if (q.type === "BONUS" && pv && pv.type === "TOSS-UP" && pv.subject !== q.subject)
      put(i, { code: "subject", key: `subject:${q.id}`, text: `${label(pv, nums[i - 1])} → ${label(q, nums[i])}`, n: nums[i], tu: pv, b: q });
  });
  return out;
}

// ---------------------------------------------------------------- canonical content
export const FIELDS = ["type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes", "image", "parts", "dismissed"];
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
const LABEL_BEFORE = /(figure|fig\.|vitamin|point|panel|part|type|choice|statement|option|group|blood|hepatitis|column|row|plan|grade|class|classification|category|zone|level|section|letter)\s*$/i;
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
    // a lone letter, not part of a word (accented letters count: the K of "Köppen" is not a variable), nor of an
    // abbreviation with periods ("i.e.", "e.g.", "U.S.")
    const abbr = [...t.matchAll(/(?<![\p{L}\p{N}])(?:\p{L}\.){2,}/gu)].map((m) => [m.index, m.index + m[0].length]);
    for (const m of t.matchAll(/(?<![\p{L}\p{N}_'\\/-])([B-HJ-Zb-z])(?![\p{L}\p{N}_'/-])/gu)) {
      if (abbr.some(([a, b]) => m.index >= a && m.index < b)) continue;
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

// ---------------------------------------------------------------- dismissed suggestions
// A suggestion someone dismissed is stored with the question as {k: what, s: the text it was about};
// it comes back when that text changes a lot.
const grams = (t) => { const x = ` ${(t || "").toLowerCase().replace(/\s+/g, " ").trim()} `; const g = new Set(); for (let i = 0; i < x.length - 2; i++) g.add(x.slice(i, i + 3)); return g; };
export function similar(a, b) {
  if ((a || "").trim() === (b || "").trim()) return 1;
  const A = grams(a), B = grams(b);
  let n = 0;
  for (const g of A) if (B.has(g)) n++;
  return n / Math.max(1, A.size + B.size - n);
}
export const isDismissed = (q, k, s) => (q.dismissed || []).some((d) => d.k === k && similar(d.s, s) >= 0.7);
export function dismiss(q, k, s) {
  // replaces an earlier dismissal of the same suggestion about the same text, never one about other text
  q.dismissed = [...(q.dismissed || []).filter((d) => d.k !== k || similar(d.s, s) < 0.7), { k, s: (s || "").slice(0, 400) }];
}

// ---------------------------------------------------------------- format and lead-in checks
const SUBJ_WORDS = "biology|chemistry|earth and space|earth science|physics|mathematics|math|energy|bio|chem|phys|ess";
// "1) Biology - Short Answer", "TOSS-UP 3. Physics", "Short Answer:" at the start of a field
const LEAD = new RegExp(`^\\s*(?:(?:toss-?up|bonus|tu)\\s*)?(?:\\d{1,2}\\s*[.)]\\s*)?(?:(?:${SUBJ_WORDS})\\b\\s*(?:[-:]+\\s*)?)?(?:(?:short answer|multiple choice)\\b\\s*[-:]*\\s*)?`, "i");
export function leadIn(s) {
  // bullets and stray marks first ("* ", "• ", "- "), then a question number, subject and format
  const b = ((s || "").match(/^\s*(?:[*•#>]+\s*|[-–—+]\s+)+/) || [""])[0];
  const m = (s || "").slice(b.length).match(LEAD);
  let lead = "";
  if (m && m[0].trim()) {
    const t = m[0].toLowerCase();
    const hasNum = /\d\s*[.)]/.test(t), hasWord = new RegExp(`\\b(${SUBJ_WORDS}|short answer|multiple choice|toss-?up|bonus)\\b`).test(t);
    lead = (hasNum && hasWord) || /short answer|multiple choice|toss-?up|bonus/.test(t) ? m[0] : "";
  }
  return b.trim() || lead ? b + lead : "";
}
const ORDER_RE = /^\s*(order|place|rank|arrange|sort)\b|\bin (increasing|decreasing|ascending|descending) order\b|\bin order (of|from)\b/i;
const IDENT_RE = /^\s*(identify|select)\b|\b(identify|select) all\b/i;
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
/** Numbered items written into a stem ("... 1) Euler 2) centrifugal" or "I. ... II. ..."): {stem, items} or null. */
export function inlineItems(stem) {
  const re = /(?:^|\s)(\d{1,2}|I{1,3}|IV|VI{0,3}|IX|X)[.)]\s+/g;
  const marks = [...(stem || "").matchAll(re)];
  if (marks.length < 2) return null;
  const num = (x) => (/^\d+$/.test(x) ? Number(x) : ROMAN.indexOf(x) + 1);
  if (num(marks[0][1]) !== 1 || marks.some((m, i) => num(m[1]) !== i + 1)) return null;
  const items = marks.map((m, i) => stem.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : stem.length).trim().replace(/[;,]$/, "").trim());
  return { stem: stem.slice(0, marks[0].index).trim(), items };
}
const listAnswer = (a, order) => {
  const t = (a || "").toUpperCase().replace(/\([^)]*\)/g, "");
  if (/^\s*ALL\b/.test(t)) return "ALL";
  if (/^\s*NONE\b/.test(t)) return "NONE";
  const romans = t.match(/\b(I{1,3}|IV|VI{0,3}|IX|X)\b/g);
  const d = romans && !/\d/.test(t) ? romans.map((r) => ROMAN.indexOf(r) + 1) : (t.match(/\d+/g) || []).map(Number);
  return order ? d.join("") : [...new Set(d)].sort((x, y) => x - y).join("");
};
/** A short answer that is really an IDENTIFY or ORDER question (or one list kind that is the other). */
function formatProblem(x, base, out) {
  const stem = (x.stem || "").slice(leadIn(x.stem).length);
  const order = ORDER_RE.test(stem), ident = IDENT_RE.test(stem);
  if (x.kind === "SA") {
    const inl = inlineItems(stem);
    if (!order && !ident && !inl) return;
    const kind = order ? "ORDER" : "IDENTIFY";
    out.push({ text: kind === "ORDER" ? "Write as Order" : "Write as Identify", path: [...base, "kind"], k: "format:" + kind,
      apply: (y) => {
        y.stem = y.stem.slice(leadIn(y.stem).length);
        const it = inlineItems(y.stem);
        y.kind = kind;
        if (it) { y.stem = it.stem; y.options = it.items; } else if (!y.options.length) y.options = ["", ""];
        y.answer = listAnswer(y.answer, kind === "ORDER");
        if (kind === "IDENTIFY") y.answer = !y.answer ? "NONE" : y.answer.length === y.options.length && y.options.length > 1 ? "ALL" : y.answer;
        y.answer_text = "";
      } });
  } else if (x.kind === "IDENTIFY" && order && !ident) {
    out.push({ text: "Write as Order", path: [...base, "kind"], k: "format:ORDER", apply: (y) => { y.kind = "ORDER"; } });
  } else if (x.kind === "ORDER" && ident && !order) {
    out.push({ text: "Write as Identify", path: [...base, "kind"], k: "format:IDENTIFY",
      apply: (y) => { y.kind = "IDENTIFY"; y.answer = listAnswer(y.answer, false) || "NONE"; } });
  }
}

// The answer never appears in the question (a strict check: whole words of five letters or more,
// matched by their first six letters, so "abscisic" is found in "abscission").
const STOP = new Set(("which these their there where following answer about would could other value number called known named " +
  "order first second third three seven eight total given using after before during between under while being").split(" "));
const words = (t) => readStripped(splitMath(t || "").filter((p) => !isMath(p)).join(" ")).toLowerCase().match(/[a-z]{5,}/g) || [];
export function answerInQuestion(x) {
  if (x.kind !== "SA" || !x.answer) return null;
  const ans = words(x.answer.replace(/\([^)]*\)/g, " ")).filter((w) => !STOP.has(w));
  if (!ans.length) return null;
  const stemWords = new Set(words(x.stem).map((w) => w.slice(0, 6)));
  // only when every word of the answer is there ("VAGUS NERVE" in a question about a nerve is fine)
  return ans.every((w) => stemWords.has(w.slice(0, 6))) ? ans.join(" ") : null;
}

/**
 * Local checks for one question (or a visual part).  Each: {text, path: field path, at?: [start,end], fix?: value => value,
 * apply?: object => void (changes the question or part at path minus its last key), k: key for dismissing}.
 * Suggestions dismissed on this question (q.dismissed) are left out.
 */
export function lint(q) {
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
      out.push({ text: "Bare variable", path, at: [a, b], k: "Bare variable@" + path.join("."), s: v.slice(Math.max(0, a - 12), b + 12),
        fix: (s) => s.slice(0, a) + "$" + s.slice(a, b) + "$" + s.slice(b) });
    }
    const lead = path[path.length - 1] === "stem" || path.includes("options") ? leadIn(v) : "";
    if (lead) out.push({ text: "Remove question number", path, at: [0, lead.length], fix: (s) => s.slice(leadIn(s).length) });
    for (const [, b] of guidesNeeded(v)) out.push({ text: "Add pronunciation guide", path, at: [b, b], guide: b });
    // a guide with nothing in it: the cursor goes inside
    for (const m of v.matchAll(/\(read:\s*\)/g)) out.push({ text: "Empty read guide", path, at: [m.index + 7, m.index + 7], k: "empty-guide@" + path.join(".") });
    // fractions written as 3/4 belong in math: $\frac{3}{4}$
    eachText(v, (t, off) => {
      for (const m of t.matchAll(/(?<![\w/.\\])(\d+)\/(\d+)(?![\w/])/g)) {
        const a = off + m.index, b = a + m[0].length;
        out.push({ text: "Put fractions in math mode", path, at: [a, b], fix: (x) => x.slice(0, a) + `$\\frac{${m[1]}}{${m[2]}}$` + x.slice(b) });
      }
    });
  }
  const answerish = (path, v) => { if (v && lowerOutsideMath(readStripped(v))) out.push({ text: "Answers use capitals", path, fix: capWords }); };
  const kindChecks = (x, base) => {
    if (x.kind === "SA") answerish([...base, "answer"], x.answer);
    formatProblem(x, base, out);
    // every question ends with a period or question mark, Identify and Order statements too; a last sentence that
    // starts with a question word ("Which", "What", "How many") gets a question mark
    // (bracketed author initials at the end, "... ? [RK]", aren't part of the sentence)
    const tagRe = /\s*\[[A-Z][A-Za-z.]{0,5}\]$/;
    const st = (x.stem || "").trimEnd().replace(tagRe, "");
    if (st && !/[.?!]["')\]]*$/.test(st)) {
      const last = st.split(/(?<=[.?!])\s+/).pop();
      const mark = /^(which|what|how|who|whom|whose|where|when|why|is|are|does|do|can|will)\b/i.test(last) ? "?" : ".";
      out.push({ text: "End questions with proper punctuation", path: [...base, "stem"], at: [st.length, st.length],
        fix: (s) => { const t = s.trimEnd(), tag = t.match(tagRe)?.[0] || ""; return t.slice(0, t.length - tag.length).replace(/[:;,]$/, "") + mark + tag; } });
    }
    // a question starting lowercase, like a list item
    const w0 = (st.match(/^[A-Za-z]+/) || [""])[0];
    if (st && /^[a-z]/.test(st) && !/[A-Z]/.test(w0.slice(1)) && !/^(pH|mRNA|tRNA|rRNA)$/.test(w0))
      out.push({ text: "Lowercase start", path: [...base, "stem"], at: [0, 1], fix: (v) => v.replace(/^(\s*)([a-z])/, (m, a, b) => a + b.toUpperCase()) });
    const given = answerInQuestion(x);
    if (given) out.push({ text: "Answer appears in question", path: [...base, "stem"], k: "Answer appears in question@" + base.join(".") });
    x.accept.forEach((a, i) => answerish([...base, "accept", i], a));
    x.reject.forEach((a, i) => answerish([...base, "reject", i], a));
    if (x.kind === "MC") {
      // a letter typed as the answer text ("Z", "z) ...") means that choice: pick it and clear the text
      // (edited answer text is kept as "W) TEXT": its own letter with text after it is fine)
      const typed = (x.answer_text || "").trim().match(/^([WXYZwxyz])(?:[).:,\s]|$)/);
      if (typed && !(typed[1].toUpperCase() === x.answer && /^.\)\s*\S/.test(x.answer_text.trim()))) {
        const L = typed[1].toUpperCase();
        out.push({ text: `Select ${L}`, path: [...base, "answer_text"], k: "mc-letter@" + base.join("."), apply: (y) => { y.answer = L; y.answer_text = ""; } });
      }
      itemProblems(x.options, [...base, "options"], out);
      if (x.options.some((o) => !o.trim())) out.push({ text: "Empty choice", path: [...base, "options"] });
      const seen = x.options.map((o) => o.trim().toLowerCase()).filter(Boolean);
      if (new Set(seen).size !== seen.length) out.push({ text: "Duplicate choice", path: [...base, "options"] });
      if (!LETTERS.includes(x.answer)) out.push({ text: "No answer", path: [...base, "answer"] });
    }
    if (x.kind === "IDENTIFY" || x.kind === "ORDER") {
      itemProblems(x.options, [...base, "options"], out);
      const n = x.options.length, said = statedCount(x.stem);
      // fewer items than the question says: the bolt adds the missing (empty) ones
      if (said && said !== n) out.push({ text: "Number of items doesn't match question text", path: [...base, "stem"],
        ...(said > n ? { apply: (y) => { while (y.options.length < said) y.options.push(""); } } : {}) });
      // "Identify all of the following types of ..." with no number: the bolt puts the item count after "following"
      const fol = (x.stem || "").match(/\bfollowing\b/i);
      if (!said && fol && n > 1 && COUNT[n]) out.push({ text: "Missing count", path: [...base, "stem"], at: [fol.index, fol.index + fol[0].length],
        fix: (v) => v.replace(/\bfollowing\b/i, (w) => `${w} ${COUNT[n]}`) });
      if (!x.answer) out.push({ text: "No answer", path: [...base, "answer"] });
      if (x.kind === "ORDER" && x.answer && new Set(x.answer.split("")).size !== n) out.push({ text: "Missing item", path: [...base, "answer"] });
    }
  };
  if (q.kind === "VISUAL") {
    if (!q.image) out.push({ text: "No image", path: ["image"] });
    // every part removed: the bolt makes it a single question
    if (!q.parts.length) out.push({ text: "No parts", path: ["parts"], k: "noparts", apply: (y) => { y.parts = [{ ...emptyPart(0), single: true, stem: "" }]; } });
    const one = singlePart(q);
    if (one) { kindChecks(one, ["parts", 0]); if (!one.answer) out.push({ text: "No answer", path: ["parts", 0, "answer"] }); }
    else q.parts.forEach((p, i) => { kindChecks(p, ["parts", i]); if (!p.answer) out.push({ text: "No answer", path: ["parts", i, "answer"] }); });
  } else kindChecks(q, []);
  // drop exact duplicates (same text and path) and what was dismissed on this question
  const seen = new Set();
  return out.filter((x) => {
    const k = x.text + x.path.join(".");
    if (seen.has(k) && !x.at) return false;
    seen.add(k);
    x.k = x.k || `${x.text}@${x.path.join(".")}`;
    if (x.s === undefined) { const v = get(q, x.path); x.s = typeof v === "string" ? v : get(q, [...x.path.slice(0, x.path[0] === "parts" ? 2 : 0), "stem"]) || ""; }
    return !isDismissed(q, x.k, x.s);
  });
}

export function get(o, path) { return path.reduce((v, k) => (v == null ? v : v[k]), o); }
export function set(o, path, val) {
  const last = path[path.length - 1];
  const parent = path.slice(0, -1).reduce((v, k) => v[k], o);
  parent[last] = val;
}

// ---------------------------------------------------------------- rendering
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** One expression (without dollar signs). */
export function renderMath(t) {
  try { return window.katex.renderToString(t, { throwOnError: false, strict: "ignore" }); } catch { return esc(t); }
}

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
    return `<div class="answers">${s}</div>`;
  };
  const one = singlePart(q);
  if (one) return body(one) + ans(one) + (q.notes ? `<div class="read">NOTE: ${renderText(q.notes)}</div>` : "");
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

/**
 * Sort questions into a subject sequence: pairs of a toss-up and a bonus of the same subject, the sequence repeated
 * (or a random remaining subject each time).  A missing toss-up or bonus is skipped ("Math TU, Math B, Phys B, Chem TU, ...")
 * unless `fill` makes a blank one with blank(type, subject); `drop` removes blank questions first.  Questions of
 * subjects outside the sequence go at the end.
 */
/** Questions in subject order (the sequence, repeating).  complete: a toss-up or bonus without its partner gets a blank
 *  one; gaps: a subject that has run out while others haven't gets a blank pair, so the order is kept; random: the pairs
 *  (blank ones included) in random order; shuffle: questions in random order within each subject; keepPairs: a toss-up
 *  and its bonus (same subject, next to each other) stay together; drop: blank questions go. */
export function sortQuestions(qs, { seq = SUBJECTS, random = false, complete = false, gaps = false, drop = false, shuffle = false,
  keepPairs = false, scatter = false, fill = undefined } = {}, blank = null) {
  if (fill !== undefined && !complete && !gaps) complete = gaps = fill;   // older settings: one "fill" for both
  const list = drop ? qs.filter((q) => hasContent(q)) : [...qs];
  const order = seq.length ? seq : SUBJECTS;
  const subjects = [...new Set(order)];
  const pools = Object.fromEntries(subjects.map((s) => [s, { tu: [], b: [], pairs: [] }]));
  const rest = [];
  for (let i = 0; i < list.length; i++) {
    const q = list[i], p = pools[q.subject], nx = list[i + 1];
    if (!p) { rest.push(q); continue; }
    if (keepPairs && q.type === "TOSS-UP" && nx && nx.type === "BONUS" && nx.subject === q.subject) { p.pairs.push([q, nx]); i++; continue; }
    (q.type === "TOSS-UP" ? p.tu : p.b).push(q);
  }
  const mix = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  if (shuffle) for (const p of Object.values(pools)) { mix(p.tu); mix(p.b); mix(p.pairs); }
  const has = (s) => pools[s].tu.length || pools[s].b.length || pools[s].pairs.length;
  const units = [];
  // one subject's next pair: kept together, or a toss-up and a bonus drawn separately (missing partners blank when completing)
  const take = (s) => {
    const p = pools[s];
    if (p.pairs.length && (!p.tu.length || !shuffle || Math.random() < p.pairs.length / (p.pairs.length + p.tu.length))) return p.pairs.shift();
    const tu = p.tu.shift() || (complete && blank ? blank("TOSS-UP", s) : null);
    const b = p.b.shift() || (complete && blank ? blank("BONUS", s) : null);
    return [tu, b].filter(Boolean);
  };
  if (scatter) {
    // each subject's questions spread evenly over all the rounds (blank pairs in between when filling gaps), instead of
    // every written question first and a run of blanks at the end
    const per = Object.fromEntries(subjects.map((s) => { const out = []; while (has(s)) out.push(take(s)); return [s, out]; }));
    const occ = (s) => order.filter((x) => x === s).length;
    const rounds = Math.max(0, ...subjects.map((s) => Math.ceil(per[s].length / occ(s))));
    const slots = Object.fromEntries(subjects.map((s) => {
      const n = per[s].length, m = rounds * occ(s), at = new Set();
      for (let k = 0; k < n; k++) at.add(Math.min(m - 1, Math.floor((k * m) / n + (m / n - 1) / 2)));
      return [s, { at, j: 0 }];
    }));
    for (let r = 0; r < rounds; r++) {
      for (const s of order) {
        const sl = slots[s], j = sl.j++;
        if (sl.at.has(j) && per[s].length) units.push(per[s].shift());
        else if (gaps && blank) units.push([blank("TOSS-UP", s), blank("BONUS", s)]);
      }
    }
    for (const s of subjects) for (const u of per[s]) units.push(u);   // anything left over (never, but nothing is lost)
    if (random) mix(units);
    return [...units.flat(), ...rest];
  }
  for (let i = 0, guard = 0; subjects.some(has) && guard < 100000; i++, guard++) {
    const s = order[i % order.length];
    if (!has(s)) {
      if (gaps && blank) units.push([blank("TOSS-UP", s), blank("BONUS", s)]);
      continue;
    }
    units.push(take(s));
  }
  if (random) mix(units);
  return [...units.flat(), ...rest];
}

export function emptyQuestion(type, subject) {
  return { id: newId(), type, subject: subject || "Biology", subcategory: "", kind: "SA", stem: "", options: [], answer: "", answer_text: "",
    accept: [], reject: [], notes: "", image: null, parts: [], dismissed: [], version: null };
}
export function newId() {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789", b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map((x) => a[x % 36]).join("");
}
/** The number of items a list question says it has: the number word right after "following" ("Identify all of the
 *  following four ...", "Order the following three ..."), or null.  Other number words ("three-body") don't count. */
export function statedCount(stem) {
  const m = (stem || "").toLowerCase().match(/\bfollowing\s+([a-z]+|\d+)\b/);   // a word ("four") or a number ("4")
  const i = !m ? -1 : /^\d+$/.test(m[1]) ? Number(m[1]) : COUNT.indexOf(m[1]);
  return i > 1 ? i : null;
}

export const emptyPart = (i) => ({ label: String.fromCharCode(65 + i), kind: "SA", stem: "", options: [], answer: "", answer_text: "", accept: [], reject: [] });
