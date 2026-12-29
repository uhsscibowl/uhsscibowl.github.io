// A question as Markdown, for pasting into chats and documents.  Math becomes plain text where it can:
//   * expressions made only of letters, digits, simple symbols, exponents and subscripts become Unicode ($x^2$ -> x²);
//   * chemical formulas become Unicode too ($\ce{SO4^2-}$ -> SO₄²⁻); simple fractions and roots become 3/16 and √2;
//   * anything followed by a read guide becomes the guide's words;
//   * anything else keeps its dollar signs, marked "(Missing read guide)".
import { LETTERS, composeAnswer, singlePart } from "./text.js";

const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
  n: "ⁿ", i: "ⁱ", x: "ˣ", y: "ʸ", a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", k: "ᵏ", m: "ᵐ", o: "ᵒ", p: "ᵖ", r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", z: "ᶻ", T: "ᵀ" };
const SUB = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
  a: "ₐ", e: "ₑ", h: "ₕ", i: "ᵢ", j: "ⱼ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ", o: "ₒ", p: "ₚ", r: "ᵣ", s: "ₛ", t: "ₜ", u: "ᵤ", v: "ᵥ", x: "ₓ" };
const SYM = { "\\times": "×", "\\cdot": "·", "\\pm": "±", "\\mp": "∓", "\\le": "≤", "\\leq": "≤", "\\ge": "≥", "\\geq": "≥", "\\ne": "≠",
  "\\neq": "≠", "\\approx": "≈", "\\circ": "°", "\\pi": "π", "\\theta": "θ", "\\alpha": "α", "\\beta": "β", "\\gamma": "γ", "\\delta": "δ",
  "\\Delta": "Δ", "\\lambda": "λ", "\\mu": "μ", "\\sigma": "σ", "\\omega": "ω", "\\Omega": "Ω", "\\phi": "φ", "\\rho": "ρ", "\\infty": "∞",
  "\\%": "%", "\\$": "$", "\\,": " ", "\\ ": " ", "\\to": "→", "\\rightarrow": "→", "\\degree": "°" };

/** One script (^ or _) group as Unicode, or null if a character has no Unicode form. */
function script(body, map) {
  let out = "";
  for (const ch of body) { if (!(ch in map)) return null; out += map[ch]; }
  return out;
}

/** A chemical formula ($\ce{...}$) as Unicode, or null. */
function chem(t) {
  if (/[\\{}]/.test(t.replace(/\^\{?[\d+-]+\}?/g, ""))) return null;
  let out = t.replace(/\s*->\s*/g, " → ").replace(/\s*<=>\s*/g, " ⇌ ");
  out = out.replace(/\^\{?([\d]*[+-])\}?/g, (m, c) => script(c, SUP) ?? m);          // charges
  out = out.replace(/([A-Za-z)\]])(\d+)/g, (m, a, n) => a + script(n, SUB));         // counts
  out = out.replace(/(\d?[+-])$/, (m, c) => (/[A-Za-z)]$/.test(out.slice(0, -m.length)) ? script(c, SUP) : m));
  return /[\\^{}_]/.test(out) ? null : out;
}

/** Math (without its dollar signs) as plain Unicode text, or null when it needs real typesetting. */
export function plainMath(m) {
  let t = m.trim();
  const ce = t.match(/^\\ce\{(.*)\}$/s);
  if (ce) return chem(ce[1]);
  t = t.replace(/\^\{?\\circ\}?/g, "°")
    .replace(/(\d)\s*\\frac/g, "$1 \\frac")
    .replace(/\\frac\{([^{}]{1,12})\}\{([^{}]{1,12})\}/g, (x, a, b) => `${a}/${b}`)
    .replace(/\\sqrt\{([^{}]{1,12})\}/g, (x, a) => (/^\w+$/.test(a) ? `√${a}` : `√(${a})`))
    .replace(/\\(?:text|mathrm)\{([^{}]*)\}/g, "$1")
    .replace(/\\[a-zA-Z]+|\\[%$, ]/g, (c) => SYM[c] ?? c);
  t = t.replace(/\^\{([^{}]*)\}|\^(.)/g, (x, a, b) => script(a ?? b, SUP) ?? x)
    .replace(/_\{([^{}]*)\}|_(.)/g, (x, a, b) => script(a ?? b, SUB) ?? x);
  if (/[\\{}^_]/.test(t)) return null;
  return t.replace(/\s*([×·=<>≤≥≠≈±])\s*/g, " $1 ").replace(/\s+/g, " ").trim();
}

