"""Export: CSV (§10.2), TeX ZIP (§10.3-10.4) and PDF (§10.5)."""
import csv
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from datetime import timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import ScienceBowl as SB  # noqa: E402

from . import storage  # noqa: E402
from .db import jload  # noqa: E402
from .questions import check_info, compose, compose_answer, from_row, numbers, pairing_warnings  # noqa: E402
from .util import ApiError, canon, iso, now, parse_iso, season_end_year, sha256, slugify  # noqa: E402

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXTRA = ["author", "difficulty", "neg_bait", "check"]
FONTS = [f"{fam}{n}" for fam in ("serif", "sans") for n in range(1, 6)]
DEFAULT_SETTINGS = dict(logo=None, discord=True, toptext="", font="serif1", size=11, paper="white",
                        greyscale=False, ids=False, date=False, difficulty=False, tags=False, answers=True,
                        authors="initials", subcategories=False,
                        color1="674EA7", color2="0B5394")
hooks = {"compile": None}   # app.py: run LaTeX in the TeX image (tex_compile.remote)


def clean_settings(s):
    s = {**DEFAULT_SETTINGS, **{k: v for k, v in (s or {}).items() if k in DEFAULT_SETTINGS}}
    s["font"] = s["font"] if s["font"] in FONTS else "serif1"
    s["size"] = 12 if str(s["size"]) == "12" else 11
    s["paper"] = "cream" if s["paper"] == "cream" else "white"
    s["toptext"] = str(s["toptext"] or "").replace("\n", " ")[:300]
    for k in ("discord", "greyscale", "ids", "date", "difficulty", "tags", "subcategories"):
        s[k] = bool(s[k])
    s["answers"] = "end" if s["answers"] == "end" else bool(s["answers"])   # under each question, a key at the end, or none
    s["authors"] = s["authors"] if s["authors"] in ("none", "usernames", "initials") else "none"
    s["logo"] = s["logo"] if isinstance(s["logo"], int) else None
    for k in ("color1", "color2"):
        c = str(s[k] or "").lstrip("#").upper()
        s[k] = c if len(c) == 6 and all(ch in "0123456789ABCDEF" for ch in c) else DEFAULT_SETTINGS[k]
    return s


def tint(hexcolor, k=0.16):
    """The pale version of a color used behind answers and rules (16% color on white)."""
    r, g, b = (int(hexcolor[i:i + 2], 16) for i in (0, 2, 4))
    return "".join(f"{round(255 - (255 - c) * k):02X}" for c in (r, g, b))


# ------------------------------------------------------------ loading
def load_packets(db, pkts):
    """Attach questions (objects with check info and author name) and captains to packet dicts."""
    if not pkts:
        return pkts
    ids = [p["id"] for p in pkts]
    marks = ",".join("?" * len(ids))
    rows = db.all(f"SELECT q.*, a.username AS author_name, a.initials AS author_initials FROM questions q LEFT JOIN people a ON a.id = q.author_id "
                  f"WHERE q.packet_id IN ({marks}) ORDER BY q.packet_id, q.position", *ids)
    by = {p["id"]: p for p in pkts}
    for p in pkts:
        p["questions"] = []
    for r in rows:
        q = from_row(r)
        q["check"] = check_info(r)
        q["author_name"] = r["author_name"] or ""
        q["author_initials"] = r["author_initials"] or ""
        by[r["packet_id"]]["questions"].append(q)
    schools = {p["school_id"] for p in pkts}
    caps = db.all(f"SELECT school_id, discord FROM people WHERE role = 'captain' AND deleted_at IS NULL AND discord IS NOT NULL "
                  f"AND school_id IN ({','.join('?' * len(schools))}) ORDER BY username", *schools)
    tags = db.all(f"SELECT pt.packet_id, t.name FROM packet_tags pt JOIN tags t ON t.id = pt.tag_id "
                  f"WHERE pt.packet_id IN ({marks}) ORDER BY t.name", *ids)
    for p in pkts:
        p["contacts"] = [c["discord"] for c in caps if c["school_id"] == p["school_id"]]
        p["tags"] = [t["name"] for t in tags if t["packet_id"] == p["id"]]
    return pkts


