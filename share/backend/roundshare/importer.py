"""Import (§8): CSV and TeX rows -> question objects, ZIP images, and the local text parser."""
import csv
import io
import posixpath
import re
import sys
import zipfile

from . import exporter  # noqa: F401  (puts ScienceBowl on sys.path)
import ScienceBowl as SB  # noqa: E402

from .questions import LETTERS, clean, convert_text, upper_keep_math  # noqa: E402
from .util import SUBJECTS, ApiError  # noqa: E402

ITEM = re.compile(r"^(\d+)\) (.*)$")
PART = re.compile(r"^([A-Z])\) (Short Answer|Multiple Choice): ?(.*)$")
CHOICE = re.compile(r"^([WXYZ])\) ?(.*)$")
ORDER_WORDS = re.compile(r"^\s*(order|rank|arrange)\b|\bin order\b", re.I)


def is_order(stem):
    return bool(ORDER_WORDS.search(stem))


def split_list(s):
    return [x.strip() for x in re.split(r";\s+", s) if x.strip()] if s and s.strip() else []


def split_by_label(s):
    """'A) X; B) Y' -> {'A': 'X', 'B': 'Y'}"""
    out = {}
    for piece in re.split(r";\s*(?=[A-Z]\)\s)", s or ""):
        m = re.match(r"^\s*([A-Z])\)\s*(.*)$", piece, re.S)
        if m:
            out.setdefault(m.group(1), []).append(m.group(2).strip())
    return out


def list_answer(ans, order):
    """'2, 3, 1' -> '231', '1 AND 3' -> '13', '3 ONLY' -> '3', 'NONE OF THEM' -> 'NONE'."""
    a = re.sub(r"\([^)]*\)", "", ans).strip().upper()
    if re.match(r"^(NONE)\b", a):
        return "NONE"
    if re.match(r"^(ALL)\b", a):
        return "ALL"
    digits = re.findall(r"\d+", a)
    if not digits:
        return None
    if order:
        return "".join(digits)
    return "".join(sorted(set(digits), key=int))


def mc_from_answer(ans, options):
    m = re.match(r"^\s*\(?([WXYZ])\)?(?:[).:\s]\s*(.*))?$", ans.strip(), re.S)
    if not m:
        # an answer that is just the text of a choice
        for i, o in enumerate(options):
            if o and ans.strip().upper() == upper_keep_math(o).upper():
                return LETTERS[i], ""
        return None, ""
    letter, text = m.group(1), (m.group(2) or "").strip()
    auto = upper_keep_math(options[LETTERS.index(letter)]) if LETTERS.index(letter) < len(options) else ""
    return letter, ("" if not text or text == auto else f"{letter}) {text}")


