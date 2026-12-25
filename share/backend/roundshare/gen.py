"""Generate (#/gen, not linked from the site's tabs): practice packets drawn from an outside public question bank (its
owner allows it and asks for no attribution, so the site never names it), kept apart from Roundshare's own questions:
they never enter the editor or a Roundshare packet.

* The bank: the CSV files of the bank's GitHub repository, fetched (`sync`) into one SQLite file on the Modal Volume
  (`gen/bank.sqlite`, queried directly, so no Turso reads), with each question's round stage (RR, early/mid/late DE,
  other, the bank's own rule), style (SA, MC, IDENTIFY, ORDER, VISUAL) and difficulty.  Pictures of visual bonuses are
  fetched when first needed (`gen/img/`, PNG for TeX).
* Read lists (Turso: `gen_batches`, `gen_read_items`): what each person has already read, as recorded additions (who
  added them, when; whole rounds of a set, or single question IDs), each removable whole or in part.  A generated packet
  adds its questions for everyone it was made for.
* Generated packets (`gen_packets`): the parameters, the question IDs in order, the PDF settings, who it was made for and
  who it is shared with.  Their PDFs are cached on the Volume (`gen/pdf/`) and dropped at the end of each season.
"""
import csv
import io
import json
import os
import random
import re
import sqlite3
import threading
import time

import httpx

from . import storage
from .util import ApiError, iso

REPO = "https://raw.githubusercontent.com/lightningale23/pts/main/"
FILES = {"questions.csv": "tournament", "doe-questions.csv": "doe", "practice-questions.csv": "practice", "visual-bonuses.csv": "visual"}
BANK = "gen/bank.sqlite"
COLS = ["id", "set", "year", "level", "round", "num", "type", "subject", "format", "question", "w", "x", "y", "z", "answer",
        "accept", "reject", "notes", "subcategory"]
STAGES = ["rr", "early", "mid", "late", "other"]
_lock = threading.Lock()
_conn = {}


# ------------------------------------------------------------------ the bank
def classify_round(label):
    """The bank's own rule for a round's stage (kept in step with its rounds.js)."""
    l = str(label or "").lower().strip()
    m = re.search(r"\d+", l)
    num = int(m.group()) if m else 0
    if not l:
        return "other", 0, False
    if re.search(r"^(rr|round[\s-]*robin|prelim\w*|seeding|pool|swiss)\b|^rr\d", l):
        return "rr", num, False
    if re.search(r"\b(finals?|championship|tiebreak\w*|(quarter|semi)[\s-]*finals?)\b|^finals?\d", l):
        return "final", num, False
    if re.match(r"^wild\s*card", l):
        return "elim", num, True
    if re.search(r"^(de|double[\s-]*elim\w*|playoffs?|elim\w*|se|single[\s-]*elim\w*|bracket|knockout|ko)\s*\d|^(de|se)\d", l):
        return "elim", num, False
    if re.match(r"^(round\s*)?\d+\b", l) and not re.search(r"replace|tiebreak|extra|backup|spare", l):
        return "numbered", num, False
    return "other", num, False