def packet_content_hash(p):
    return sha256(canon([{k: q.get(k) for k in ("id", "type", "subject", "subcategory", "kind", "stem", "options",
                                                 "answer", "answer_text", "accept", "reject", "notes", "image", "parts",
                                                 "author_name", "author_initials")}
                         for q in p["questions"]] + [p["name"], p["level"], p.get("difficulty"), p.get("print_difficulty"),
                                                     p.get("school_name"), p.get("tags")]))[:20]


# ------------------------------------------------------------ rows
def packet_slug(p):
    """A packet's slug ("university-12-21-2026"): its files' names and its Discord channel's."""
    name = slugify(p["name"])
    # official names start with the school already ("University 12/21/2026"): not twice
    return slugify(name if name.startswith(p["school_slug"]) else f"{p['school_slug']}-{name}", 60)


def build_rows(pkts):
    """Packets (with questions) -> (CSV rows with extra columns, {zip path: image id}, {round: packet})."""
    rows, images, rounds, used = [], {}, {}, set()
    for R, p in enumerate(pkts, 1):
        base = packet_slug(p)
        rnd, k = base, 2
        while rnd in used:
            suffix = f"-{k}"
            rnd = base[:60 - len(suffix)] + suffix
            k += 1
        used.add(rnd)
        rounds[rnd] = p
        when = parse_iso(p.get("first_published_at")) or now()
        year = str(season_end_year(when))
        live = [q for q in p["questions"] if q["stem"].strip()]
        for q, num in zip(live, numbers(live)):
            question, w, x, y, z, answer, accept, reject = compose(q)
            img = ""
            if q["kind"] == "VISUAL":
                img = f"vb/r{R}vb{num}.png"
                if q.get("image"):
                    images[img] = q["image"]
                elif q.get("image_name"):   # a generated packet's picture (gen.image_png)
                    images[img] = "gen:" + q["image_name"]
            chk = q.get("check")
            current = chk and not chk["stale"]
            rows.append({"id": q.get("id", ""), "set": p["name"], "year": year, "level": p["level"], "round": rnd,
                         "num": str(num), "type": q["type"], "subject": q["subject"],
                         "format": "Multiple Choice" if q["kind"] == "MC" else "Short Answer",
                         "question": question, "w": w, "x": x, "y": y, "z": z, "answer": answer, "accept": accept,
                         "reject": reject, "notes": q["notes"], "subcategory": q["subcategory"], "image": img,
                         "author": q.get("author_name", ""), "author_initials": q.get("author_initials", ""),
                         "difficulty": (chk or {}).get("difficulty") or "" if chk else "",
                         "neg_bait": ("" if not chk or chk.get("neg_bait") is None or q["type"] != "TOSS-UP"
                                      else f"{chk['neg_bait']:.2f}"),
                         "check": chk["verdict"] if current else ""})
    return rows, images, rounds


def warnings_for(pkts):
    out = []
    for p in pkts:
        w = pairing_warnings(p["questions"], jload(p.get("ignored"), []) if isinstance(p.get("ignored"), str) else p.get("ignored") or [])
        if p.get("kind") == "dump":     # a Dump packet has no order
            w = [x for x in w if x["code"] not in ("tu_tu", "b_b", "subject")]
        many = sum(1 for q in p["questions"] if q["kind"] in ("IDENTIFY", "ORDER") and len(q["options"]) > 9)
        many += sum(1 for q in p["questions"] for pt in q["parts"]
                    if pt["kind"] in ("IDENTIFY", "ORDER") and len(pt["options"]) > 9)
        if many:
            w.append({"code": "many_items", "count": many})
        if w:
            out.append({"packet": p["id"], "name": p["name"], "warnings": w})
    return out


def csv_bytes(rows):
    buf = io.StringIO()
    wr = csv.DictWriter(buf, fieldnames=SB.COLUMNS + EXTRA, restval="", extrasaction="ignore", lineterminator="\n")
    wr.writeheader()
    wr.writerows(rows)
    return buf.getvalue().encode("utf-8")