def row_to_question(row):
    """One CSV row (ScienceBowl columns) -> (question object, flags)."""
    flags = []
    typ = "BONUS" if row.get("type", "").upper().startswith("B") else "TOSS-UP"
    subject = row.get("subject", "").strip() or "Biology"
    if subject not in SUBJECTS:
        flags.append("unknown_subject")
    text = row.get("question", "")
    q = dict(type=typ, subject=subject, subcategory=row.get("subcategory", ""), kind="SA", stem=text, options=[],
             answer=row.get("answer", "").strip(), answer_text="", accept=split_list(row.get("accept", "")),
             reject=split_list(row.get("reject", "")), notes=row.get("notes", ""), image=None, parts=[])
    if row.get("image", "").strip():
        q.update(kind="VISUAL", type="BONUS", options=[], answer="", accept=[], reject=[])
        lines = text.split("\n")
        lead, parts, cur = [], [], None
        for ln in lines:
            m = PART.match(ln)
            if m:
                cur = dict(label=m.group(1), kind="MC" if m.group(2) == "Multiple Choice" else "SA", stem=m.group(3),
                           options=[], answer="", answer_text="", accept=[], reject=[])
                parts.append(cur)
                continue
            if cur is not None and ln.startswith("\t"):
                body = ln[1:]
                mc, mi = CHOICE.match(body), ITEM.match(body)
                if cur["kind"] == "MC" and mc:
                    cur["options"].append(mc.group(2))
                    continue
                if mi:
                    cur["options"].append(mi.group(2))
                    continue
            if cur is None:
                lead.append(ln)
            else:
                cur["stem"] += "\n" + ln
        q["stem"] = "\n".join(lead)
        answers = split_by_label(row.get("answer", ""))
        acc, rej = split_by_label(row.get("accept", "")), split_by_label(row.get("reject", ""))
        for p in parts:
            a = (answers.get(p["label"]) or [""])[0]
            if p["kind"] == "MC":
                p["options"] = (p["options"] + [""] * 4)[:4]
                letter, at = mc_from_answer(a, p["options"])
                p["answer"], p["answer_text"] = letter or a, at
            elif p["options"]:
                p["kind"] = "ORDER" if is_order(p["stem"]) else "IDENTIFY"
                p["answer"] = list_answer(a, p["kind"] == "ORDER") or a
            else:
                p["answer"] = a
            p["accept"] = acc.get(p["label"], [])
            p["reject"] = rej.get(p["label"], [])
        if not parts:
            flags.append("couldnt_parse")
        q["parts"] = parts
    elif row.get("format", "") == "Multiple Choice":
        q["kind"] = "MC"
        q["options"] = [row.get(c, "") for c in "wxyz"]
        letter, at = mc_from_answer(q["answer"], q["options"])
        if letter:
            q["answer"], q["answer_text"] = letter, at
        else:
            flags.append("couldnt_parse")
    else:
        body, opts = SB.split_options(text)
        style = (row.get("style") or "").upper()   # a hint some sources give (IDENTIFY, ORDER)
        if opts:
            stem = "\n".join(body)
            order = style == "ORDER" or (style != "IDENTIFY" and is_order(stem))
            la = list_answer(q["answer"], order)   # "2, 3, 1", "1 and 3 only", "NONE OF THEM" ...
            if la and (la in ("NONE", "ALL") or all(1 <= int(d) <= len(opts) for d in la)):
                q.update(kind="ORDER" if order else "IDENTIFY", stem=stem, options=opts, answer=la)
    obj, removed = clean(q)
    if removed:
        flags.append("removed_chars")
    return obj, flags


def read_csv_text(text):
    rows = list(csv.DictReader(io.StringIO(text.lstrip("﻿"))))
    for r in rows:
        for c in SB.COLUMNS:
            r.setdefault(c, "")
            r[c] = r[c] or ""
    return rows


def read_tex_text(text):
    old, sys.stderr = sys.stderr, io.StringIO()
    try:
        return SB.tex_to_rows(text)
    except (ValueError, IndexError):
        return []
    finally:
        sys.stderr = old


def rows_to_staged(rows):
    out = []
    for r in rows:
        q, flags = row_to_question(r)
        out.append({"q": q, "flags": flags, "round": r.get("round", ""), "set": r.get("set", ""),
                    "level": r.get("level", ""), "image_path": r.get("image", "").strip(), "id": r.get("id", "").strip(),
                    "author": (r.get("author") or "").strip().lower()})
    return out


def read_zip(data):
    """A ZIP from a CSV or TeX export: returns (rows, {path inside zip: bytes})."""
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ApiError(400, "bad_zip")
    files = {n: z.read(n) for n in z.namelist() if not n.endswith("/") and z.getinfo(n).file_size < 25 * 1024 * 1024}
    rows = []
    csvs = [n for n in files if n.lower().endswith(".csv")]
    texs = [n for n in files if n.lower().endswith(".tex") and posixpath.basename(n) not in ("Main.tex", "PacketList.tex")
            and not posixpath.basename(n).startswith("Main-")]
    for n in sorted(csvs):
        rows += read_csv_text(files[n].decode("utf-8", "replace"))
    if not csvs:
        for n in sorted(texs):
            rows += read_tex_text(files[n].decode("utf-8", "replace"))
    return rows, files


def match_image(path, files):
    if not path:
        return None
    path = path.replace("\\", "/")
    for n in files:
        if n == path or n.endswith("/" + path) or posixpath.basename(n) == posixpath.basename(path):
            return files[n]
    return None