def stages_of(rows, rr_default=5):
    """{(set, round): stage} for every round of every set (numbered rounds: the first five are round robin)."""
    by_set = {}
    for r in rows:
        by_set.setdefault(r["set"], set()).add(r["round"])
    out = {}
    for s, rounds in by_set.items():
        elims, finals = [], []
        for lab in rounds:
            kind, n, early = classify_round(lab)
            if kind == "numbered":
                if n <= rr_default:
                    out[(s, lab)] = "rr"
                else:
                    elims.append((n, lab))
            elif kind == "elim":
                elims.append((-1000 + n if early else n, lab))
            elif kind == "final":
                finals.append(lab)
            else:
                out[(s, lab)] = "rr" if kind == "rr" else "other"
        elims.sort()
        m = len(elims)
        e = -(-m // 3)
        mid = -(-(m - e) // 2)
        for i, (_, lab) in enumerate(elims):
            out[(s, lab)] = "early" if i < e else "mid" if i < e + mid else "late"
        for lab in finals:
            out[(s, lab)] = "late"
    return out


ITEM = re.compile(r"^\s*\d+\)\s", re.M)


def style_of(r):
    if r.get("image"):
        return "VISUAL"
    if r["format"] == "Multiple Choice":
        return "MC"
    q = r["question"]
    if len(ITEM.findall(q)) >= 2:
        return "ORDER" if re.search(r"\b(order|rank|arrange|sequence)\b", q, re.I) else "IDENTIFY"
    return "SA"


BANK_V = 2   # the bank file's layout: a change rebuilds it at the next sync (2: full-text table)


def sync(force=False):
    """Fetch the bank's CSV files and rebuild gen/bank.sqlite (only when the files changed, unless forced)."""
    with _lock:
        meta = json.loads(storage.read("gen/meta.json") or b"{}")
        heads, changed = {}, force or not storage.read(BANK) or meta.get("v") != BANK_V
        with httpx.Client(timeout=120, follow_redirects=True) as c:
            for f in list(FILES) + ["difficulty.csv"]:
                r = c.head(REPO + "data/" + f)
                heads[f] = r.headers.get("etag", "")
                changed = changed or heads[f] != meta.get(f)
            if not changed:
                return {"changed": False}
            texts = {f: c.get(REPO + "data/" + f).text for f in list(FILES) + ["difficulty.csv"]}
        csv.field_size_limit(10 ** 9)
        # two passes over the files (little memory): the rounds of each set first (for their stages), then the rows
        def each():
            for f, bank in FILES.items():
                for r in csv.DictReader(io.StringIO(texts[f].lstrip("\ufeff"))):
                    r = {k: (r.get(k) or "") for k in COLS + ["image"]}
                    r["bank"] = bank
                    yield r
        st = stages_of({"set": r["set"], "round": r["round"]} for r in each())
        diff = {r["id"]: float(r["d"]) for r in csv.DictReader(io.StringIO(texts["difficulty.csv"])) if r.get("d") not in (None, "")}
        rows = each()
        tmp = storage.path(BANK + ".new")
        os.makedirs(os.path.dirname(tmp), exist_ok=True)
        if os.path.exists(tmp):
            os.remove(tmp)
        db = sqlite3.connect(tmp)
        db.execute("CREATE TABLE q (id TEXT PRIMARY KEY, bank TEXT, set_name TEXT, year TEXT, level TEXT, round TEXT, num INTEGER, "
                   "type TEXT, subject TEXT, format TEXT, question TEXT, w TEXT, x TEXT, y TEXT, z TEXT, answer TEXT, accept TEXT, "
                   "reject TEXT, notes TEXT, subcategory TEXT, image TEXT, stage TEXT, style TEXT, d REAL)")
        seen = set()
        for r in rows:
            if not r["id"] or r["id"] in seen:
                continue
            seen.add(r["id"])
            num = int(r["num"]) if str(r["num"]).isdigit() else 0
            db.execute("INSERT INTO q VALUES (" + ",".join("?" * 24) + ")",
                       (r["id"], r["bank"], r["set"], r["year"], r["level"], r["round"], num, r["type"].upper(), r["subject"],
                        r["format"], r["question"], r["w"], r["x"], r["y"], r["z"], r["answer"], r["accept"], r["reject"],
                        r["notes"], r["subcategory"], os.path.basename(r["image"]) if r["image"] else "",
                        st.get((r["set"], r["round"]), "other"), style_of(r), diff.get(r["id"])))
        for ix in ("subject", "set_name", "type", "bank"):
            db.execute(f"CREATE INDEX q_{ix} ON q({ix})")
        # full text, for the plagiarism check (similar.py)
        db.execute("CREATE VIRTUAL TABLE qfts USING fts5(id UNINDEXED, body)")
        db.execute("INSERT INTO qfts (id, body) SELECT id, question || ' ' || w || ' ' || x || ' ' || y || ' ' || z || ' ' || answer FROM q")
        db.commit()
        db.close()
        os.replace(tmp, storage.path(BANK))
        storage.write("gen/meta.json", json.dumps({**heads, "at": iso(), "count": len(seen), "v": BANK_V}).encode())
        _conn.clear()
        return {"changed": True, "count": len(seen)}


def bank():
    """A read-only connection to the bank (fetched the first time)."""
    c = _conn.get("db")
    if c and time.time() - _conn.get("checked", 0) < 600:
        return c
    if c:   # every 10 minutes, reopened (a Volume reloads only with no open files): another container's sync is seen
        with _lock:
            if _conn.get("db") is c:
                c.close()
                _conn.pop("db", None)
                try:
                    storage.hooks.get("reload", lambda: None)()
                except Exception:   # noqa: BLE001
                    pass
        c = _conn.get("db")
        if c:
            return c
    if not storage.read("gen/meta.json") or not os.path.exists(storage.path(BANK)):
        sync()
    c = sqlite3.connect(f"file:{storage.path(BANK)}?mode=ro", uri=True, check_same_thread=False)
    c.row_factory = sqlite3.Row
    _conn.update(db=c, checked=time.time(), mtime=os.path.getmtime(storage.path(BANK)))
    return c


def meta():
    """What the filters offer: banks, sets (with their rounds in order and how many questions), categories with their
    subcategories, levels, stages and styles."""
    c = bank()
    sets = {}
    for r in c.execute("SELECT set_name, bank, round, stage, COUNT(*) AS n FROM q GROUP BY set_name, round"):
        s = sets.setdefault(r["set_name"], {"name": r["set_name"], "bank": r["bank"], "rounds": [], "n": 0})
        s["rounds"].append({"round": r["round"], "stage": r["stage"], "n": r["n"]})
        s["n"] += r["n"]
    num = lambda x: [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", x["round"])]
    for s in sets.values():
        s["rounds"].sort(key=lambda x: (STAGES.index(x["stage"]), num(x)))
    subs = {}
    for r in c.execute("SELECT subject, subcategory, COUNT(*) AS n FROM q WHERE subcategory != '' GROUP BY subject, subcategory"):
        subs.setdefault(r["subject"], []).append([r["subcategory"], r["n"]])
    info = json.loads(storage.read("gen/meta.json") or b"{}")
    return {"sets": sorted(sets.values(), key=lambda s: s["name"]), "subcategories": subs,
            "subjects": [r[0] for r in c.execute("SELECT subject FROM q GROUP BY subject ORDER BY COUNT(*) DESC")],
            "count": info.get("count"), "synced": info.get("at")}


# ------------------------------------------------------------------ read lists
def read_ids(db, person_id):
    """Every question ID a person has read: single IDs, and every question of each round of a set they've read."""
    items = db.all("SELECT i.set_name, i.round, i.qid FROM gen_read_items i JOIN gen_batches b ON b.id = i.batch_id WHERE b.person_id = ?",
                   person_id)
    ids = {r["qid"] for r in items if r["qid"]}
    rounds = {(r["set_name"], r["round"]) for r in items if not r["qid"] and r["set_name"]}
    if rounds:
        c = bank()
        for s, rnd in rounds:
            ids.update(x[0] for x in c.execute("SELECT id FROM q WHERE set_name = ? AND round = ?", (s, rnd)))
    return ids


def add_reads(db, person_ids, added_by, rounds=(), qids=(), source="manual"):
    """One recorded addition per person: rounds [(set, round)] and single question IDs."""
    t = iso()
    rounds = list(dict.fromkeys((str(s), str(r)) for s, r in rounds))
    qids = list(dict.fromkeys(str(q).strip() for q in qids if str(q).strip()))
    if not rounds and not qids:
        return []
    out = []
    for pid in dict.fromkeys(person_ids):
        bid = db.run("INSERT INTO gen_batches (person_id, added_by, created_at, source) VALUES (?, ?, ?, ?)", pid, added_by, t, source).rowid
        db.many([("INSERT INTO gen_read_items (batch_id, set_name, round, qid) VALUES (?, ?, ?, NULL)", (bid, s, r)) for s, r in rounds] +
                [("INSERT INTO gen_read_items (batch_id, set_name, round, qid) VALUES (?, NULL, NULL, ?)", (bid, q)) for q in qids])
        out.append(bid)
    return out


# ------------------------------------------------------------------ generating
def candidates(params):
    """The bank's questions that pass the filters, as rows."""
    where, args = ["1"], []
    def any_of(col, vals):
        if vals:
            where.append(f"{col} IN ({','.join('?' * len(vals))})")
            args.extend(vals)
    # banks and sets are one choice: a question of any chosen bank or any chosen set (neither: the default banks)
    banks = [b for b in params.get("banks") or [] if b in FILES.values()]
    sets = [str(x) for x in params.get("sets") or []]
    if not banks and not sets:
        banks = ["tournament", "visual"]
    ors = []
    if banks:
        ors.append(f"bank IN ({','.join('?' * len(banks))})")
        args.extend(banks)
    if sets:
        ors.append(f"set_name IN ({','.join('?' * len(sets))})")
        args.extend(sets)
    where.append("(" + " OR ".join(ors) + ")")
    any_of("subject", params.get("subjects") or [])
    any_of("stage", [s for s in params.get("stages") or [] if s in STAGES])
    styles = [s for s in params.get("styles") or [] if s in ("SA", "MC", "IDENTIFY", "ORDER")]
    if styles:
        where.append(f"(style IN ({','.join('?' * len(styles))}) OR style = 'VISUAL')")
        args.extend(styles)
    levels = params.get("levels") or []
    if levels:
        conds = []
        if "HS" in levels:
            conds.append("level = 'HS'")
        if "MS" in levels:
            conds.append("level = 'MS'")
        if "other" in levels:
            conds.append("level NOT IN ('HS', 'MS')")
        where.append("(" + " OR ".join(conds or ["0"]) + ")")
    subs = params.get("subcategories") or {}
    for subj, names in subs.items():   # within a category, only these subcategories (other categories untouched)
        if names:
            where.append(f"(subject != ? OR subcategory IN ({','.join('?' * len(names))}))")
            args += [subj, *names]
    return bank().execute("SELECT * FROM q WHERE " + " AND ".join(where), args).fetchall()


def generate(db, params):
    """Question IDs for a packet: `count` slots of the category sequence (or random categories), each a toss-up and bonus
    pair (a real pair from one round when possible), or toss-ups only, or bonuses only; visual bonuses may stand in for
    bonuses.  Questions a person has read are left out for each person whose `unread` is on."""
    types = params.get("types") or {"tu": True, "b": True}
    vb = bool(types.get("vb"))
    want_tu, want_b = bool(types.get("tu")), bool(types.get("b")) or vb
    seen = set()
    for u in params.get("users") or []:
        if u.get("unread"):
            seen |= read_ids(db, int(u["id"]))
    rows = [r for r in candidates(params) if r["id"] not in seen]
    tus = [r for r in rows if r["type"] == "TOSS-UP" and r["style"] != "VISUAL"]
    bs = [r for r in rows if r["type"] == "BONUS" and (vb or r["style"] != "VISUAL") and (types.get("b") or r["style"] == "VISUAL")]
    subjects = params.get("subjects") or sorted({r["subject"] for r in rows})
    order = [s for s in (params.get("order") or subjects) if s in subjects] or subjects
    count = max(1, min(200, int(params.get("count") or 25)))
    rnd = random.Random(params.get("seed") or time.time())
    rnd.shuffle(tus)
    rnd.shuffle(bs)
    by = lambda xs: {s: [r for r in xs if r["subject"] == s] for s in subjects}
    T, B = by(tus), by(bs)
    pairs = {}
    for r in bs:   # a toss-up's own bonus (same round and number)
        pairs[(r["set_name"], r["round"], r["num"], r["subject"])] = r
    used, out = set(), []
    cycle = []
    for i in range(count * 4):
        if len(out) >= count:
            break
        if params.get("random"):   # random order, but each category once per round of categories (balanced)
            if not cycle:
                cycle = list(order)
                rnd.shuffle(cycle)
            s = cycle.pop()
        else:
            s = order[i % len(order)]
        if want_tu and want_b:
            t = next((x for x in T[s] if x["id"] not in used), None)
            if not t:
                continue
            b = pairs.get((t["set_name"], t["round"], t["num"], s))
            if not b or b["id"] in used:
                b = next((x for x in B[s] if x["id"] not in used), None)
            if not b:
                continue
            used |= {t["id"], b["id"]}
            out.append([t["id"], b["id"]])
        else:
            pool = T[s] if want_tu else B[s]
            x = next((x for x in pool if x["id"] not in used), None)
            if x:
                used.add(x["id"])
                out.append([x["id"]])
    return [q for unit in out for q in unit]


def known_ids(ids):
    """The bank's question IDs among these (any case), in order, once each."""
    ids = list(dict.fromkeys(i.strip() for i in ids if i and i.strip()))
    tries = list(dict.fromkeys(x for i in ids for x in (i, i.lower())))
    have = set()
    c = bank()
    for k in range(0, len(tries), 500):
        part = tries[k:k + 500]
        have |= {r[0] for r in c.execute(f"SELECT id FROM q WHERE id IN ({','.join('?' * len(part))})", part)}
    return list(dict.fromkeys(i if i in have else i.lower() for i in ids if i in have or i.lower() in have))


# ------------------------------------------------------------------ math that can't break the PDF
# The bank's math is written for KaTeX by many hands.  Text outside $...$ is escaped by the exporter anyway; a math
# span that could stop LaTeX (unbalanced braces, an unknown command, a stray $) is printed as plain text instead.
SAFE_CMDS = set("""frac dfrac tfrac cfrac sqrt times cdot div pm mp le leq ge geq ne neq lt gt approx sim simeq cong equiv propto
infty int iint iiint oint sum prod lim limsup liminf log ln lg exp sin cos tan sec csc cot arcsin arccos arctan sinh cosh
tanh coth max min sup inf det gcd lcm deg dim ker arg Pr partial nabla text textrm textbf textit textnormal textsf texttt
mathrm mathbf mathit mathbb mathcal mathsf mathtt mathfrak boldsymbol operatorname left right big Big bigg Bigg bigl bigr
Bigl Bigr middle circ rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow longrightarrow longleftarrow
longleftrightarrow Longrightarrow rightleftharpoons leftrightharpoons uparrow downarrow updownarrow Uparrow Downarrow to
gets mapsto implies iff overline underline hat bar vec dot ddot tilde widehat widetilde overrightarrow overleftarrow
underbrace overbrace ce pu quad qquad binom dbinom tbinom choose pmod bmod mod angle measuredangle perp parallel cup cap
bigcup bigcap in ni notin subset subseteq supset supseteq setminus emptyset varnothing forall exists nexists neg lnot
wedge vee land lor oplus otimes odot ell hbar langle rangle lfloor rfloor lceil rceil cdots ldots dots vdots ddots prime
ast star dagger ddagger triangle square boxed displaystyle textstyle scriptstyle begin end not ll gg ldots degree
underset overset stackrel substack phantom hspace mid nmid vert Vert lvert rvert lVert rVert backslash colon cdotp
alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma
varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
Re Im aleph imath jmath top bot neq leqslant geqslant lesssim gtrsim approxeq because therefore checkmark""".split())
SAFE_ENVS = {"matrix", "pmatrix", "bmatrix", "vmatrix", "Bmatrix", "array", "cases", "aligned", "align*", "gathered", "smallmatrix"}


def _math_ok(m):
    body = m[1:-1]
    if not body.strip() or "$" in body.replace("\\$", ""):
        return False
    depth = 0
    for i, ch in enumerate(body):
        if ch == "{" and (i == 0 or body[i - 1] != "\\"):
            depth += 1
        elif ch == "}" and (i == 0 or body[i - 1] != "\\"):
            depth -= 1
            if depth < 0:
                return False
    if depth:
        return False
    for c in re.findall(r"\\([A-Za-z]+)", body.replace("\\\\", " ")):
        if c not in SAFE_CMDS:
            return False
    for e in re.findall(r"\\(?:begin|end)\{([^}]*)\}", body):
        if e not in SAFE_ENVS:
            return False
    if "&" in body.replace("\\&", "") and "\\begin" not in body:
        return False
    return True


def texsafe(s, plain=False):
    """A field with every math span LaTeX can take as it is (others, or all with `plain`, become text)."""
    from .questions import convert_text
    s, _ = convert_text(s or "")
    parts = re.split(r"((?<!\\)\$.*?(?<!\\)\$)", s, flags=re.S)
    out = []
    for p in parts:
        if len(p) > 1 and p.startswith("$") and p.endswith("$"):
            p = p.replace("%", "\\%").replace("#", "\\#") if not plain else p
            if plain or not _math_ok(p):
                p = p[1:-1]
        else:
            p = p.replace("$", "\\$") if p.count("$") - p.count("\\$") else p   # a stray $ prints as one
        out.append(p)
    return "".join(out)


def _safe_question(q, plain=False):
    f = lambda x: texsafe(x, plain)
    q.update(stem=f(q.get("stem")), options=[f(o) for o in q.get("options") or []], answer=f(q.get("answer")),
             answer_text=f(q.get("answer_text")), accept=[f(a) for a in q.get("accept") or []],
             reject=[f(a) for a in q.get("reject") or []], notes=f(q.get("notes")))
    for p in q.get("parts") or []:
        p.update(stem=f(p.get("stem")), options=[f(o) for o in p.get("options") or []], answer=f(p.get("answer")),
                 accept=[f(a) for a in p.get("accept") or []], reject=[f(a) for a in p.get("reject") or []])
    return q


def questions(ids, plain=False):
    """The bank's rows as Roundshare question objects, in order (a visual bonus is one question with its picture)."""
    from .importer import row_to_question
    if not ids:
        return []
    c = bank()
    rows = {r["id"]: r for r in c.execute(f"SELECT * FROM q WHERE id IN ({','.join('?' * len(ids))})", list(ids))}
    out = []
    for i in ids:
        r = rows.get(i)
        if not r:
            continue
        d = {k: r[k] or "" for k in ("level", "round", "type", "subject", "format", "question", "w", "x", "y", "z", "answer",
                                     "accept", "reject", "notes", "subcategory", "style")}
        if r["image"]:
            q, _ = row_to_question({**d, "format": "Short Answer"})
            q.update(kind="VISUAL", type="BONUS", image=None, image_name=r["image"], stem=r["question"], options=[], answer="", accept=[], reject=[],
                     parts=[{"label": "A", "kind": "SA", "stem": "", "options": [], "answer": r["answer"], "answer_text": "",
                             "accept": [a for a in re.split(r"\s*[;|]\s*", r["accept"] or "") if a], "reject": [], "single": True}])
        else:
            q, _ = row_to_question(d)
        q.update(id=r["id"], set_name=r["set_name"], round=r["round"], num=r["num"], stage=r["stage"], bank=r["bank"], level=r["level"],
                 difficulty_d=r["d"], check=None, author_name="", author_initials="")
        out.append(_safe_question(q, plain))
    return out


def image_png(name):
    """A visual bonus's picture as PNG (fetched once, kept on the Volume)."""
    name = os.path.basename(str(name))
    if not re.fullmatch(r"[\w.-]+", name):
        return None
    rel = f"gen/img/{os.path.splitext(name)[0]}.png"
    data = storage.read(rel)
    if data:
        return data
    r = httpx.get(REPO + "data/visuals/" + name, timeout=60, follow_redirects=True)
    if r.status_code != 200:
        return None
    from PIL import Image
    im = Image.open(io.BytesIO(r.content))
    buf = io.BytesIO()
    im.convert("RGB").save(buf, "PNG", optimize=True)
    storage.write(rel, buf.getvalue())
    return buf.getvalue()