def question_snippets(q, packet=None, num="1"):
    """Copy fancy TeX (the class's commands) / Copy CSV row for one question."""
    question, w, x, y, z, answer, accept, reject = compose(q)
    row = dict.fromkeys(SB.COLUMNS, "")
    row.update(id=q.get("id", ""), num=num, type=q["type"], subject=q["subject"],
               format="Multiple Choice" if q["kind"] == "MC" else "Short Answer", question=question, w=w, x=x, y=y,
               z=z, answer=answer, accept=accept, reject=reject, notes=q["notes"], subcategory=q["subcategory"],
               image="vb/image.png" if q["kind"] == "VISUAL" else "")
    if packet:
        row.update(set=packet["name"], level=packet["level"])
    buf = io.StringIO()
    csv.DictWriter(buf, fieldnames=SB.COLUMNS, lineterminator="\n").writerow(row)
    return SB.question_tex(row), buf.getvalue().rstrip("\n")


def json_bytes(pkts):
    """Packets as JSON, every field of every question (numbered as in the packet), readable by people and AI alike."""
    from .questions import numbers as nums
    keep = ("id", "type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject",
            "notes", "parts")
    out = []
    for p in pkts:
        qs = p["questions"]
        out.append({"name": p["name"], "school": p.get("school_name"), "level": p.get("level"), "difficulty": p.get("difficulty"),
                    "tags": p.get("tags") or [], "questions": [{"number": n, **{k: q.get(k) for k in keep},
                                                               "author": q.get("author_name"), "has_image": bool(q.get("image"))}
                                                              for q, n in zip(qs, nums(qs))]})
    return json.dumps({"packets": out}, ensure_ascii=False, indent=1).encode("utf-8")


def plain_tex_document(pkts):
    """Whole packets in plain TeX: one standard LaTeX document (amsmath, mhchem), a section per packet."""
    from .questions import numbers as nums
    head = ("\\documentclass[11pt]{article}\n\\usepackage[margin=1in]{geometry}\n\\usepackage{amsmath,amssymb}\n"
            "\\usepackage[version=4]{mhchem}\n\\setlength{\\parindent}{0pt}\n\\setlength{\\parskip}{0.5em}\n"
            "\\begin{document}\n")
    body = []
    for p in pkts:
        body.append(f"\\section*{{{SB.tex_text(p['name'])}}}")
        qs = [q for q in p["questions"] if (q.get("stem") or "").strip()]
        for q, n in zip(qs, nums(qs)):
            body.append(plain_tex(q, str(n)) +
                        "\n\\medskip\\hrule\\medskip")
    return head + "\n\n".join(body) + "\n\\end{document}\n"


def plain_tex(q, num="1"):
    """Copy plain TeX: the question in standard LaTeX (needs only amsmath and mhchem), for any document."""
    import re

    def t(x):
        x = SB.tex_text(x or "")
        return re.sub(r"\\Read\{((?:[^{}]|\{[^{}]*\})*)\}", r"\\textit{(read: \1)}", x)

    fmt = lambda k: "Multiple Choice" if k == "MC" else "Short Answer"
    head = "VISUAL BONUS" if q["kind"] == "VISUAL" else q["type"]
    out = [r"{\centering\textbf{" + head + r"}\par}"]

    def body(x, lead):
        lines = [lead + r" --- \textit{" + fmt(x["kind"]) + r"} \quad " + t(x["stem"]) + r"\par"]
        if x["kind"] == "MC":
            lines += [f"{L}) " + t(o) + r"\par" for L, o in zip("WXYZ", x["options"])]
        elif x["kind"] in ("IDENTIFY", "ORDER"):
            lines += [f"{i}) " + t(o) + r"\par" for i, o in enumerate(x["options"], 1)]
        lines.append(r"\medskip ANSWER: " + t(compose_answer(x)) + r"\par")
        if x["accept"]:
            lines.append("(ACCEPT: " + t("; ".join(x["accept"])) + r")\par")
        if x["reject"]:
            lines.append("(DO NOT ACCEPT: " + t("; ".join(x["reject"])) + r")\par")
        return lines

    from .questions import single
    if single(q):
        out += body(single(q), f"{num}) {q['subject']}")
    elif q["kind"] == "VISUAL":
        out.append(f"{num}) {q['subject']}" + r" --- \textit{Visual} \quad " + t(q["stem"]) + r"\par")
        for p in q["parts"]:
            out += body(p, f"{p['label']})")
    else:
        out += body(q, f"{num}) {q['subject']}")
    if q.get("notes"):
        out.append(r"\textit{NOTE: " + t(q["notes"]) + r"}\par")
    return "\n".join(out)