# ------------------------------------------------------------ local text parser (§8.3)
SUBJECT_ALIASES = {"bio": "Biology", "biology": "Biology", "life science": "Biology", "chem": "Chemistry",
                   "chemistry": "Chemistry", "ess": "Earth and Space", "earth and space": "Earth and Space",
                   "earth science": "Earth and Space", "earth & space": "Earth and Space", "astronomy": "Earth and Space",
                   "phys": "Physics", "physics": "Physics", "math": "Mathematics", "mathematics": "Mathematics",
                   "energy": "Energy", "general science": "Energy"}
MARKER = re.compile(r"(?im)^[ \t]*(?:#+[ \t]*)?(?:\*\*|__)?[ \t]*(visual[ \t]+bonus|toss[- ]?up|bonus|tu)\b[ \t]*(?:\*\*|__)?[ \t]*:?")
LEADIN = re.compile(r"^\s*(?:\*\*)?\s*(\d+)\s*[).:]?\s*(?:\*\*)?\s*([A-Za-z&][A-Za-z& ]*?)\s*-{1,2}\s*"
                    r"(short answer|multiple choice)\s*(?:\*\*)?\s*:?", re.I)
ANSWER = re.compile(r"(?i)\b(?:answer|ans)\s*:")
UNITS = [(r"m/s\^?2|m/s²|meters? per second squared", "meters per second squared"), (r"m/s", "meters per second"),
         (r"km/h", "kilometers per hour"), (r"kg", "kilograms"), (r"mL", "milliliters"), (r"L", "liters"),
         (r"atm", "atmospheres"), (r"°C", "degrees Celsius"), (r"°F", "degrees Fahrenheit"),
         (r"K", "kelvin"), (r"kJ", "kilojoules"), (r"J", "joules"), (r"N", "newtons"), (r"cm", "centimeters"),
         (r"mm", "millimeters"), (r"km", "kilometers"), (r"g", "grams"), (r"mol", "moles"), (r"Hz", "hertz"),
         (r"W", "watts"), (r"V", "volts"), (r"Pa", "pascals"), (r"kPa", "kilopascals")]
ELEMENTS = set("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr "
               "Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W "
               "Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm".split())
NOT_FORMULAS = {"SN1", "SN2", "E1", "E2", "CO1", "NO1"}
FORMULA = re.compile(r"(?<![\w$\\{])((?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*){2,})(\^?\d*[+-])?(?![\w}])")


def guides(s):
    s = re.sub(r"\*\*\[\s*[\"“”]?(.*?)[\"“”]?\s*\]\*\*", r"(read: \1)", s)
    s = re.sub(r"\*\[\s*[\"“”]?(.*?)[\"“”]?\s*\]\*", r"(read: \1)", s)
    s = re.sub(r"\[\s*[\"“”](.*?)[\"“”]\s*\]", r"(read: \1)", s)
    return s


def outside_math(s, fn):
    parts = re.split(r"((?<!\\)\$.*?(?<!\\)\$)", s, flags=re.S)
    return "".join(p if i % 2 else fn(p) for i, p in enumerate(parts))


def money(s):
    """`$2 to play` -> `\\$2 to play` when the dollar sign has no closing partner nearby."""
    out, i = [], 0
    while i < len(s):
        if s[i] == "$" and (i == 0 or s[i - 1] != "\\") and re.match(r"\$\d[\d,]*(\.\d+)?(?=[\s.,;:!?)]|$)", s[i:]):
            nxt = s.find("$", i + 1)
            if nxt < 0 or re.match(r"\$\d[\d,]*(\.\d+)?(?=[\s.,;:!?)]|$)", s[nxt:]) or nxt - i > 60:
                out.append("\\$")
                i += 1
                continue
        out.append(s[i])
        i += 1
    return "".join(out)


def units(s):
    def fix(p):
        for pat, word in UNITS:
            p = re.sub(r"(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s?(?:" + pat + r")(?![\w/])",
                       lambda m: m.group(1) + " " + (word[:-1] if m.group(1) == "1" and word.endswith("s")
                                                     and word not in ("hertz", "kelvin") else word), p)
        return p
    return outside_math(s, fix)


