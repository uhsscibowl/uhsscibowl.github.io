"""Plagiarism check: questions much like one being written, from the outside bank (Generate's) and from Roundshare's
packets the person can see.  Full-text search finds candidates by their rarer words; a character-level ratio scores them."""
import re
from difflib import SequenceMatcher

STOP = set("""about above after again against also among another answer because been before being below between both
called could does doing during each either following from further have having here into itself just known like most
much must name only other over same should since some such than that their them then there these they this those
through under until very what when where which while whose will with would your which what following""".split())


def norm(t):
    t = re.sub(r"\\[a-zA-Z]+|[${}^_\\]", " ", str(t or "")).lower()
    return " ".join(re.findall(r"[a-z0-9]+", t))


def terms(t, n=14):
    ws = [w for w in norm(t).split() if len(w) >= 4 and w not in STOP and not w.isdigit()]
    ws = sorted(dict.fromkeys(ws), key=len, reverse=True)   # longer words first: rarer
    return ws[:n]


def text_of(q):
    parts = [q.get("stem") or ""] + list(q.get("options") or [])
    for p in q.get("parts") or []:
        parts += [p.get("stem") or ""] + list(p.get("options") or [])
    return " ".join(parts)


def score(a, b):
    """Word by word: the share of words in order that the two have in common (a short question copied inside a longer
    one also counts, a little less)."""
    a, b = norm(a).split(), norm(b).split()
    if len(a) < 3 or len(b) < 3:
        return 0.0
    sm = SequenceMatcher(None, a, b, autojunk=False)
    m = sum(x.size for x in sm.get_matching_blocks() if x.size >= 2)   # runs of two or more words
    return max(2 * m / (len(a) + len(b)), 0.85 * m / min(len(a), len(b)))


def fts_query(ws):
    return " OR ".join('"' + w.replace('"', "") + '"' for w in ws)


def bank_matches(q, limit=8, floor=0.55):
    from . import gen
    ws = terms(text_of(q))
    if len(ws) < 2:
        return []
    c = gen.bank()
    try:
        ids = [r[0] for r in c.execute("SELECT id FROM qfts WHERE qfts MATCH ? ORDER BY bm25(qfts) LIMIT 40", (fts_query(ws),))]
    except Exception:   # noqa: BLE001  (a bank from before the full-text table: rebuilt at the next sync)
        return []
    if not ids:
        return []
    rows = c.execute(f"SELECT * FROM q WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall()
    me = text_of(q)
    out = []
    for r in rows:
        body = " ".join([r["question"] or ""] + [r[k] or "" for k in "wxyz"])
        sc = score(me, body)
        if sc >= floor:
            out.append({"score": round(sc, 2), "source": "bank", "id": r["id"], "where": f"{r['set_name']} {r['round']} #{r['num']}",
                        "type": r["type"], "subject": r["subject"], "text": r["question"], "answer": r["answer"]})
    return sorted(out, key=lambda x: -x["score"])[:limit]


def packet_matches(db, q, packet_ids, limit=8, floor=0.55):
    from .questions import from_row, fts_enabled
    ws = terms(text_of(q))
    if len(ws) < 2 or not packet_ids or not fts_enabled(db):
        return []
    ph = ",".join("?" * len(packet_ids))
    rows = db.all(f"SELECT q.*, p.name AS packet_name, s.name AS school_name FROM questions q JOIN packets p ON p.id = q.packet_id "
                  f"LEFT JOIN schools s ON s.id = p.school_id WHERE q.packet_id IN ({ph}) AND q.id != ? AND q.deleted_at IS NULL "
                  f"AND q.id IN (SELECT id FROM question_fts WHERE question_fts MATCH ? ORDER BY rank LIMIT 80)",
                  *packet_ids, q.get("id") or "", fts_query(ws))
    me = text_of(q)
    out = []
    for r in rows:
        x = from_row(r)
        sc = score(me, text_of(x))
        if sc >= floor:
            out.append({"score": round(sc, 2), "source": "packet", "id": x["id"], "packet_id": r["packet_id"],
                        "where": f"{r['packet_name']} ({r['school_name']})" if r["school_name"] else r["packet_name"],
                        "type": x["type"], "subject": x["subject"], "text": x["stem"], "answer": x.get("answer") or ""})
    return sorted(out, key=lambda x: -x["score"])[:limit]