# ------------------------------------------------------------ TeX
def pdf_meta(pkts):
    """hyperref keys for the PDF's document properties: title, author, subject, keywords and real dates."""
    def d(v):
        t = parse_iso(v) or now()
        return t.astimezone(timezone.utc).strftime("D:%Y%m%d%H%M%SZ")
    esc = lambda x: SB.tex_text(str(x or ""))
    title = "; ".join(p["name"] for p in pkts)
    schools = sorted({p.get("school_name") or "" for p in pkts} - {""})
    authors = sorted({q.get("author_name") for p in pkts for q in p.get("questions", []) if q.get("author_name")})
    words = sorted({w for p in pkts for w in [p.get("level"), p.get("difficulty"), *(p.get("tags") or [])] if w})
    made = min((p.get("created_at") or iso() for p in pkts), default=iso())
    changed = max((p.get("updated_at") or iso() for p in pkts), default=iso())
    return (f"\\hypersetup{{pdftitle={{{esc(title)}}}, pdfauthor={{{esc(', '.join(schools + authors))}}}, "
            f"pdfsubject={{Science Bowl}}, pdfkeywords={{{esc(', '.join(words))}}}, pdfcreator={{Roundshare}}, "
            f"pdfcreationdate={{{d(made)}}}, pdfmoddate={{{d(changed)}}}}}")


def main_tex(s, rounds=None, pkts=None):
    opts = ["unbolded"]
    if s.get("answers", True) is not True:   # none, or a key at the end of each packet instead
        opts.append("noanswers")
    if s["size"] == 12:
        opts.append("12pt")
    if s["paper"] == "cream":
        opts.append("papered")
    if s["greyscale"]:
        opts.append("uncolored")
    if s["ids"]:
        opts.append("showids")
    if not s["discord"]:
        opts.append("nocontacts")
    fam, num = s["font"][:-1], s["font"][-1]
    L = [f"\\documentclass[{', '.join(opts)}]{{ScienceBowl}}",
         f"\\FontFamily{{{fam}}}\\FontNumber{{{num}}}\\LoadFonts"]
    if not s["greyscale"] and (s["color1"], s["color2"]) != (DEFAULT_SETTINGS["color1"], DEFAULT_SETTINGS["color2"]):
        # toss-ups and titles use the first color, bonuses the second
        L.append(f"\\definecolor{{sbpurple}}{{HTML}}{{{s['color1']}}}\\definecolor{{sbpurpletint}}{{HTML}}{{{tint(s['color1'])}}}")
        L.append(f"\\definecolor{{sbblue}}{{HTML}}{{{s['color2']}}}\\definecolor{{sbbluetint}}{{HTML}}{{{tint(s['color2'])}}}")
    if s["logo"]:
        L.append("\\iconfile{logo.png}")
    if s["toptext"].strip():
        L.append(f"\\toptext{{{SB.tex_text(s['toptext'].strip())}}}")
    if pkts:
        L.append(pdf_meta(pkts))
    L.append(f"\\compile{{{', '.join(rounds) if rounds else ''}}}")
    return "\n".join(L) + "\n"


def answer_key(rows):
    """LaTeX for a packet's answer key: "TOSS-UP 1  ANSWER (ACCEPT: ...)" per question, list answers with their items."""
    import re
    out = ["\\par\\clearpage", "{\\Large\\bfseries ANSWER KEY}\\par\\medskip"]
    for r in rows:
        ans = r["answer"]
        items = dict(re.findall(r"^\s*(\d+)\)\s*(.+)$", r["question"] or "", re.M))
        if items and re.fullmatch(r"[1-9]+", ans or ""):   # "213" -> "2 (B), 1 (A), 3 (C)"
            ans = ", ".join(f"{d} ({items[d].upper()})" if d in items else d for d in ans)
        line = f"\\noindent\\textbf{{{r['type']} {r['num']}}}\\quad {SB.tex_text(ans)}"
        if r.get("accept"):
            line += f" {{\\small(ACCEPT: {SB.tex_text(r['accept'])})}}"
        if r.get("reject"):
            line += f" {{\\small(DO NOT ACCEPT: {SB.tex_text(r['reject'])})}}"
        out.append(line + "\\par\\smallskip")
    return "\n" + "\n".join(out) + "\n"