/** Text with its math made plain where possible (see the top of this file). */
export function plainText(s) {
  const out = [];
  const re = /(?<!\\)\$((?:\\\$|[^$])+?)(?<!\\)\$(\s*\(read:\s*([^)]*)\))?/g;
  let last = 0, m;
  while ((m = re.exec(s || ""))) {
    out.push(s.slice(last, m.index));
    // a read guide says how the expression is read: its words replace it
    const plain = m[3] ? null : plainMath(m[1]);
    if (m[3]) out.push(m[3].trim());
    else if (plain !== null) out.push(plain);
    else out.push(`$${m[1]}$ (Missing read guide)`);
    last = m.index + m[0].length;
  }
  out.push((s || "").slice(last));
  return out.join("").replace(/\\\$/g, "$");
}

/** A question's text and choices (no answer) as plain words, for a web search. */
export function searchText(q) {
  const one = (x) => [x.stem, ...(x.options || [])];
  const parts = q.kind === "VISUAL" ? [q.stem, ...(q.parts || []).flatMap(one)] : one(q);
  return parts.filter(Boolean).map((t) => plainText(t).replace(/ \(Missing read guide\)/g, "").replace(/\$/g, ""))
    .join(" ").replace(/\s+/g, " ").trim().slice(0, 1500);
}
/** Opens a Google search for the question in a new tab. */
export function searchGoogle(q) { window.open("https://www.google.com/search?q=" + encodeURIComponent(searchText(q)), "_blank", "noopener"); }

const FORMAT = { SA: "Short Answer", MC: "Multiple Choice", IDENTIFY: "Short Answer", ORDER: "Short Answer", VISUAL: "Visual Bonus" };

function listAnswer(x) {
  if (x.kind === "MC") return plainText(composeAnswer(x));
  if (x.kind === "IDENTIFY" || x.kind === "ORDER") return /^(ALL|NONE)$/.test(x.answer) ? x.answer : x.answer.split("").join(", ");
  return plainText(x.answer);
}

function body(x, lead) {
  const lines = [`${lead} ${plainText(x.stem)}`.trim()];
  if (x.kind === "MC") x.options.forEach((o, i) => lines.push(`${LETTERS[i]}) ${plainText(o)}`));
  else if (x.kind === "IDENTIFY" || x.kind === "ORDER") x.options.forEach((o, i) => lines.push(`${i + 1}) ${plainText(o)}`));
  lines.push("", `**ANSWER:** ${listAnswer(x)}`);
  if (x.accept?.length) lines.push(`**ACCEPT:** ${x.accept.map(plainText).join("; ")}`);
  if (x.reject?.length) lines.push(`**DO NOT ACCEPT:** ${x.reject.map(plainText).join("; ")}`);
  return lines;
}

/** The whole question as Markdown: "**TOSS-UP 1** — Earth and Space — *Short Answer* — question", then the choices or
 *  items, the answer, accepts, rejects and notes. */
export function questionMarkdown(q, num) {
  const lead = `**${q.type} ${num}** — ${q.subject} — *${FORMAT[q.kind] || "Short Answer"}* —`;
  const lines = [];
  if (singlePart(q)) lines.push(...body(singlePart(q), lead));
  else if (q.kind === "VISUAL") {
    lines.push(`${lead} ${plainText(q.stem)}`);
    for (const p of q.parts) lines.push("", ...body(p, `**${p.label})** *${FORMAT[p.kind] || "Short Answer"}* —`));
  } else lines.push(...body(q, lead));
  if (q.notes) lines.push("", `*NOTE: ${plainText(q.notes)}*`);
  // line breaks that Markdown keeps: two spaces before each newline inside a block
  return lines.join("\n").replace(/([^\n])\n(?=[^\n])/g, "$1  \n") + "\n";
}

