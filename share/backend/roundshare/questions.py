"""The question object (spec §3.2): validation, character conversion (§4.6), hashes,
numbering and pairing (§6.3), CSV rows (§10.2) and the search index."""
import re

from .db import jdump, jload
from .util import SUBJECT_SHORT, ApiError, canon, sha256

KINDS = ("SA", "MC", "IDENTIFY", "ORDER", "VISUAL")
PART_KINDS = ("SA", "MC", "IDENTIFY", "ORDER")
LETTERS = "WXYZ"

# ------------------------------------------------------------ §4.6 characters
# (kept in step with js/text.js convertText)
PLAIN = {"“": '"', "”": '"', "„": '"', "‘": "'", "’": "'", "‚": "'", "ʼ": "'", "′": "'", "″": "''",
         "–": "-", "—": "--", "‑": "-", "‐": "-", "…": "...", " ": " ", " ": " ", " ": " ", " ": " ", " ": " ",
         "−": "-", "•": "-", "\r": "", "\u2061": ""}
MATHC = {"×": r"\times", "±": r"\pm", "∓": r"\mp", "≤": r"\le", "≥": r"\ge", "≠": r"\ne", "÷": r"\div",
         "→": r"\rightarrow", "←": r"\leftarrow", "↔": r"\leftrightarrow", "⇌": r"\rightleftharpoons", "⇒": r"\Rightarrow",
         "⇔": r"\Leftrightarrow", "↑": r"\uparrow", "↓": r"\downarrow",
         "°": r"^\circ", "º": r"^\circ", "˚": r"^\circ", "॰": r"^\circ", "℃": r"^\circ\text{C}", "℉": r"^\circ\text{F}",
         "√": r"\sqrt{}", "∛": r"\sqrt[3]{}", "∜": r"\sqrt[4]{}", "µ": r"\mu", "·": r"\cdot", "⋅": r"\cdot", "∙": r"\cdot",
         "∗": r"\ast", "≈": r"\approx", "≅": r"\cong", "∼": r"\sim", "≡": r"\equiv", "∝": r"\propto", "≪": r"\ll", "≫": r"\gg",
         "∞": r"\infty", "∫": r"\int", "∬": r"\iint", "∮": r"\oint", "∑": r"\sum", "∏": r"\prod", "∂": r"\partial", "∇": r"\nabla",
         "∆": r"\Delta", "Ω": r"\Omega", "ℓ": r"\ell", "ℏ": r"\hbar", "∈": r"\in", "∉": r"\notin", "⊂": r"\subset", "⊆": r"\subseteq",
         "⊃": r"\supset", "⊇": r"\supseteq", "∪": r"\cup", "∩": r"\cap", "∅": r"\emptyset", "∀": r"\forall", "∃": r"\exists",
         "¬": r"\neg", "∧": r"\wedge", "∨": r"\vee", "⊕": r"\oplus", "⊗": r"\otimes", "∠": r"\angle", "⊥": r"\perp",
         "∥": r"\parallel", "∘": r"\circ", "†": r"\dagger", "⟨": r"\langle", "⟩": r"\rangle", "⌊": r"\lfloor", "⌋": r"\rfloor",
         "⌈": r"\lceil", "⌉": r"\rceil", "ℕ": r"\mathbb{N}", "ℤ": r"\mathbb{Z}", "ℚ": r"\mathbb{Q}", "ℝ": r"\mathbb{R}",
         "ℂ": r"\mathbb{C}", "½": r"\frac{1}{2}", "⅓": r"\frac{1}{3}", "⅔": r"\frac{2}{3}", "¼": r"\frac{1}{4}", "¾": r"\frac{3}{4}",
         "⅕": r"\frac{1}{5}", "⅖": r"\frac{2}{5}", "⅗": r"\frac{3}{5}", "⅘": r"\frac{4}{5}", "⅙": r"\frac{1}{6}", "⅚": r"\frac{5}{6}",
         "⅛": r"\frac{1}{8}", "⅜": r"\frac{3}{8}", "⅝": r"\frac{5}{8}", "⅞": r"\frac{7}{8}"}
GREEK = dict(zip("αβγδεζηθικλμνξοπρστυφχψωςϕϑϵ",
                 r"\alpha \beta \gamma \delta \epsilon \zeta \eta \theta \iota \kappa \lambda \mu \nu \xi o \pi "
                 r"\rho \sigma \tau \upsilon \phi \chi \psi \omega \varsigma \phi \vartheta \epsilon".split()))
