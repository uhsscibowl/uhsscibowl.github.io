"""Search (§7.1; keys sub: = subject, cat: = subcategory): free text (FTS5 or LIKE) plus keys, negation with '-', phrases in quotes."""
import re

from .questions import check_info, fts_enabled, from_row
from .util import season_bounds

TOKEN = re.compile(r'(-?)(?:([a-z]+):)?(?:"([^"]*)"|(\S+))', re.I)
KEYS = {"author", "contributor", "sub", "cat", "type", "kind", "packet", "school", "tag", "season", "level",
        "check", "published"}


def parse(q):
    terms = []
    for m in TOKEN.finditer(q or ""):
        neg, key, phrase, word = m.group(1) == "-", (m.group(2) or "").lower(), m.group(3), m.group(4)
        val = phrase if phrase is not None else word
        if not key and val and val.endswith(":") and val[:-1].lower().lstrip("-") in KEYS:
            continue   # a key still being typed
        if key and key not in KEYS:
            val, key = f"{key}:{val}", ""
        if val is None or val == "":
            continue
        terms.append((neg, key, val))
    return terms


def like(v):
    return "%" + v.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def search(db, packet_ids, q, limit=200):
    if not packet_ids:
        return []
    where, args, post = [f"q.packet_id IN ({','.join('?' * len(packet_ids))})"], list(packet_ids), []
    fts = fts_enabled(db)
    for neg, key, val in parse(q):
        n = "NOT " if neg else ""
        v = val.lower()
        if key == "":
            if fts:
                phrase = '"' + val.replace('"', '""') + '"'
                where.append(f"q.id {n}IN (SELECT id FROM question_fts WHERE question_fts MATCH ?)")
                args.append(phrase)
            else:
                where.append(f"{n}(q.stem || ' ' || q.options || ' ' || q.answer || ' ' || q.accept || ' ' || q.parts) "
                             f"LIKE ? ESCAPE '\\'")
                args.append(like(val))
        elif key == "author":
            where.append(f"{n}EXISTS (SELECT 1 FROM people a WHERE a.id = q.author_id AND a.username LIKE ? ESCAPE '\\')")
            args.append(like(v))
        elif key == "contributor":
            where.append(f"{n}EXISTS (SELECT 1 FROM contributors c JOIN people a ON a.id = c.person_id "
                         f"WHERE c.question_id = q.id AND a.username LIKE ? ESCAPE '\\')")
            args.append(like(v))
        elif key == "sub":
            where.append(f"{n}(lower(q.subject) LIKE ? ESCAPE '\\')")
            args.append(like(v)[1:])
        elif key == "cat":
            where.append(f"{n}(lower(q.subcategory) LIKE ? ESCAPE '\\')")
            args.append(like(v))
        elif key == "type":
            where.append(f"q.type {'!=' if neg else '='} ?")
            args.append("TOSS-UP" if v.startswith("t") else "BONUS")
        elif key == "kind":
            where.append(f"q.kind {'!=' if neg else '='} ?")
            args.append(v.upper())
        elif key == "packet":
            where.append(f"{n}(lower(p.name) LIKE ? ESCAPE '\\')")
            args.append(like(v))
        elif key == "school":
            where.append(f"{n}(lower(s.name) LIKE ? ESCAPE '\\' OR s.slug LIKE ? ESCAPE '\\')")
            args += [like(v), like(v)]
        elif key == "tag":
            where.append(f"{n}EXISTS (SELECT 1 FROM packet_tags pt JOIN tags t ON t.id = pt.tag_id "
                         f"WHERE pt.packet_id = q.packet_id AND lower(t.name) LIKE ? ESCAPE '\\')")
            args.append(like(v))
        elif key == "season":
            m = re.match(r"^(\d{4})", v)
            if m:
                a, b = season_bounds(m.group(1) + "-00")
                where.append(f"{n}(p.first_published_at >= ? AND p.first_published_at < ?)")
                args += [a.isoformat().replace("+00:00", "Z"), b.isoformat().replace("+00:00", "Z")]
        elif key == "level":
            where.append(f"p.level {'!=' if neg else '='} ?")
            args.append(v.upper())
        elif key == "published":
            yes = v.startswith(("y", "t", "1"))
            where.append("p.published_at IS " + ("NOT NULL" if yes != neg else "NULL"))
        elif key == "check":
            post.append((neg, v))
    rows = db.all("SELECT q.*, p.name AS packet_name, p.school_id, s.name AS school_name, a.username AS author_name "
                  "FROM questions q JOIN packets p ON p.id = q.packet_id JOIN schools s ON s.id = p.school_id "
                  "LEFT JOIN people a ON a.id = q.author_id WHERE q.deleted_at IS NULL AND " + " AND ".join(where) +
                  " ORDER BY q.updated_at DESC LIMIT ?", *args, limit * (3 if post else 1))
    out = []
    for r in rows:
        chk = check_info(r)
        state = "none" if not chk or chk["stale"] else {"Verified": "verified", "Minor Issues": "minor",
                                                        "Major Issues": "major"}.get(chk["verdict"], "none")   # neg-bait only: none
        if any((state.startswith(v[:3])) == neg for neg, v in post):
            continue
        q = from_row(r)
        q.update(check=chk, packet_id=r["packet_id"], packet_name=r["packet_name"], school_name=r["school_name"],
                 author_name=r["author_name"], version=r["version"])
        out.append(q)
        if len(out) >= limit:
            break
    return out
