#!/usr/bin/env python3
"""ScienceBowl.py -- convert Science Bowl packets between CSV and TeX.

    csv2tex : CSV -> one TeX file per packet (for ScienceBowl.cls), e.g. Packets/RR1.tex,
              plus Packets/PacketList.tex (the packets that \\compile{} builds)
    tex2csv : TeX files written by csv2tex -> CSV

Command line (any option you leave out falls back to the SETTINGS block):
    python3 ScienceBowl.py csv2tex [--csv packets.csv] [--out Packets] [--rounds RR1 Finals]
    python3 ScienceBowl.py tex2csv [Packets/RR1.tex ...] [--csv packets_from_tex.csv]

No arguments (e.g. an editor's Run button): edit the SETTINGS block and run.
Standard library only; works with Python 3.7+.  Never reads, writes or moves images.
See WebsiteSpecification.md for both file formats.
"""
import argparse, csv, glob, os, re, sys

# ============================== SETTINGS ===================================
MODE = "csv2tex"               # "csv2tex" or "tex2csv"
CSV_FILE = "packets.csv"       # csv2tex input
TEX_DIR = "Packets"            # csv2tex output folder; tex2csv default input folder
ROUNDS = []                    # e.g. ["RR1", "Finals"]; empty = every round in the CSV
TEX_FILES = []                 # tex2csv input, e.g. ["Packets/RR1.tex"]; empty = all in TEX_DIR
TEX2CSV_OUT = "packets_from_tex.csv"   # tex2csv output (never overwrites CSV_FILE by default)
# Printed packet titles; a round code missing here is printed as-is (e.g. "Semifinals").
ROUND_TITLES = {f"RR{i}": f"Round Robin {i}" for i in range(1, 30)}
ROUND_TITLES.update({f"DE{i}": f"Double Elimination {i}" for i in range(1, 30)})
ROUND_TITLES.update({f"TB{i}": f"Tiebreaker {i}" for i in range(1, 10)})
# Order used for PacketList.tex and for tex2csv when it reads a whole folder.
ROUND_ORDER = ([f"RR{i}" for i in range(1, 30)] + [f"DE{i}" for i in range(1, 30)]
               + ["Quarterfinals", "Semifinals", "Finals"] + [f"TB{i}" for i in range(1, 10)])
# ===========================================================================

COLUMNS = ["id", "set", "year", "level", "round", "num", "type", "subject", "format",
           "question", "w", "x", "y", "z", "answer", "accept", "reject", "notes",
           "subcategory", "image"]
MATH = re.compile(r"((?<!\\)\$.*?(?<!\\)\$)", re.S)
OPTION_LINE = re.compile(r"^(\d+)\) (.*)$")


# ------------------------------------------------------------------ helpers
def round_key(r):
    return (ROUND_ORDER.index(r), r) if r in ROUND_ORDER else (len(ROUND_ORDER), r)


def read_csv(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        for c in COLUMNS:
            r.setdefault(c, "")
    return rows


def write_csv(path, rows):
    """Standard columns first, then any extra columns the rows carry (e.g. author, difficulty)."""
    extra = []
    for r in rows:
        extra += [k for k in r if k not in COLUMNS and k not in extra]
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS + extra, restval="")
        w.writeheader()
        w.writerows(rows)


def group_rounds(rows, wanted):
    rounds = {}
    for r in rows:
        rounds.setdefault(r["round"], []).append(r)
    names = [n for n in sorted(rounds, key=round_key) if not wanted or n in wanted]
    missing = [n for n in wanted if n not in rounds]
    if missing:
        print("warning: no questions for", ", ".join(missing), file=sys.stderr)
    return [(n, rounds[n]) for n in names]


def split_options(text):
    """Split question text into (body lines, trailing '1) ...', '2) ...' options)."""
    lines = text.split("\n")
    k = len(lines)
    while k > 1 and OPTION_LINE.match(lines[k - 1]):
        k -= 1
    tail = lines[k:]
    if [OPTION_LINE.match(l).group(1) for l in tail] != [str(i) for i in range(1, len(tail) + 1)]:
        return lines, []          # only a list numbered 1..n becomes \Options
    return lines[:k], [OPTION_LINE.match(l).group(2) for l in tail]