def chem(s):
    def fix(p):
        def rep(m):
            body, charge = m.group(1), m.group(2) or ""
            syms = re.findall(r"[A-Z][a-z]?", body)
            if (not re.search(r"\d", body + charge) or not all(x in ELEMENTS for x in syms)
                    or body in NOT_FORMULAS):
                return m.group(0)
            return "$\\ce{" + body + charge.replace("^", "^") + "}$"
        return FORMULA.sub(rep, p)
    return outside_math(s, fix)


def mathlike(s):
    found = []
    outside_math(s, lambda p: found.append(bool(re.search(r"\^|\bsqrt\b|\b[a-z]\s?\(\s?[a-z0-9]\s?\)\s?=|\\[a-z]+", p))) or p)
    return any(found)


def fix_text(s):
    s = guides(s)
    s = units(s)
    s, _ = convert_text(s)
    s = money(s)
    s = chem(s)
    return re.sub(r"[ \t]+", " ", s).strip()


def parse_answer(sec):
    acc, rej, notes = [], [], []

    def take(m):
        word, body = m.group(1).upper(), m.group(2).strip()
        items = [x.strip() for x in re.split(r";\s*|,?\s+OR\s+", body) if x.strip()]
        if word.startswith("ACCEPT"):
            acc.extend(items)
        elif word in ("REJECT", "DO NOT ACCEPT"):
            rej.extend(items)
        else:
            notes.append(body)
        return ""
    sec = re.sub(r"\(\s*(ACCEPT|REJECT|DO NOT ACCEPT|NOTE)\s*:\s*((?:[^()]|\([^()]*\))*)\)", take, sec, flags=re.I)
    return sec.strip(), acc, rej, notes


def parse_block(marker, body):
    """One question's text -> (question object or None, needs_ai)."""
    typ = "BONUS" if "bonus" in marker.lower() else "TOSS-UP"
    visual = "visual" in marker.lower()
    text = re.sub(r"[–—]", "-", body).strip().strip("*").strip()
    num, subject, fmt = None, None, None
    m = LEADIN.match(text)
    if m:
        num, subject, fmt = int(m.group(1)), m.group(2).strip(), m.group(3).lower()
        text = text[m.end():].strip()
    subject = SUBJECT_ALIASES.get((subject or "").lower(), subject or "Biology")
    am = ANSWER.search(text)
    if not am or visual:
        return None, True
    qtext, asec = text[:am.start()].strip(), text[am.end():].strip()
    asec = asec.split("\n\n")[0].strip()
    ans, acc, rej, notes = parse_answer(asec)
    q = dict(type=typ, subject=subject, subcategory="", kind="SA", stem=qtext, options=[], answer=ans,
             answer_text="", accept=acc, reject=rej, notes=" ".join(notes), image=None, parts=[])
    needs = False
    # choices W) X) Y) Z), on separate lines or one line
    pos = [re.search(r"(?:^|\s)" + L + r"\)\s", qtext) for L in LETTERS]
    if all(pos) and all(pos[i].start() < pos[i + 1].start() for i in range(3)):
        starts = [p.start() for p in pos] + [len(qtext)]
        q["stem"] = qtext[:starts[0]].strip()
        q["options"] = [re.sub(r"^\s*[WXYZ]\)\s*", "", qtext[starts[i]:starts[i + 1]]).strip().rstrip(".")
                        for i in range(4)]
        q["kind"] = "MC"
        letter, at = mc_from_answer(ans, q["options"])
        if not letter:
            needs = True
        else:
            q["answer"], q["answer_text"] = letter, at
    elif any(pos) or fmt == "multiple choice":
        needs = True
    else:
        items = list(re.finditer(r"(?:^|\s)(\d+)\)\s", qtext))
        nums = [int(i.group(1)) for i in items]
        if len(items) >= 2 and nums == list(range(1, len(nums) + 1)):
            starts = [i.start() for i in items] + [len(qtext)]
            stem = qtext[:starts[0]].strip()
            opts = [re.sub(r"^\s*\d+\)\s*", "", qtext[starts[i]:starts[i + 1]]).strip().rstrip(".")
                    for i in range(len(items))]
            kind = "ORDER" if is_order(stem) else "IDENTIFY"
            la = list_answer(ans, kind == "ORDER")
            if la is None:
                needs = True
            else:
                q.update(kind=kind, stem=stem, options=[o[:1].upper() + o[1:] for o in opts], answer=la)
                if la == "ALL" or (la.isdigit() and kind == "IDENTIFY" and la == "".join(map(str, range(1, len(opts) + 1)))):
                    q["answer"] = "ALL"
                q["accept"] = [a for a in q["accept"] if a.upper() != "ALL"]
    if not q["answer"]:
        needs = True
    for k in ("stem", "answer", "answer_text", "notes"):
        q[k] = fix_text(q[k])
    q["options"] = [fix_text(o) for o in q["options"]]
    q["accept"] = [fix_text(a) for a in q["accept"]]
    q["reject"] = [fix_text(a) for a in q["reject"]]
    if q["kind"] == "SA":
        q["answer"] = upper_keep_math(q["answer"]) if q["answer"] == q["answer"].upper() else q["answer"]
    if mathlike(q["stem"]) or any(mathlike(o) for o in q["options"]):
        needs = True
    obj, _ = clean(q)
    obj["num"] = num
    return obj, needs