GREEK.update(zip("ΓΔΘΛΞΠΣΥΦΨΩ", r"\Gamma \Delta \Theta \Lambda \Xi \Pi \Sigma \Upsilon \Phi \Psi \Omega".split()))
GREEK_LATIN = dict(zip("ΑΒΕΖΗΙΚΜΝΟΡΤΧ", "ABEZHIKMNOPTX"))
MATHC.update(GREEK)
# runs of these become one subscript or superscript (H₂O -> H$_{2}$O, 10⁻³ -> 10$^{-3}$)
SUBS = dict(zip("₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₙ", "0123456789+-=()aeoxn"))
SUPS = dict(zip("⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ", "0123456789+-=()ni"))


def allowed(ch):
    o = ord(ch)
    return ch in "\n\t" or 0x20 <= o <= 0x7E or 0xC0 <= o <= 0x17F


def convert_text(s):
    """Apply the §4.6 conversions.  Returns (text, number of characters removed)."""
    if not s:
        return s or "", 0
    out, removed, in_math, i = [], 0, False, 0
    made = False   # the text so far ends with a math span made here: the next one joins it (never "$$")

    def put_math(cmd):
        nonlocal made
        if in_math:
            out.append(cmd)
            return
        if made and out and out[-1] == "$":
            out.pop()
            if out[-1][-1:].isalpha() and cmd[:1].isalpha():
                cmd = " " + cmd
            out.extend([cmd, "$"])
        else:
            out.extend(["$", cmd, "$"])
        made = True

    while i < len(s):
        ch = s[i]
        if ch in SUBS or ch in SUPS:
            table, mark = (SUBS, "_") if ch in SUBS else (SUPS, "^")
            j = i
            while j < len(s) and s[j] in table:
                j += 1
            put_math(mark + "{" + "".join(table[c] for c in s[i:j]) + "}")
            i = j
            continue
        if ch in MATHC:
            cmd = MATHC[ch]
            nxt = s[i + 1] if i + 1 < len(s) else ""
            if cmd[-1].isalpha() and (nxt.isalnum() and in_math):
                cmd += " "
            put_math(cmd)
            i += 1
            continue
        made = False
        if ch == "\\" and i + 1 < len(s):
            out.append(s[i:i + 2])
            i += 2
            continue
        if ch == "$":
            in_math = not in_math
            out.append(ch)
        elif ch in PLAIN:
            out.append(PLAIN[ch])
        elif ch in GREEK_LATIN:
            out.append(GREEK_LATIN[ch])
        elif allowed(ch):
            out.append(ch)
        else:
            removed += 1
        i += 1
    return "".join(out), removed


# ------------------------------------------------------------ the object
EMPTY = dict(type="TOSS-UP", subject="Biology", subcategory="", kind="SA", stem="", options=[], answer="",
             answer_text="", accept=[], reject=[], notes="", image=None, parts=[], dismissed=[])


def _str(v, field):
    if v is None:
        return ""
    if not isinstance(v, str):
        raise ApiError(400, "bad_question", field)
    return v


def _strs(v, field):
    if v is None:
        return []
    if not isinstance(v, list) or not all(isinstance(x, str) for x in v):
        raise ApiError(400, "bad_question", field)
    return v


class Removed:
    def __init__(self):
        self.n = 0

    def t(self, s):
        s, k = convert_text(s)
        self.n += k
        return s

    def l(self, xs):
        return [self.t(x) for x in xs]


def clean_part(p, i, rm):
    kind = p.get("kind") if p.get("kind") in PART_KINDS else "SA"
    return dict(label=chr(ord("A") + i) if i < 26 else f"P{i + 1}", kind=kind, stem=rm.t(_str(p.get("stem"), "parts")),
                options=rm.l(_strs(p.get("options"), "parts")), answer=rm.t(_str(p.get("answer"), "parts")).strip(),
                answer_text=rm.t(_str(p.get("answer_text"), "parts")), accept=rm.l(_strs(p.get("accept"), "parts")),
                reject=rm.l(_strs(p.get("reject"), "parts")))


def clean_dismissed(v):
    """Suggestions someone dismissed on this question: [{"k": what, "s": the text it was about}]."""
    out = []
    for d in v if isinstance(v, list) else []:
        if isinstance(d, dict) and isinstance(d.get("k"), str) and d["k"]:
            out.append({"k": d["k"][:200], "s": str(d.get("s") or "")[:400]})
    return out[:200]