def write_project(db, folder, pkts, s):
    """Write Main.tex, the class, Packets/*.tex, vb/*.png and logo.png into `folder`.
    Returns {round: packet}."""
    rows, images, rounds = build_rows(pkts)
    std = [{k: r[k] for k in SB.COLUMNS} for r in rows]
    for st, r in zip(std, rows):   # the PDF settings "Subcategories" and "Authors" (usernames, or initials: "NA" if unset)
        if not s.get("subcategories", True):
            st["subcategory"] = ""
        if s.get("authors") == "usernames":
            st["author"] = r["author"]
        elif s.get("authors") == "initials":
            st["author"] = r["author_initials"] or "NA"
    titles = {rnd: p["school_name"] for rnd, p in rounds.items()}
    contacts = {rnd: p["contacts"] for rnd, p in rounds.items() if p["contacts"]}
    # the packet's difficulty prints when the PDF setting "Show difficulty" is on
    diffs = {rnd: p["difficulty"] for rnd, p in rounds.items() if p.get("difficulty") and s.get("difficulty")}
    old_err, sys.stderr = sys.stderr, io.StringIO()
    try:
        SB.csv2tex(std, os.path.join(folder, "Packets"), [], titles=titles, contacts=contacts, difficulties=diffs)
    finally:
        sys.stderr = old_err
    if s.get("answers") == "end":   # each packet's answers, numbered, after its last question
        for rnd in rounds:
            f = os.path.join(folder, "Packets", f"{rnd}.tex")
            if os.path.exists(f):
                with open(f, "a", encoding="utf-8") as fh:
                    fh.write(answer_key([r for r in rows if r["round"] == rnd]))
    for rnd, p in rounds.items():   # a packet with no questions still gets a (blank) first page
        f = os.path.join(folder, "Packets", f"{rnd}.tex")
        if not os.path.exists(f):
            with open(f, "w", encoding="utf-8") as fh:
                when = parse_iso(p.get("first_published_at")) or now()
                fh.write(f"\\Packet[{SB.tex_text(p['school_name'])}]{{{SB.tex_text(p['name'])}}}"
                         f"{{{season_end_year(when)}}}{{{p['level']}}}{{{rnd}}}\n")
    if s.get("tags"):
        for rnd, p in rounds.items():
            if not p.get("tags"):
                continue
            f = os.path.join(folder, "Packets", f"{rnd}.tex")
            with open(f, encoding="utf-8") as fh:
                text = fh.read()
            tags = SB.tex_text(", ".join(p["tags"]))
            text = text.replace("\\Packet[", "\\PacketTags{" + tags + "}\n\\Packet[", 1)
            with open(f, "w", encoding="utf-8") as fh:
                fh.write(text)
    for rnd, p in rounds.items():   # official roundshare packets: the green badge with the roundshare's number
        if not p.get("official") or not p.get("official_date"):
            continue
        from . import official
        f = os.path.join(folder, "Packets", f"{rnd}.tex")
        with open(f, encoding="utf-8") as fh:
            text = fh.read()
        text = text.replace("\\Packet[", "\\PacketOfficial{\\#" + str(official.number(db, p["official_date"]) or "") + "}\n\\Packet[", 1)
        with open(f, "w", encoding="utf-8") as fh:
            fh.write(text)
    for rnd, p in rounds.items():
        # the date line; a published packet also links to its Discord discussion ("--- (discuss on Discord)")
        discuss = (f"\\href{{https://bowl.uhsscienceclub.org/share/\\#/discuss/{p['id']}}}{{(discuss on Discord)}}"
                   if p.get("published_at") and isinstance(p.get("id"), int) else "")
        line = (SB.tex_text(packet_date(p)) if s.get("date") else "") + (" --- " if s.get("date") and discuss else "") + discuss
        if not line:
            continue
        f = os.path.join(folder, "Packets", f"{rnd}.tex")
        with open(f, encoding="utf-8") as fh:
            text = fh.read()
        text = text.replace("\\Packet[", "\\PacketDate{" + line + "}\n\\Packet[", 1)
        with open(f, "w", encoding="utf-8") as fh:
            fh.write(text)
    with open(os.path.join(folder, "Packets", "PacketList.tex"), "w", encoding="utf-8") as fh:
        fh.write("% Generated by ScienceBowl.py: the packets \\compile{} builds.\n\\allpackets{" + ", ".join(rounds) + "}\n")
    os.makedirs(os.path.join(folder, "vb"), exist_ok=True)
    for rel, image_id in images.items():
        if isinstance(image_id, str) and image_id.startswith("gen:"):
            from . import gen
            data = gen.image_png(image_id[4:])
        else:
            data = storage.image_png(db, image_id)
        if data:
            with open(os.path.join(folder, rel), "wb") as fh:
                fh.write(data)
    if s["logo"]:
        data = storage.image_png(db, s["logo"])
        if data:
            with open(os.path.join(folder, "logo.png"), "wb") as fh:
                fh.write(data)
        else:
            s = {**s, "logo": None}
    shutil.copy(os.path.join(BACKEND, "ScienceBowl.cls"), os.path.join(folder, "ScienceBowl.cls"))
    with open(os.path.join(folder, "Main.tex"), "w", encoding="utf-8") as fh:
        fh.write(main_tex(s, None, pkts))
    return rounds