# ------------------------------------------------------------ CSV -> TeX
def tex_text(s):
    """CSV text -> TeX.  Maths ($...$) is passed through untouched."""
    out = []
    for part in MATH.split(s):
        if MATH.fullmatch(part or "x") and part:
            out.append(part)
            continue
        part = re.sub(r"\(read: ((?:[^()]|\([^()]*\))*)\)", lambda m: "\x00" + m.group(1) + "\x01", part)
        part = (part.replace("\\$", "\x02").replace("\\", "\\textbackslash{}")
                .replace("&", "\\&").replace("%", "\\%").replace("#", "\\#")
                .replace("_", "\\_").replace("~", "\\textasciitilde{}")
                .replace("^", "\\textasciicircum{}").replace("\x02", "\\$"))
        part = part.replace("\x00", "\\Read{").replace("\x01", "}")
        part = re.sub(r"(?<![\w\\])-(?=\d)", r"\\textminus{}", part)   # -3 -> proper minus sign
        out.append(part)
    s = "".join(out)
    # straight double quotes -> ``...''
    res, opening = [], True
    for ch in s:
        if ch == '"':
            res.append("``" if opening else "''")
            opening = not opening
        else:
            res.append(ch)
    return "".join(res)


def tex_lines(lines):
    out = []
    for l in lines:
        tab = l.startswith("\t")
        out.append(("\\Tab " if tab else "") + tex_text(l.lstrip("\t")))
    return " \\NL\n    ".join(out)


def tex_question(text):
    body, opts = split_options(text)
    s = tex_lines(body)
    if opts:
        s += "\n    \\Options" + "".join("\n      {" + tex_text(o) + "}" for o in opts)
    return s


def tex_keys(r):
    keys = []
    # subcategory and author print in the title line (the site leaves them out when its PDF settings say so)
    for k in ("id", "subcategory", "author", "accept", "reject", "notes"):
        if (r.get(k) or "").strip():
            keys.append(f"{k}={{{tex_text(r[k])}}}")
    return "[" + ", ".join(keys) + "]" if keys else ""


def question_tex(r, warn_prefix=""):
    """One CSV row -> its TeX command block (also used to export a single question)."""
    kind = "TossUp" if r["type"].upper().startswith("TOSS") else "Bonus"
    if r.get("image", "").strip():
        cmd, extra = "BonusVisual", [r["image"].strip()]
        if kind != "Bonus":
            print(f"warning: {warn_prefix}{r['num']}: visual toss-up written as a visual bonus", file=sys.stderr)
    elif r["format"] == "Multiple Choice":
        cmd, extra = kind + "MC", [tex_text(r[c]) for c in "wxyz"]
    else:
        cmd, extra = kind, []
    L = [f"\\{cmd}{tex_keys(r)}{{{r['num']}}}{{{r['subject']}}}",
         "  {" + tex_question(r["question"]) + "}"]
    L += ["  {" + e + "}" for e in extra]
    L.append("  {" + tex_text(r["answer"]) + "}")
    return "\n".join(L)


def packet_tex(rnd, qs, title=None, contacts=None, difficulty=None):
    """All rows of one round -> the text of Packets/<round>.tex.
    contacts: Discord usernames printed on the first page; difficulty: printed label (optional)."""
    first = qs[0]
    title = title if title is not None else ROUND_TITLES.get(rnd, rnd)
    L = [f"% {first['set']} -- {rnd}.  Generated by ScienceBowl.py from the CSV; "
         "edit the CSV and regenerate rather than editing this file."]
    if contacts:
        L.append("\\PacketContacts{" + ", ".join(tex_text(c) for c in contacts) + "}")
    if difficulty:
        L.append("\\PacketDifficulty{" + tex_text(difficulty) + "}")
    L += [
         f"\\Packet[{tex_text(title)}]{{{tex_text(first['set'])}}}{{{first['year']}}}"
         f"{{{first['level']}}}{{{rnd}}}", ""]
    for r in qs:
        L += [question_tex(r, f"{rnd} "), ""]
    return "\n".join(L)