def clean(q, rm=None):
    """Validate a question object from the browser or an import; returns (clean dict, removed count)."""
    rm = rm or Removed()
    typ = q.get("type")
    if typ not in ("TOSS-UP", "BONUS"):
        raise ApiError(400, "bad_question", "type")
    kind = q.get("kind")
    if kind not in KINDS:
        raise ApiError(400, "bad_question", "kind")
    subject = rm.t(_str(q.get("subject"), "subject")).strip() or "Biology"
    out = dict(type=typ, subject=subject, subcategory=rm.t(_str(q.get("subcategory"), "subcategory")).strip(),
               kind=kind, stem=rm.t(_str(q.get("stem"), "stem")), options=rm.l(_strs(q.get("options"), "options")),
               answer=rm.t(_str(q.get("answer"), "answer")).strip(), answer_text=rm.t(_str(q.get("answer_text"), "answer_text")),
               accept=rm.l(_strs(q.get("accept"), "accept")), reject=rm.l(_strs(q.get("reject"), "reject")),
               notes=rm.t(_str(q.get("notes"), "notes")), image=q.get("image"), parts=[],
               dismissed=clean_dismissed(q.get("dismissed")))
    if kind == "VISUAL":
        out["type"] = "BONUS"
        parts = q.get("parts") or []
        if not isinstance(parts, list):
            raise ApiError(400, "bad_question", "parts")
        out["parts"] = [clean_part(p if isinstance(p, dict) else {}, i, rm) for i, p in enumerate(parts)]
        # "Single question?": one part with no text of its own (the question's text is the main one, unlabelled)
        if len(parts) == 1 and isinstance(parts[0], dict) and parts[0].get("single"):
            out["parts"][0].update(single=True, stem="")
        out["options"], out["answer"], out["answer_text"] = [], "", ""
    else:
        out["image"] = None
    if out["image"] is not None and not isinstance(out["image"], int):
        raise ApiError(400, "bad_question", "image")
    if kind == "MC":
        out["options"] = (out["options"] + [""] * 4)[:4]
    if kind == "SA":
        out["options"] = []
    if kind != "MC":
        out["answer_text"] = ""
    return out, rm.n


def has_content(q):
    if q["stem"].strip() or q["answer"].strip() or any(o.strip() for o in q["options"]) or q.get("image"):
        return True
    return any(p["stem"].strip() or p["answer"].strip() or any(o.strip() for o in p["options"]) for p in q["parts"])


def unfinished(q):
    """A question the AI may not check yet (it never writes content): no question text, a missing answer, an empty
    choice or item, or a visual bonus without its image or parts.  Kept in step with editor.js `unfinished`."""
    def done(x):
        if not x["stem"].strip():
            return False
        opts = x.get("options") or []
        if x["kind"] == "SA":
            return bool(x["answer"].strip())
        if x["kind"] == "MC":
            return x["answer"] in ("W", "X", "Y", "Z") and len(opts) >= 4 and all(o.strip() for o in opts)
        if x["kind"] == "IDENTIFY":
            return len(opts) >= 2 and all(o.strip() for o in opts) and bool(x["answer"])
        if x["kind"] == "ORDER":
            return len(opts) >= 2 and all(o.strip() for o in opts) and len(set(x["answer"])) == len(opts)
        return True
    if q["kind"] == "VISUAL":
        parts = [{**p, "stem": q["stem"]} if p.get("single") else p for p in q["parts"]]
        return not q.get("image") or not q["stem"].strip() or not parts or not all(done(p) for p in parts)
    return not done(q)


def single(q):
    """A visual bonus with "Single question?": its one part, with the question's own text."""
    if q.get("kind") == "VISUAL" and len(q.get("parts") or []) == 1 and q["parts"][0].get("single"):
        return {**q["parts"][0], "stem": q["stem"]}
    return None


CHECK_FIELDS = ("type", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "parts", "image")
ALL_FIELDS = ("type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept",
              "reject", "notes", "image", "parts", "dismissed")


def check_hash(q):
    return sha256(canon({k: q.get(k) for k in CHECK_FIELDS}))[:16]


def content_key(q):
    return canon({k: q.get(k) for k in ALL_FIELDS})