def packet_date(p):
    """'Published December 12, 2026', or today's date for an unpublished packet (Pacific time)."""
    from .util import PT
    when = parse_iso(p.get("first_published_at"))
    d = (when or now()).astimezone(PT)
    text = f"{d:%B} {d.day}, {d.year}"
    return f"Published {text}" if when else text


def tex_zip(db, pkts, s):
    with tempfile.TemporaryDirectory() as d:
        write_project(db, d, pkts, s)
        return zip_folder(d)


def zip_folder(d, prefix=""):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for base, _, files in os.walk(d):
            for f in sorted(files):
                full = os.path.join(base, f)
                rel = os.path.relpath(full, d).replace(os.sep, "/")
                if rel.endswith((".aux", ".log", ".fls", ".fdb_latexmk", ".out", ".pdf")):
                    continue
                z.write(full, prefix + rel)
    return buf.getvalue()


# ------------------------------------------------------------ PDF
def _latex(folder, main="Main.tex"):
    cmd = ["latexmk", "-pdf", "-interaction=nonstopmode", "-halt-on-error", "-silent", main]
    if not shutil.which("latexmk"):
        cmd = None
    if cmd:
        r = subprocess.run(cmd, cwd=folder, capture_output=True, text=True, timeout=240)
    else:
        for _ in range(2):
            r = subprocess.run(["pdflatex", "-interaction=nonstopmode", "-halt-on-error", main], cwd=folder,
                               capture_output=True, text=True, timeout=240)
    pdf = os.path.join(folder, main[:-4] + ".pdf")
    if r.returncode != 0 or not os.path.exists(pdf):
        log = ""
        try:
            with open(os.path.join(folder, main[:-4] + ".log"), encoding="utf-8", errors="replace") as fh:
                log = fh.read()
        except OSError:
            log = r.stdout
        i = log.find("\n!")
        raise ApiError(500, "latex_failed", (log[i:i + 1200] if i >= 0 else log[-1200:]).strip())
    out = pdf + ".q.pdf"
    if shutil.which("qpdf"):
        q = subprocess.run(["qpdf", "--object-streams=generate", "--compress-streams=y", pdf, out], capture_output=True)
        if q.returncode in (0, 3) and os.path.exists(out):
            pdf = out
    with open(pdf, "rb") as fh:
        return fh.read()