// ---------------------------------------------------------------- plain TeX (also offline)
// The same as the server's Copy plain TeX (exporter.plain_tex and ScienceBowl.tex_text), so it works without internet.
function texText(s) {
  const out = [];
  for (const part of (s || "").split(/((?<!\\)\$(?:\\\$|[^$])+?(?<!\\)\$)/)) {
    if (part.length > 1 && part.startsWith("$") && part.endsWith("$")) { out.push(part); continue; }
    let p = part.replace(/\(read: ((?:[^()]|\([^()]*\))*)\)/g, (m, g) => "\u0000" + g + "\u0001");
    p = p.replace(/\\\$/g, "\u0002").replace(/\\/g, "\\textbackslash{}").replace(/&/g, "\\&").replace(/%/g, "\\%").replace(/#/g, "\\#")
      .replace(/_/g, "\\_").replace(/~/g, "\\textasciitilde{}").replace(/\^/g, "\\textasciicircum{}").replace(/\u0002/g, "\\$");
    p = p.replace(/\u0000/g, "\\textit{(read: ").replace(/\u0001/g, ")}");
    p = p.replace(/(?<![\w\\])-(?=\d)/g, "\\textminus{}");
    out.push(p);
  }
  let open = true;
  return out.join("").replace(/"/g, () => { const r = open ? "``" : "''"; open = !open; return r; });
}

/** One question in standard LaTeX (amsmath and mhchem), for any document. */
export function plainTex(q, num = 1) {
  const fmt = (k) => (k === "MC" ? "Multiple Choice" : "Short Answer");
  const out = [`{\\centering\\textbf{${q.kind === "VISUAL" ? "VISUAL BONUS" : q.type}}\\par}`];
  const body = (x, lead) => {
    const lines = [`${lead} --- \\textit{${fmt(x.kind)}} \\quad ${texText(x.stem)}\\par`];
    if (x.kind === "MC") x.options.forEach((o, i) => lines.push(`${LETTERS[i]}) ${texText(o)}\\par`));
    else if (x.kind === "IDENTIFY" || x.kind === "ORDER") x.options.forEach((o, i) => lines.push(`${i + 1}) ${texText(o)}\\par`));
    lines.push(`\\medskip ANSWER: ${texText(composeAnswer(x))}\\par`);
    if (x.accept?.length) lines.push(`(ACCEPT: ${texText(x.accept.join("; "))})\\par`);
    if (x.reject?.length) lines.push(`(DO NOT ACCEPT: ${texText(x.reject.join("; "))})\\par`);
    return lines;
  };
  if (singlePart(q)) out.push(...body(singlePart(q), `${num}) ${q.subject}`));
  else if (q.kind === "VISUAL") {
    out.push(`${num}) ${q.subject} --- \\textit{Visual} \\quad ${texText(q.stem)}\\par`);
    for (const p of q.parts) out.push(...body(p, `${p.label})`));
  } else out.push(...body(q, `${num}) ${q.subject}`));
  if (q.notes) out.push(`\\textit{NOTE: ${texText(q.notes)}}\\par`);
  return out.join("\n");
}

/** Whole packets as one plain LaTeX document (the TeX download, made here). */
export function plainTexDocument(packets) {
  const head = "\\documentclass[11pt]{article}\n\\usepackage[margin=1in]{geometry}\n\\usepackage{amsmath,amssymb}\n\\usepackage[version=4]{mhchem}\n" +
    "\\setlength{\\parindent}{0pt}\n\\setlength{\\parskip}{0.5em}\n\\begin{document}\n";
  const parts = packets.map((p) => {
    const qs = p.questions.filter((q) => q.stem.trim());
    let n = 0;
    return `\\section*{${texText(p.name)}}\n\n` + qs.map((q) => { if (q.type === "TOSS-UP") n++; return plainTex(q, Math.max(n, 1)) + "\n\\medskip\\hrule\\medskip"; }).join("\n\n");
  });
  return head + parts.join("\n\n") + "\n\\end{document}\n";
}