def from_row(r):
    """DB row -> question object (plus metadata)."""
    q = dict(id=r["id"], type=r["type"], subject=r["subject"], subcategory=r["subcategory"], kind=r["kind"],
             stem=r["stem"], options=jload(r["options"], []), answer=r["answer"], answer_text=r["answer_text"],
             accept=jload(r["accept"], []), reject=jload(r["reject"], []), notes=r["notes"], image=r["image_id"],
             parts=jload(r["parts"], []), dismissed=jload(r.get("dismissed"), []) or [])
    return q


def to_cols(q):
    return dict(type=q["type"], subject=q["subject"], subcategory=q["subcategory"], kind=q["kind"], stem=q["stem"],
                options=jdump(q["options"]), answer=q["answer"], answer_text=q["answer_text"],
                accept=jdump(q["accept"]), reject=jdump(q["reject"]), notes=q["notes"], image_id=q["image"],
                parts=jdump(q["parts"]), dismissed=jdump(q.get("dismissed") or []))


def check_info(r):
    """The stored AI check of a row, with `stale` if the content changed since.  A toss-up rated for neg-bait only
    (the packet's batch rating) has just that."""
    if not r.get("checked_at"):
        if r.get("check_neg_bait") is not None:
            return dict(verdict=None, feedback="", type=None, subject=None, subcategory=None, also_accept=[],
                        neg_bait=r["check_neg_bait"], difficulty=r.get("check_difficulty"), at=None, stale=False,
                        model=None, thoughts="", suggested=None, prompt=False, override=False, dispute=None)
        return None
    q = from_row(r)
    h = check_hash(q)
    return dict(verdict=r["check_verdict"], feedback=_scrub(r["check_feedback"] or ""), type=r["check_type"],
                subject=r["check_subject"], subcategory=r["check_subcategory"],
                also_accept=jload(r["check_also_accept"], []), neg_bait=r["check_neg_bait"],
                difficulty=r["check_difficulty"], at=r["checked_at"], stale=r["check_hash"] != h,
                model=r.get("check_model"), thoughts=r.get("check_thoughts") or "",
                suggested=jload(r.get("check_answer"), None), prompt=bool(r.get("check_prompt")),
                override=bool(r.get("check_override")) and r.get("check_override") == h,
                dispute=jload(r.get("check_dispute"), None))


# ------------------------------------------------------------ numbering and pairing
def numbers(qs):
    n, out = 0, []
    for q in qs:
        if q["type"] == "TOSS-UP":
            n += 1
        out.append(max(n, 1))
    return out


def short_subject(s):
    return SUBJECT_SHORT.get(s, (s or "").upper())


def label(q, num):
    """"TU1 PHYS", "B1 PHYS": as in the editor."""
    return f"{'TU' if q['type'] == 'TOSS-UP' else 'B'}{num} {short_subject(q['subject'])}"


def pairing_warnings(qs, ignored=()):
    """§6.3 warnings, as [{"code", "labels": [...]}], over every slot (written or not, like the editor's red stars), less
    what the packet ignores ("subject", or "subject:<question id>")."""
    out = []
    ignored = set(ignored or ())
    empty = [q for q in qs if not q["stem"].strip()]
    live = [q for q in qs if q["stem"].strip()]
    nums = numbers(qs)
    skip = lambda code, qid: code in ignored or f"{code}:{qid}" in ignored
    for i, q in enumerate(qs):
        lab = label(q, nums[i])
        nxt = qs[i + 1] if i + 1 < len(qs) else None
        if q["type"] == "TOSS-UP" and (nxt is None or nxt["type"] == "TOSS-UP") and not skip("no_bonus", q.get("id")):
            out.append({"code": "tu_tu", "labels": [lab] + ([label(nxt, nums[i + 1])] if nxt else [])})
        if q["type"] == "BONUS" and (i == 0 or qs[i - 1]["type"] == "BONUS") and not skip("no_tossup", q.get("id")):
            out.append({"code": "b_b", "labels": ([label(qs[i - 1], nums[i - 1])] if i else []) + [lab]})
        if q["type"] == "TOSS-UP" and nxt and nxt["type"] == "BONUS" and nxt["subject"] != q["subject"] and not skip("subject", nxt.get("id")):
            out.append({"code": "subject", "labels": [lab, label(nxt, nums[i + 1])]})
    if empty:
        out.append({"code": "empty", "count": len(empty)})
    major = sum(1 for q in live if (q.get("check") or {}).get("verdict") == "Major Issues" and not q["check"]["stale"]
                and not q["check"].get("override"))
    unchecked = sum(1 for q in live if not q.get("check") or q["check"]["stale"])
    if major:
        out.append({"code": "major", "count": major})
    if unchecked:
        out.append({"code": "unchecked", "count": unchecked})
    return out