def parse_paste(text):
    """Raw text -> staged rows: [{"q", "flags", "raw", "needs_ai"}].  Never drops a question."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    marks = list(MARKER.finditer(text))
    out = []
    if not marks:
        if text.strip():
            out.append(_raw(text.strip()))
        return out
    for i, m in enumerate(marks):
        end = marks[i + 1].start() if i + 1 < len(marks) else len(text)
        raw = text[m.start():end].strip()
        q, needs = parse_block(m.group(1), text[m.end():end])
        if q is None:
            row = _raw(raw, "BONUS" if "bonus" in m.group(1).lower() else "TOSS-UP")
            row["needs_ai"] = True
            out.append(row)
        else:
            out.append({"q": q, "flags": [], "raw": raw, "needs_ai": needs})
    return out


def _raw(raw, typ="TOSS-UP"):
    q, _ = clean(dict(type=typ, subject="Biology", kind="SA", stem=convert_text(raw)[0]))
    return {"q": q, "flags": ["couldnt_parse"], "raw": raw, "needs_ai": True}


def raw_row(text):
    return _raw(text)


def ai_result(got):
    """The customizable parse prompt's object -> {rows, changes, applied, cannot}; changes and applied point at rows."""
    items = [x for x in got.get("questions") or [] if isinstance(x, dict)]
    refs = {str(x.get("ref")): i for i, x in enumerate(items) if x.get("ref")}
    ok = lambda e: isinstance(e, dict) and str(e.get("ref")) in refs
    kinds = lambda e: [str(k) for k in e.get("kinds") or []]
    return {"rows": ai_rows(items),
            "changes": [{"row": refs[str(e["ref"])], "kinds": kinds(e), "reason": str(e.get("reason") or "")[:500],
                         "fields": e["fields"] if isinstance(e.get("fields"), dict) else {}}
                        for e in got.get("changes") or [] if ok(e)],
            "applied": [{"row": refs[str(e["ref"])], "kinds": kinds(e), "reason": str(e.get("reason") or "")[:500],
                         "before": e["before"] if isinstance(e.get("before"), dict) else {}}
                        for e in got.get("applied") or [] if ok(e)],
            "cannot": [str(c.get("note") or "")[:500] for c in got.get("cannot") or [] if isinstance(c, dict)]}


_KEYS = {"question": "stem", "text": "stem", "prompt": "stem", "body": "stem", "choices": "options", "items": "options",
         "answers": "answer", "correct": "answer", "key": "answer", "category": "subject", "format": "kind",
         "accepts": "accept", "also_accept": "accept", "rejects": "reject", "note": "notes", "subject_area": "subject"}