def csv2tex(rows, outdir, wanted, titles=None, contacts=None, difficulties=None):
    """Write Packets/<round>.tex for each round and PacketList.tex.
    titles: optional {round: printed title}; falls back to ROUND_TITLES, then the code.
    contacts: optional {round: [Discord usernames]}; difficulties: optional {round: label}."""
    os.makedirs(outdir, exist_ok=True)
    titles, contacts, difficulties = titles or {}, contacts or {}, difficulties or {}
    written = []
    for rnd, qs in group_rounds(rows, wanted):
        path = os.path.join(outdir, f"{rnd}.tex")
        with open(path, "w", encoding="utf-8") as f:
            f.write(packet_tex(rnd, qs, titles.get(rnd), contacts.get(rnd), difficulties.get(rnd)))
        written.append(path)
    # \compile{} in Main.tex builds every packet listed here
    allr = ", ".join(n for n, _ in group_rounds(rows, []))
    path = os.path.join(outdir, "PacketList.tex")
    with open(path, "w", encoding="utf-8") as f:
        f.write("% Generated by ScienceBowl.py: the packets \\compile{} builds.\n\\allpackets{" + allr + "}\n")
    written.append(path)
    return written


# ------------------------------------------------------------- TeX -> CSV
def read_group(s, i):
    """s[i] == '{' (or '['): return (content, index after the closing bracket)."""
    open_, close = s[i], {"{": "}", "[": "]"}[s[i]]
    depth, j = 0, i
    while j < len(s):
        c = s[j]
        if c == "\\":
            j += 2
            continue
        if c == open_ or (open_ == "[" and c == "{"):
            depth += 1
        elif c == close or (open_ == "[" and c == "}"):
            depth -= 1
            if depth == 0:
                return s[i + 1:j], j + 1
        j += 1
    raise ValueError("unbalanced brackets near: " + s[i:i + 60])


def skip_ws(s, i):
    while i < len(s) and s[i].isspace():
        i += 1
    return i


def read_args(s, i, n, optional=False):
    i = skip_ws(s, i)
    opt = ""
    if optional and i < len(s) and s[i] == "[":
        opt, i = read_group(s, i)
    args = []
    for _ in range(n):
        i = skip_ws(s, i)
        if s[i] != "{":
            raise ValueError("expected '{' near: " + s[i:i + 60])
        a, i = read_group(s, i)
        args.append(a)
    return opt, args, i


def untex_text(s):
    out = []
    for part in MATH.split(s):
        if part and MATH.fullmatch(part):
            out.append(part)
            continue
        part = re.sub(r"\\Read\{((?:[^{}]|\{[^{}]*\})*)\}", r"(read: \1)", part)
        part = (part.replace("``", '"').replace("''", '"')
                .replace("\\&", "&").replace("\\%", "%").replace("\\#", "#").replace("\\_", "_")
                .replace("\\textasciitilde{}", "~").replace("\\textasciicircum{}", "^")
                .replace("\\textminus{}", "-").replace("\\textbackslash{}", "\\"))
        out.append(part)
    return "".join(out)


def untex_question(s):
    opts = []
    m = re.search(r"\\Options\s*", s)
    if m:
        rest, s = s[m.end():], s[:m.start()]
        i = 0
        while True:
            i = skip_ws(rest, i)
            if i >= len(rest) or rest[i] != "{":
                break
            o, i = read_group(rest, i)
            opts.append(untex_text(o))
    lines = [l.strip() for l in re.split(r"\s*\\NL\s*", s.strip())]
    lines = [("\t" + l[len("\\Tab "):]) if l.startswith("\\Tab ") else l for l in lines]
    lines = [untex_text(l) for l in lines]
    lines += [f"{k}) {o}" for k, o in enumerate(opts, 1)]
    return "\n".join(lines)


def parse_keys(opt):
    keys, i = {}, 0
    while i < len(opt):
        m = re.compile(r"\s*,?\s*(\w+)\s*=\s*").match(opt, i)
        if not m:
            break
        i = m.end()
        if i < len(opt) and opt[i] == "{":
            v, i = read_group(opt, i)
        else:
            j = opt.find(",", i)
            j = len(opt) if j < 0 else j
            v, i = opt[i:j].strip(), j
        keys[m.group(1)] = untex_text(v)
    return keys


