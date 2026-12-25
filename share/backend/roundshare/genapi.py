"""Routes for Generate (see gen.py): the bank's filters, generating packets, their PDFs and web versions, sharing, and
read lists.  Signed-in people only (the admin code doesn't count)."""
import hashlib
import json

from fastapi import Body, Request
from fastapi.responses import Response

from . import exporter, gen, guards, storage
from .access import require_person
from .api import app, download, me_of
from .db import get_db, jdump, jload
from .util import ApiError, iso, now, pt_day, season_of, slugify


def person(request):
    me = me_of(request)
    require_person(me)
    return me


@app.get("/api/gen/meta")
def gen_meta(request: Request):
    person(request)
    return gen.meta()


@app.post("/api/gen/sync")
def gen_sync(request: Request):
    """Fetch the bank again (it also refreshes by itself every night)."""
    person(request)
    return gen.sync()


def visible(db, me, gid):
    """A generated packet its owner made, made for this person, or shared with them."""
    r = db.one("SELECT * FROM gen_packets WHERE id = ?", gid)
    if not r or not (r["owner_id"] == me.id or me.id in jload(r["shared"], []) or me.id in [u.get("id") for u in jload(r["users"], [])]):
        raise ApiError(404, "not_found")
    return r


def card(db, r, names):
    users = jload(r["users"], [])
    return {"id": r["id"], "name": r["name"], "created_at": r["created_at"], "owner": names.get(r["owner_id"], "?"),
            "own": None, "count": len(jload(r["qids"], [])), "users": [{**u, "name": names.get(u["id"], "?")} for u in users],
            "shared": [{"id": i, "name": names.get(i, "?")} for i in jload(r["shared"], [])], "params": jload(r["params"], {})}


@app.get("/api/gen/packets")
def gen_packets(request: Request):
    me = person(request)
    db = get_db()
    rows = [r for r in db.all("SELECT * FROM gen_packets ORDER BY id DESC")
            if r["owner_id"] == me.id or me.id in jload(r["shared"], []) or me.id in [u.get("id") for u in jload(r["users"], [])]]
    ids = {r["owner_id"] for r in rows} | {u["id"] for r in rows for u in jload(r["users"], [])} | {i for r in rows for i in jload(r["shared"], [])}
    names = {p["id"]: p["username"] for p in db.all(f"SELECT id, username FROM people WHERE id IN ({','.join('?' * len(ids)) or 'NULL'})", *ids)} if ids else {}
    out = []
    for r in rows:
        c = card(db, r, names)
        c["own"] = r["owner_id"] == me.id
        out.append(c)
    return {"packets": out}


@app.post("/api/gen/packets")
def gen_create(request: Request, data: dict = Body(default={})):
    """Generate a packet: the filters and sequence in `params`, the people it is for (`users`: id and unread), a name and
    PDF settings.  Its questions go on the read list of everyone it is for."""
    me = person(request)
    db = get_db()
    params = data.get("params") if isinstance(data.get("params"), dict) else {}
    users = [{"id": int(u["id"]), "unread": bool(u.get("unread", True))} for u in data.get("users") or [] if u.get("id")]
    if not users:
        users = [{"id": me.id, "unread": True}]
    params["users"] = users
    ids = gen.generate(db, params)
    if not ids:
        raise ApiError(409, "nothing")
    name = " ".join(str(data.get("name") or "").split())[:80] or f"Packet {pt_day()}"
    settings = exporter.clean_settings(data.get("settings") or jload(me.p.get("prefs"), {}))
    gid = db.run("INSERT INTO gen_packets (owner_id, name, created_at, params, qids, settings, users, shared, batches) "
                 "VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]')", me.id, name, iso(), jdump(params), jdump(ids), jdump(settings), jdump(users)).rowid
    batches = gen.add_reads(db, [u["id"] for u in users], me.id, qids=ids, source=f"packet:{gid}")
    db.run("UPDATE gen_packets SET batches = ? WHERE id = ?", jdump(batches), gid)
    return {"id": gid, "count": len(ids)}