def compile_pdfs(db, pkts, s):
    """One PDF per packet: {packet id: bytes}.  Compiles all packets in one project, one run each,
    in the TeX image when app.py has set hooks["compile"], otherwise locally."""
    with tempfile.TemporaryDirectory() as d:
        rounds = write_project(db, d, pkts, s)
        mains = {}
        for rnd, p in rounds.items():
            main = f"Main-{p['id']}.tex"
            with open(os.path.join(d, main), "w", encoding="utf-8") as fh:
                fh.write(main_tex(s, [rnd], [p]))
            mains[main] = p["id"]
        if hooks["compile"]:
            files = {}
            for base, _, names in os.walk(d):
                for n in names:
                    full = os.path.join(base, n)
                    with open(full, "rb") as fh:
                        files[os.path.relpath(full, d).replace(os.sep, "/")] = fh.read()
            made = hooks["compile"](files, list(mains))
        else:
            made = {m: _latex(d, m) for m in mains}
    if made.get("_error"):
        raise ApiError(500, "latex_failed", made["_error"])
    return {mains[m]: pdf for m, pdf in made.items()}


def compile_files(files, mains):
    """Runs in the TeX image: write the project, compile each main file, return {main: pdf}."""
    with tempfile.TemporaryDirectory() as d:
        for rel, data in files.items():
            full = os.path.join(d, rel)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as fh:
                fh.write(data)
        try:
            return {m: _latex(d, m) for m in mains}
        except ApiError as e:
            return {"_error": e.detail}


def settings_hash(db, s, p):
    logo = storage.image_row(db, s["logo"]) if s["logo"] else None
    return sha256(canon({**s, "logo": logo["sha256"] if logo else None, "contacts": p["contacts"] if s["discord"] else [],
                         "cls": _cls_hash()}))[:20]


_CLS = {}


def _cls_hash():
    if "h" not in _CLS:
        with open(os.path.join(BACKEND, "ScienceBowl.cls"), "rb") as fh:
            _CLS["h"] = sha256(fh.read())[:12]
    return _CLS["h"]


def pdfs(db, pkts, s, person_id=None, store=True):
    """PDFs for packets, using and filling the cache for published packets.  Returns {id: bytes}."""
    from .guards import storage_full
    t0 = time.time()
    out, todo, keys = {}, [], {}
    for p in pkts:
        if p.get("published_at"):
            sh, ch = settings_hash(db, s, p), packet_content_hash(p)
            keys[p["id"]] = (sh, ch)
            row = db.one("SELECT * FROM pdf_cache WHERE packet_id = ? AND settings_hash = ?", p["id"], sh)
            if row and row["content_hash"] == ch:
                data = storage.read(row["path"])
                if data:
                    out[p["id"]] = data
                    continue
        todo.append(p)
    cached = len(out)
    if todo:
        made = compile_pdfs(db, todo, s)
        full = storage_full(db)
        for p in todo:
            out[p["id"]] = made[p["id"]]
            if p["id"] in keys and store and not full:
                sh, ch = keys[p["id"]]
                rel = f"pdf/{p['id']}/{sh}.pdf"
                storage.write(rel, made[p["id"]])
                db.run("INSERT INTO pdf_cache (packet_id, settings_hash, content_hash, path, size, created_at) "
                       "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(packet_id, settings_hash) DO UPDATE SET "
                       "content_hash = excluded.content_hash, path = excluded.path, size = excluded.size, "
                       "created_at = excluded.created_at", p["id"], sh, ch, rel, len(made[p["id"]]), iso())
    db.run("INSERT INTO compile_log (person_id, at, packets, seconds, cached) VALUES (?, ?, ?, ?, ?)",
           person_id, iso(), len(pkts), round(time.time() - t0, 2), 1 if not todo and cached else 0)
    return out


def drop_cache(db, packet_id):
    db.run("DELETE FROM pdf_cache WHERE packet_id = ?", packet_id)
    storage.remove_tree(f"pdf/{packet_id}")
    storage.hooks["commit"]()


def file_names(pkts):
    _, _, rounds = build_rows([{**p, "questions": []} for p in pkts])
    return {p["id"]: rnd for rnd, p in rounds.items()}


def bundle(files):
    """{name: bytes} -> ZIP bytes."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


def prefs_settings(prefs):
    return clean_settings(jload(prefs, {}) if isinstance(prefs, str) else (prefs or {}))