_SUBJECTS = {"math": "Mathematics", "maths": "Mathematics", "mathematics": "Mathematics", "bio": "Biology", "biology": "Biology",
             "chem": "Chemistry", "chemistry": "Chemistry", "phys": "Physics", "physics": "Physics", "energy": "Energy",
             "ess": "Earth and Space", "earth and space": "Earth and Space", "earth & space": "Earth and Space",
             "earth and space science": "Earth and Space", "earth science": "Earth and Space", "astronomy": "Earth and Space"}


def normalize_item(a):
    """An AI chat's question object, forgiven its usual slips: other key names ("question", "choices"), "Toss-up" or "TU",
    "Multiple Choice", choices as an object or with their letters, an MC answer written "W) TEXT", list answers "1, 3",
    subjects like "Math", and stray spaces."""
    a = {(_KEYS.get(str(k).strip().lower(), str(k).strip().lower())): v for k, v in a.items()}
    t = re.sub(r"[^a-z]", "", str(a.get("type") or "").lower())
    a["type"] = "BONUS" if t.startswith("b") or t == "vb" or "visual" in t else "TOSS-UP"
    k = re.sub(r"[^a-z]", "", str(a.get("kind") or "").lower())
    a["kind"] = {"mc": "MC", "multiplechoice": "MC", "sa": "SA", "shortanswer": "SA", "identify": "IDENTIFY", "order": "ORDER",
                 "ordering": "ORDER", "visual": "VISUAL", "visualbonus": "VISUAL"}.get(k, "SA")
    subj = str(a.get("subject") or "").strip()
    a["subject"] = _SUBJECTS.get(subj.lower(), subj)
    opts = a.get("options")
    if isinstance(opts, dict):
        opts = [opts[x] for x in sorted(opts)]
    if isinstance(opts, list):
        lab = re.compile(r"^\s*(?:[WXYZ]|[1-9])\s*[.):]\s+")
        if a["kind"] == "MC" or all(isinstance(o, str) and lab.match(o) for o in opts if o):
            opts = [lab.sub("", o, 1) if isinstance(o, str) else o for o in opts]
        a["options"] = [o.strip() if isinstance(o, str) else o for o in opts]
    ans = a.get("answer")
    if isinstance(ans, list):
        ans = "".join(str(x) for x in ans) if a["kind"] in ("IDENTIFY", "ORDER") else ", ".join(str(x) for x in ans)
    ans = str(ans if ans is not None else "").strip()
    if a["kind"] == "MC":
        m = re.match(r"^\(?([WXYZ])\)?(?:[.):\s]\s*(.*))?$", ans, re.S | re.I)
        if m:
            ans = m.group(1).upper()
            if m.group(2) and not a.get("answer_text"):
                a["answer_text"] = ""   # the site writes the choice itself
    elif a["kind"] in ("IDENTIFY", "ORDER") and re.fullmatch(r"[\d,\s;and]+", ans):
        ans = re.sub(r"\D", "", ans)
    a["answer"] = ans
    for f in ("stem", "notes", "subcategory"):
        if isinstance(a.get(f), str):
            a[f] = a[f].strip()
    for f in ("accept", "reject"):
        if isinstance(a.get(f), str):
            a[f] = [x.strip() for x in re.split(r";|\n", a[f]) if x.strip()]
    return a


def ai_rows(items):
    """The paste-parsing prompt's JSON objects -> staged rows."""
    out = []
    items = [normalize_item(a) if isinstance(a, dict) and ("stem" in a or "question" in a or "text" in a) else a for a in items]
    for a in items:
        if "raw" in a and "type" not in a:
            out.append(_raw(a["raw"]))
            continue
        try:
            q, removed = clean({**a, "answer_text": a.get("answer_text", ""), "image": None})
        except ApiError:
            out.append(_raw(str(a)))
            continue
        flags = [f for f in (a.get("flags") or []) if isinstance(f, str)]
        rnd = a.get("round")
        who = a.get("author")
        out.append({"q": q, "flags": flags, "raw": "", "needs_ai": False, "ai": True,
                    "author": str(who).strip().lower()[:40] if isinstance(who, str) and who.strip() else "",
                    "round": str(rnd).strip()[:60] if isinstance(rnd, (str, int)) and str(rnd).strip() else ""})
    return out