@app.get("/api/gen/packets/{gid}")
def gen_packet(gid: int, request: Request):
    me = person(request)
    db = get_db()
    r = visible(db, me, gid)
    shared = jload(r["shared"], [])
    ids = [r["owner_id"], *shared]
    names = {p["id"]: p["username"] for p in db.all(f"SELECT id, username FROM people WHERE id IN ({','.join('?' * len(ids))})", *ids)}
    return {"id": r["id"], "name": r["name"], "created_at": r["created_at"], "own": r["owner_id"] == me.id,
            "settings": jload(r["settings"], {}), "questions": gen.questions(jload(r["qids"], [])),
            "owner": names.get(r["owner_id"], "?"), "shared": [names[i] for i in shared if i in names]}


def pdf_packet(me, r, plain=False):
    """A generated packet as the exporter's packet (the generating person's school on the title page; no source named)."""
    return {"id": r["id"], "name": r["name"], "level": "HS", "school_name": me.p.get("school_name") or "Practice", "school_slug": "gen",
            "first_published_at": None, "published_at": None, "contacts": [], "tags": [], "difficulty": None,
            "questions": gen.questions(jload(r["qids"], []), plain)}


@app.post("/api/gen/packets/{gid}/pdf")
def gen_pdf(gid: int, request: Request, data: dict = Body(default={})):
    """The packet's PDF, with its own settings (or these): cached on the Volume until the season ends."""
    me = person(request)
    db = get_db()
    r = visible(db, me, gid)
    s = exporter.clean_settings(data.get("settings") or jload(r["settings"], {}))
    key = hashlib.sha256((r["qids"] + json.dumps(s, sort_keys=True) + (me.p.get("school_name") or "")).encode()).hexdigest()[:16]
    rel = f"gen/pdf/{gid}-{key}.pdf"
    pdf = storage.read(rel)
    if not pdf:
        guards.require_compute(db)
        try:
            pdf = exporter.compile_pdfs(db, [pdf_packet(me, r)], s)[r["id"]]
        except Exception:   # some math LaTeX wouldn't take after all: again with all math as plain text
            pdf = exporter.compile_pdfs(db, [pdf_packet(me, r, plain=True)], s)[r["id"]]
        storage.write(rel, pdf)
    return download(pdf, f"{slugify(r['name'])}.pdf", "application/pdf")


@app.post("/api/gen/packets/{gid}/export")
def gen_export(gid: int, request: Request, data: dict = Body(default={})):
    """The other formats: CSV, plain TeX, the TeX ZIP, JSON."""
    me = person(request)
    db = get_db()
    r = visible(db, me, gid)
    pk = pdf_packet(me, r)
    fmt = data.get("format")
    s = exporter.clean_settings(data.get("settings") or jload(r["settings"], {}))
    if fmt == "json":
        return download(exporter.json_bytes([pk]), f"{slugify(r['name'])}.json", "application/json; charset=utf-8")
    if fmt == "plaintex":
        return download(exporter.plain_tex_document([pk]).encode("utf-8"), f"{slugify(r['name'])}.tex", "application/x-tex; charset=utf-8")
    if fmt in ("zip", "tex"):
        return download(exporter.tex_zip(db, [pk], s), f"{slugify(r['name'])}.zip", "application/zip")
    rows, _, _ = exporter.build_rows([pk])
    return download(exporter.csv_bytes(rows), f"{slugify(r['name'])}.csv", "text/csv; charset=utf-8")