CMDS = {"TossUp": ("TOSS-UP", "Short Answer", 0), "Bonus": ("BONUS", "Short Answer", 0),
        "TossUpMC": ("TOSS-UP", "Multiple Choice", 4), "BonusMC": ("BONUS", "Multiple Choice", 4),
        "BonusVisual": ("BONUS", "Short Answer", "image")}


def tex_to_rows(s, source="<text>"):
    """Generated TeX (a whole packet, or bare question commands without \\Packet) -> rows.
    Without \\Packet, set/year/level/round are left blank."""
    s = re.sub(r"(?m)(?<!\\)%.*$", "", s)
    m = re.search(r"\\Packet(?![A-Za-z])\s*", s)
    pset = year = level = rnd = ""
    i = 0
    if m:
        _, (pset, year, level, rnd), i = read_args(s, m.end(), 4, optional=True)
    rows = []
    pattern = re.compile(r"\\(TossUpMC|BonusMC|BonusVisual|TossUp|Bonus)(?![A-Za-z])")
    for m in pattern.finditer(s, i):
        typ, fmt, extra = CMDS[m.group(1)]
        n = 3 + (4 if extra == 4 else 1 if extra == "image" else 0) + 1
        opt, a, _ = read_args(s, m.end(), n, optional=True)
        keys = parse_keys(opt)
        row = dict.fromkeys(COLUMNS, "")
        row.update(id=keys.get("id", ""), set=untex_text(pset), year=year, level=level,
                   round=rnd, num=a[0].strip(), type=typ, subject=a[1].strip(),
                   format=fmt, question=untex_question(a[2]), answer=untex_text(a[-1]),
                   accept=keys.get("accept", ""), reject=keys.get("reject", ""),
                   notes=keys.get("notes", ""), subcategory=keys.get("subcategory", ""))
        if extra == 4:
            row.update(w=untex_text(a[3]), x=untex_text(a[4]), y=untex_text(a[5]), z=untex_text(a[6]))
        elif extra == "image":
            row["image"] = a[3].strip()
        rows.append(row)
    if not rows:
        print(f"warning: no questions found in {source}", file=sys.stderr)
    return rows


def tex2csv(paths):
    rows = []
    for path in paths:
        with open(path, encoding="utf-8") as f:
            rows += tex_to_rows(f.read(), path)
    return rows


# ------------------------------------------------------------------- main
def main(argv):
    if argv:
        p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
        p.add_argument("mode", choices=["csv2tex", "tex2csv"])
        p.add_argument("files", nargs="*", help="tex2csv: the .tex files to read (default: all in --out/TEX_DIR)")
        p.add_argument("--csv", default=None,
                       help=f"csv2tex: CSV to read (default {CSV_FILE}); tex2csv: CSV to write (default {TEX2CSV_OUT})")
        p.add_argument("--out", default=None, help=f"csv2tex: output folder; tex2csv: folder to read (default {TEX_DIR})")
        p.add_argument("--rounds", nargs="*", default=None, help="only these rounds")
        a = p.parse_args(argv)
        mode, files, rounds = a.mode, a.files or TEX_FILES, a.rounds if a.rounds is not None else ROUNDS
        texdir = a.out or TEX_DIR
        csv_in = a.csv or CSV_FILE
        csv_out = a.csv or TEX2CSV_OUT
    else:
        mode, files, rounds, texdir, csv_in, csv_out = MODE, TEX_FILES, ROUNDS, TEX_DIR, CSV_FILE, TEX2CSV_OUT

    if mode == "tex2csv":
        if not files:
            files = sorted((f for f in glob.glob(os.path.join(texdir, "*.tex"))
                            if os.path.basename(f) != "PacketList.tex"),
                           key=lambda f: round_key(os.path.splitext(os.path.basename(f))[0]))
        rows = tex2csv(files)
        if rounds:
            rows = [r for r in rows if r["round"] in rounds]
        write_csv(csv_out, rows)
        print(f"{len(rows)} questions from {len(files)} file(s) -> {csv_out}")
    elif mode == "csv2tex":
        w = csv2tex(read_csv(csv_in), texdir, rounds)
        print(f"{len(w)} file(s) -> {', '.join(w)}")
    else:
        sys.exit(f"unknown MODE {mode!r}: use 'csv2tex' or 'tex2csv'")


if __name__ == "__main__":
    main(sys.argv[1:])