# ------------------------------------------------------------ CSV composition (§10.2)
MATH = re.compile(r"((?<!\\)\$.*?(?<!\\)\$)", re.S)


def upper_keep_math(s):
    return "".join(p if p and MATH.fullmatch(p) else p.upper() for p in MATH.split(s))


def mc_answer(q):
    if q.get("answer_text", "").strip():
        return q["answer_text"].strip()
    if q["answer"] in LETTERS and q["options"]:
        i = LETTERS.index(q["answer"])
        opt = q["options"][i] if i < len(q["options"]) else ""
        return f"{q['answer']}) {upper_keep_math(opt)}"
    return q["answer"]


def compose_answer(q):
    return mc_answer(q) if q["kind"] == "MC" else q["answer"]


def compose(q):
    """Question object -> (question, w, x, y, z, answer, accept, reject) CSV texts."""
    w = x = y = z = ""
    one = single(q)
    if one:   # a single-question visual bonus reads like any question (its choices written out, as in parts)
        lines = [q["stem"]]
        if one["kind"] == "MC":
            lines += [f"\t{L}) {o}" for L, o in zip(LETTERS, one["options"])]
        elif one["kind"] in ("IDENTIFY", "ORDER"):
            lines += [f"{k}) {o}" for k, o in enumerate(one["options"], 1)]
        return "\n".join(lines), "", "", "", "", compose_answer(one), "; ".join(one["accept"]), "; ".join(one["reject"])
    if q["kind"] == "VISUAL":
        lines = [q["stem"]]
        answers, acc, rej = [], [], []
        for p in q["parts"]:
            fmt = "Multiple Choice" if p["kind"] == "MC" else "Short Answer"
            lines.append(f"{p['label']}) {fmt}: {p['stem']}")
            if p["kind"] == "MC":
                lines += [f"\t{L}) {o}" for L, o in zip(LETTERS, p["options"])]
            elif p["kind"] in ("IDENTIFY", "ORDER"):
                lines += [f"\t{k}) {o}" for k, o in enumerate(p["options"], 1)]
            answers.append(f"{p['label']}) {compose_answer(p)}")
            acc += [f"{p['label']}) {a}" for a in p["accept"]]
            rej += [f"{p['label']}) {a}" for a in p["reject"]]
        return "\n".join(lines), "", "", "", "", "; ".join(answers), "; ".join(acc), "; ".join(rej)
    question = q["stem"]
    if q["kind"] in ("IDENTIFY", "ORDER"):
        question = "\n".join([q["stem"]] + [f"{k}) {o}" for k, o in enumerate(q["options"], 1)])
    if q["kind"] == "MC":
        w, x, y, z = (q["options"] + [""] * 4)[:4]
    return question, w, x, y, z, compose_answer(q), "; ".join(q["accept"]), "; ".join(q["reject"])


def search_body(q):
    bits = [q["stem"], *q["options"], q["answer"], q.get("answer_text", ""), *q["accept"], *q["reject"]]
    for p in q["parts"]:
        bits += [p["stem"], *p["options"], p["answer"], *p["accept"], *p["reject"]]
    return "\n".join(b for b in bits if b)


def fts_enabled(db):
    r = db.one("SELECT value FROM settings WHERE key = 'fts'")
    return bool(r and r["value"] == "true")


def reindex(db, qid, q=None, fts=None):
    if fts is None:
        fts = fts_enabled(db)
    if not fts:
        return
    db.run("DELETE FROM question_fts WHERE id = ?", qid)
    if q is not None:
        db.run("INSERT INTO question_fts (id, body) VALUES (?, ?)", qid, search_body(q))


def reindex_all(db):
    for r in db.all("SELECT * FROM questions"):
        reindex(db, r["id"], from_row(r), True)


def _scrub(fb):
    from .ai import scrub_feedback   # older checks still carry remarks about the answer's bracketed copy
    return scrub_feedback(fb) if "racket" in fb or "selected" in fb else fb