@app.put("/api/gen/packets/{gid}")
def gen_update(gid: int, request: Request, data: dict = Body(default={})):
    """The owner renames it, changes its PDF settings, or shares it (anyone, from any school)."""
    me = person(request)
    db = get_db()
    r = visible(db, me, gid)
    if r["owner_id"] != me.id:
        raise ApiError(403, "no_access")
    if "name" in data:
        db.run("UPDATE gen_packets SET name = ? WHERE id = ?", " ".join(str(data["name"]).split())[:80] or r["name"], gid)
    if isinstance(data.get("settings"), dict):
        db.run("UPDATE gen_packets SET settings = ? WHERE id = ?", jdump(exporter.clean_settings(data["settings"])), gid)
    if isinstance(data.get("shared"), list):
        ids = sorted({int(i) for i in data["shared"] if str(i).isdigit() and int(i) != me.id})
        db.run("UPDATE gen_packets SET shared = ? WHERE id = ?", jdump(ids), gid)
    return {"ok": True}


@app.delete("/api/gen/packets/{gid}")
def gen_delete(gid: int, request: Request, unread: int = 0):
    """The owner deletes it; with unread=1 its questions come off the read lists it put them on."""
    me = person(request)
    db = get_db()
    r = visible(db, me, gid)
    if r["owner_id"] != me.id:
        raise ApiError(403, "no_access")
    stmts = [("DELETE FROM gen_packets WHERE id = ?", (gid,))]
    if unread:
        for b in jload(r["batches"], []):
            stmts += [("DELETE FROM gen_read_items WHERE batch_id = ?", (b,)), ("DELETE FROM gen_batches WHERE id = ?", (b,))]
    with db.tx() as tx:
        tx.many(stmts)
    import glob
    import os
    for f in glob.glob(storage.path(f"gen/pdf/{gid}-*.pdf")):
        os.remove(f)
    return {"ok": True}


@app.post("/api/gen/packets/{gid}/unread")
def gen_unread(gid: int, request: Request, data: dict = Body(default={})):
    """Return the rest (the owner, where practice stopped): those questions leave the packet (its count, web version and
    PDFs) and the read lists it put them on, so they can come up again."""
    me = person(request)
    db = get_db()
    r = visible(db, me, gid)
    if r["owner_id"] != me.id:
        raise ApiError(403, "no_access")
    have = jload(r["qids"], [])
    drop = {str(q) for q in data.get("qids") or []} & set(have)
    batches = jload(r["batches"], [])
    stmts = [("UPDATE gen_packets SET qids = ? WHERE id = ?", (jdump([q for q in have if q not in drop]), gid))]
    if batches:
        stmts += [(f"DELETE FROM gen_read_items WHERE batch_id IN ({','.join('?' * len(batches))}) AND qid = ?", (*batches, q)) for q in drop]
    if drop:
        db.many(stmts)
    return {"count": len(drop), "left": len(have) - len(drop)}


# ------------------------------------------------------------------ read lists
def targets(db, me, data):
    """Whose read list an addition goes on: anyone named (any school); a captain also their whole school or a group."""
    out = []
    for t in data.get("targets") or [{"person_id": me.id}]:
        if t.get("person_id"):
            out.append(int(t["person_id"]))
        elif t.get("school_id") or t.get("group_id"):
            if not me.captain:
                raise ApiError(403, "captains_only")
            if t.get("school_id"):
                if int(t["school_id"]) != me.school_id:
                    raise ApiError(403, "no_access")
                out += [p["id"] for p in db.all("SELECT id FROM people WHERE school_id = ? AND deleted_at IS NULL", me.school_id)]
            else:
                g = db.one("SELECT id, kind, school_id FROM people_groups WHERE id = ?", int(t["group_id"]))
                if not g or g["school_id"] != me.school_id:
                    raise ApiError(403, "no_access")
                if g["kind"] == "captains":
                    out += [p["id"] for p in db.all("SELECT id FROM people WHERE school_id = ? AND role = 'captain' AND deleted_at IS NULL", me.school_id)]
                else:
                    out += [m["person_id"] for m in db.all("SELECT person_id FROM group_members WHERE group_id = ?", g["id"])]
    return list(dict.fromkeys(out))


@app.post("/api/gen/reads")
def gen_add_reads(request: Request, data: dict = Body(default={})):
    """Add to read lists: whole rounds [{set, round}] and single question IDs (pasted, one per line or separated by commas)."""
    me = person(request)
    db = get_db()
    rounds = [(str(x.get("set") or ""), str(x.get("round") or "")) for x in data.get("rounds") or [] if x.get("set") and x.get("round")]
    raw = [q for q in (str(x).strip().strip('"\'') for x in (data.get("qids") or [])) if q][:20000]
    qids = gen.known_ids(raw)   # anything else pasted along (headers, other columns' words) is left out
    who = targets(db, me, data)
    return {"batches": gen.add_reads(db, who, me.id, rounds, qids), "ids": len(qids), "unknown": len(set(raw)) - len(qids)}


@app.get("/api/gen/reads")
def gen_reads(request: Request, person_id: int = 0):
    """A person's read list, addition by addition: who added it and when, its rounds and its single questions."""
    me = person(request)
    db = get_db()
    pid = person_id or me.id
    bs = db.all("SELECT b.*, p.username AS by_name FROM gen_batches b LEFT JOIN people p ON p.id = b.added_by WHERE b.person_id = ? "
                "ORDER BY b.created_at DESC, b.id DESC", pid)
    items = db.all(f"SELECT * FROM gen_read_items WHERE batch_id IN ({','.join('?' * len(bs)) or 'NULL'})", *[b["id"] for b in bs]) if bs else []
    out = []
    for b in bs:
        mine = [i for i in items if i["batch_id"] == b["id"]]
        out.append({"id": b["id"], "by": b["by_name"], "at": b["created_at"], "source": b["source"],
                    "rounds": [{"set": i["set_name"], "round": i["round"]} for i in mine if not i["qid"]],
                    "qids": [i["qid"] for i in mine if i["qid"]]})
    return {"batches": out, "count": len(gen.read_ids(db, pid))}


@app.delete("/api/gen/reads/{bid}")
def gen_remove_reads(bid: int, request: Request, data: dict = Body(default={})):
    """Remove an addition from a read list (only from your own, or one you made): whole, or some rounds and questions."""
    me = person(request)
    db = get_db()
    b = db.one("SELECT * FROM gen_batches WHERE id = ?", bid)
    if not b or (b["person_id"] != me.id and b["added_by"] != me.id):
        raise ApiError(404, "not_found")
    rounds, qids = data.get("rounds") or [], data.get("qids") or []
    if not rounds and not qids:
        db.many([("DELETE FROM gen_read_items WHERE batch_id = ?", (bid,)), ("DELETE FROM gen_batches WHERE id = ?", (bid,))])
        return {"ok": True}
    db.many([("DELETE FROM gen_read_items WHERE batch_id = ? AND set_name = ? AND round = ? AND qid IS NULL", (bid, r["set"], r["round"]))
             for r in rounds] + [("DELETE FROM gen_read_items WHERE batch_id = ? AND qid = ?", (bid, q)) for q in qids])
    return {"ok": True}


@app.get("/api/gen/image/{name}")
def gen_image(name: str, request: Request):
    person(request)
    data = gen.image_png(name)
    if not data:
        raise ApiError(404, "not_found")
    return Response(data, media_type="image/png", headers={"Cache-Control": "private, max-age=604800"})


def season_cleanup(db):
    """At the start of a season, generated packets' PDFs go (they are made again when asked for)."""
    cur = season_of(now())
    r = db.one("SELECT value FROM settings WHERE key = 'gen_pdf_season'")
    if (r and json.loads(r["value"])) != cur:
        storage.remove_tree("gen/pdf")
        db.run("INSERT INTO settings (key, value) VALUES ('gen_pdf_season', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", json.dumps(cur))
        return True
    return False
