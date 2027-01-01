"""HTTP API (FastAPI).  Every route except /api/signin needs `Authorization: Bearer <code>`."""
import io
import json
import os
import random
import re
import secrets
import threading
import time
from datetime import timedelta, timezone

import httpx

from fastapi import Body, FastAPI, File, Form, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse

from . import ai, auth, discordbot, exporter, guards, importer, lenient, official, prompts, search, shared, storage
from .access import Perms, require_admin, require_captain, require_person
from .auth import Me
from .db import DBError, get_db, jdump, jload
from .questions import (check_hash, check_info, clean, content_key, from_row, has_content, reindex, to_cols, unfinished)
from .util import (SUBJECTS, ApiError, all_settings, check_discord, check_initials, check_username, iso, new_qid, now, parse_iso,
                   pt_day, season_of, set_setting, slugify, window_bounds)

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
ORIGINS = [o.strip() for o in os.environ.get("ROUNDSHARE_ORIGINS", "https://bowl.uhsscienceclub.org").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_origin_regex=r"^http://(localhost|127\.0\.0\.1)(:\d+)?$",
                   allow_methods=["*"], allow_headers=["*"], expose_headers=["Content-Disposition", "Server-Timing"],
                   max_age=86400)

@app.middleware("http")
async def timing(request, call_next):
    """Server-Timing: total time and database round trips, for performance checks."""
    from .db import TRIPS
    t0 = time.time()
    tok = TRIPS.set([0])
    trips = TRIPS.get()
    try:
        response = await call_next(request)
    except Exception as e:   # noqa: BLE001  an unexpected error still answers with JSON and CORS headers (else the
        response = _err(request, 500, "server_error", repr(e)[:300])   # browser reports a CORS failure and looks offline
        origin = request.headers.get("origin", "")
        if origin in ORIGINS or re.match(r"^http://(localhost|127\.0\.0\.1)(:\d+)?$", origin):
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
    finally:
        TRIPS.reset(tok)
    response.headers["Server-Timing"] = f"app;dur={1000 * (time.time() - t0):.0f}, db;desc=\"{trips[0]} trips\""
    # a change to a person: their Discord nickname and roles follow (in the background)
    if request.method != "GET" and response.status_code < 400 and discordbot.enabled():
        m = PERSON_PATH.match(request.url.path)
        try:
            if m:
                discordbot.sync_soon(get_db(), int(m.group(1)))
            elif request.url.path in ("/api/me/grade", "/api/school/new-year", "/api/school/remove-unc"):
                for r in get_db().all("SELECT id FROM people WHERE discord_id IS NOT NULL AND school_id IS NOT NULL"):
                    discordbot.sync_soon(get_db(), r["id"])
        except Exception as e:   # noqa: BLE001
            print("discord sync", repr(e)[:200])
    return response


PERSON_PATH = re.compile(r"^/api/(?:admin/)?people/(\d+)(?:/(?:remove|promote|undelete|move|demote|erase))?$")


# Background work: app.py replaces these with Modal spawns; locally they run in threads.
jobs = {
    "check": lambda qid, pid, job, gemma=False: threading.Thread(target=ai.run_check, args=(qid, pid, job, gemma), daemon=True).start(),
    "review": lambda rid, pid, settings: threading.Thread(target=ai.run_review, args=(rid, pid, settings), daemon=True).start(),
    "precompile": lambda pid, person_id=None: threading.Thread(target=precompile, args=(pid, person_id), daemon=True).start(),
    "import": lambda token, pid, text, heavy: threading.Thread(target=run_import, args=(token, pid, text, heavy), daemon=True).start(),
}


# Every refusal and failure carries a short error code ("ref"); the page shows it, and the same code is in the Modal
# logs with the request, so a report like "error code 3fa9c1" finds the line.
def _err(request, status, code, detail=None, ref=None):
    ref = ref or secrets.token_hex(3)
    print(f"ERR {ref} {status} {code} {request.method} {request.url.path} {str(detail)[:300] if detail else ''}")
    if status >= 500 and code not in ("discord", "latex_failed", "exhausted", "ai_failed"):   # a crash: #admin hears of it
        try:
            discordbot.alert(get_db(), f"`ERR {ref}` {status} {code} {request.method} {request.url.path} {str(detail)[:300] if detail else ''}")
        except Exception:   # noqa: BLE001
            pass
    return JSONResponse({"error": code, "detail": detail, "ref": ref}, status_code=status)


@app.exception_handler(ApiError)
def _api_error(request, e):
    ref = e.detail.get("ref") if isinstance(e.detail, dict) else None
    return _err(request, e.status, e.code, e.detail, ref)


@app.exception_handler(DBError)
def _db_error(request, e):
    msg = str(e)
    code = "conflict" if "UNIQUE" in msg else "db_error"
    return _err(request, 409 if code == "conflict" else 500, code, msg[:300])


@app.exception_handler(Exception)
def _any_error(request, e):
    return _err(request, 500, "server_error", repr(e)[:300])


def me_of(request: Request) -> Me:
    h = request.headers.get("authorization", "")
    code = h[7:].strip() if h.lower().startswith("bearer ") else ""
    db = get_db()
    me = auth.identify(db, code, client_ip(request))
    if me.id and (not me.p.get("last_seen_at") or (now() - parse_iso(me.p["last_seen_at"])).total_seconds() > 3600):
        auth.touch(db, me)
    return me


def client_ip(request):
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "?")


async def body(request):
    try:
        return await request.json()
    except ValueError:
        raise ApiError(400, "bad_json")


# ================================================================ sign-in, me, settings
@app.post("/api/signin")
def signin(request: Request, data: dict = Body(default={})):
    me = auth.identify(get_db(), str(data.get("code", "")), client_ip(request))
    return me_payload(me)


def join_code(db, sid, reset=False):
    """A school's join code: "JOIN" and six letters or digits, made the first time it is asked for."""
    if not reset:
        r = db.one("SELECT join_code FROM schools WHERE id = ?", sid)
        if r and r["join_code"]:
            return r["join_code"]
    from .util import ALNUM
    for _ in range(10):
        c = "JOIN" + "".join(secrets.choice(ALNUM) for _ in range(6))
        if not db.one("SELECT 1 FROM schools WHERE join_code = ?", c):
            db.run("UPDATE schools SET join_code = ? WHERE id = ?", c, sid)
            return c
    raise ApiError(500, "code_collision")


@app.post("/api/join/check")
def join_check(request: Request, data: dict = Body(default={})):
    """A join code typed at sign-in: which school it lets you join."""
    s = auth.join_school(get_db(), str(data.get("code", "")), client_ip(request))
    return {"school": s["name"]}


@app.post("/api/join")
def join(request: Request, data: dict = Body(default={})):
    """Make your own student account with a school's join code; returns your personal code (shown once)."""
    db = get_db()
    s = auth.join_school(db, str(data.get("code", "")), client_ip(request))
    guards.require_writes(db)
    u = check_username(str(data.get("username") or "").strip().lower())
    if db.one("SELECT 1 FROM people WHERE username = ?", u):
        raise ApiError(409, "taken")
    initials = check_initials(data.get("initials"))
    if not initials:
        raise ApiError(400, "bad_initials")
    pid = db.run("INSERT INTO people (school_id, username, role, grade, initials, created_at) VALUES (?, ?, 'student', ?, ?, ?)",
                 s["id"], u, grade_of(data.get("grade")), initials, iso()).rowid
    return {"code": auth.issue_code(db, pid), "username": u}


@app.post("/api/school/join-code")
def reset_join_code(request: Request):
    me = me_of(request)
    require_captain(me)
    return {"join_code": join_code(get_db(), me.school_id, reset=True)}


@app.post("/api/admin/schools/{sid}/join-code")
def admin_reset_join_code(sid: int, request: Request):
    require_admin(me_of(request))
    return {"join_code": join_code(get_db(), sid, reset=True)}


@app.get("/")
def root():
    """Visits to the bare address (health checks, link previews) get a plain answer instead of a 404."""
    return {"ok": True}


@app.get("/api/me")
def me_route(request: Request):
    return me_payload(me_of(request))


def me_payload(me):
    db = get_db()
    out = {"admin": me.admin, "flags": guards.flags(db), "admin_discord": all_settings(db).get("admin_discord") or "",
           "discord_linked": bool(me.p.get("discord_id")), "discord_invite": discordbot.INVITE}
    if me.admin:
        return out
    p = me.p
    st = ai.status(db, p["id"], me.captain)
    out.update(person={"id": p["id"], "username": p["username"], "role": p["role"], "grade": p["grade"],
                       "discord": p["discord"], "school_id": p["school_id"], "school_name": p.get("school_name"),
                       "school_active": p.get("school_active"), "school_level": p.get("school_level")},
               prefs=jload(p["prefs"], {}), budget=st["budget"], review=st["review"], reviews_left=st["reviews_left"],
               reviews_daily=st["reviews_daily"],
               new_year_due=bool(me.captain and new_year_due(p)),
               subcategories=prompts.get().subcategories, subjects=SUBJECTS,
               banner=me.captain and guards.banner(db), season=season_of(now()))
    return out


PREF_KEYS = set(exporter.DEFAULT_SETTINGS) | {"lint", "move_blanks", "move_split", "find"}


@app.put("/api/me/prefs")
def put_prefs(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    require_person(me)
    prefs = {k: v for k, v in (data.get("prefs") or {}).items() if k in PREF_KEYS}
    prefs = {**exporter.clean_settings(prefs), **{k: bool(prefs.get(k, True)) for k in ("lint", "move_blanks", "move_split")},
             # Ctrl+F in the editor: "" (the filter, offering the browser's search), "filter" (the filter alone) or "browser"
             "find": prefs.get("find") if prefs.get("find") in ("filter", "browser") else ""}
    db = get_db()
    guards.require_writes(db)
    db.run("UPDATE people SET prefs = ?, logo_image_id = ? WHERE id = ?", jdump(prefs), prefs["logo"], me.id)
    return {"prefs": prefs}


@app.post("/api/me/code")
def reset_own_code(request: Request):
    """A new login token for yourself (the old one stops working); shown once."""
    me = me_of(request)
    require_person(me)
    return {"code": auth.issue_code(get_db(), me.id)}


@app.put("/api/me/discord")
def put_discord(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    require_captain(me)
    d = check_discord(data.get("discord"))
    get_db().run("UPDATE people SET discord = ? WHERE id = ?", d, me.id)
    return {"discord": d}


@app.put("/api/me/grade")
def put_grade(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    require_person(me)
    g = grade_of(data.get("grade"))
    get_db().run("UPDATE people SET grade = ? WHERE id = ?", g, me.id)
    return {"grade": g}


@app.get("/api/directory")
def directory(request: Request):
    db = get_db()
    me = me_of(request)
    schools, people, groups = db.many([
        ("SELECT id, name FROM schools WHERE active = 1 ORDER BY name", ()),
        ("SELECT p.id, p.username, p.school_id, p.role FROM people p LEFT JOIN schools s ON s.id = p.school_id "
         "WHERE p.deleted_at IS NULL AND (p.school_id IS NULL OR s.active = 1) ORDER BY p.username", ()),
        ("SELECT g.id, g.school_id, g.name, g.kind FROM people_groups g JOIN schools s ON s.id = g.school_id "
         "WHERE s.active = 1 AND (g.kind = 'captains' OR g.school_id = ?) ORDER BY g.name", (me.school_id or 0,)),
    ])
    return {"schools": schools, "people": people, "groups": groups}


@app.get("/api/tags")
def tags(request: Request):
    me_of(request)
    return {"tags": [r["name"] for r in get_db().all("SELECT name FROM tags ORDER BY name")]}


@app.put("/api/tags/rename")
def rename_tag(request: Request, data: dict = Body(default={})):
    """A captain renames a tag everywhere (published packets too).  To a name that exists: the two merge (the page asks
    first); the school's PDF preset for the old name follows unless the new name has one."""
    me = me_of(request)
    require_captain(me)
    db = get_db()
    old = str(data.get("old") or "").strip().lstrip("#")
    new = re.sub(r"\s+", " ", str(data.get("new") or "")).strip().lstrip("#")[:40]
    a = db.one("SELECT id, name FROM tags WHERE lower(name) = lower(?)", old)
    if not a or not new:
        raise ApiError(404 if not a else 400, "not_found" if not a else "bad_name")
    b = db.one("SELECT id FROM tags WHERE lower(name) = lower(?) AND id != ?", new, a["id"])
    with db.tx() as tx:
        if b:   # merge into the existing tag
            tx.many([("INSERT OR IGNORE INTO packet_tags (packet_id, tag_id) SELECT packet_id, ? FROM packet_tags WHERE tag_id = ?", (b["id"], a["id"])),
                     ("DELETE FROM packet_tags WHERE tag_id = ?", (a["id"],)), ("DELETE FROM tags WHERE id = ?", (a["id"],)),
                     ("UPDATE tags SET name = ? WHERE id = ?", (new, b["id"]))])
        else:
            tx.run("UPDATE tags SET name = ? WHERE id = ?", new, a["id"])
        tx.many([("UPDATE OR IGNORE pdf_presets SET tag = ? WHERE tag = ?", (new.lower(), a["name"].lower())),
                 ("DELETE FROM pdf_presets WHERE tag = ?", (a["name"].lower(),))] if a["name"].lower() != new.lower() else [])
    return {"ok": True, "merged": bool(b)}


# ================================================================ PDF presets (a school's own, and one per tag)
@app.get("/api/presets")
def get_presets(request: Request):
    """The PDF presets of your school: its own ("") and each tag's, as complete settings."""
    me = me_of(request)
    require_person(me)
    rows = get_db().all("SELECT tag, settings FROM pdf_presets WHERE school_id = ?", me.school_id or 0)
    return {"presets": {r["tag"]: exporter.prefs_settings(r["settings"]) for r in rows}, "can_edit": bool(me.captain and me.school_id)}


@app.put("/api/presets")
def put_preset(request: Request, data: dict = Body(default={})):
    """A captain sets the school's preset (tag "") or a tag's; settings null removes it."""
    me = me_of(request)
    require_captain(me)
    db = get_db()
    tag = str(data.get("tag") or "").strip().lstrip("#").lower()[:40]
    if data.get("settings") is None:
        db.run("DELETE FROM pdf_presets WHERE school_id = ? AND tag = ?", me.school_id, tag)
        return {"ok": True}
    st = exporter.clean_settings(data["settings"])
    db.run("INSERT INTO pdf_presets (school_id, tag, settings, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) "
           "ON CONFLICT(school_id, tag) DO UPDATE SET settings = excluded.settings, updated_by = excluded.updated_by, "
           "updated_at = excluded.updated_at", me.school_id, tag, jdump(st), me.id, iso())
    return {"settings": st}


# ================================================================ releases (another school's published packet, to your own people)
@app.put("/api/packets/{pid}/release")
def release_packet(pid: int, request: Request, data: dict = Body(default={})):
    """A captain who can read a packet another school published lets people of their own school read it too: the whole
    school, its groups or its people (this list replaces the school's earlier one)."""
    me = me_of(request)
    require_captain(me)
    db = get_db()
    p = Perms(db, me).packet(pid)
    if not p["published_at"] or p["school_id"] == me.school_id:
        raise ApiError(409, "not_published" if not p["published_at"] else "own_packet")
    rows = []
    for e in data.get("entries") or []:
        if e.get("school_id") and int(e["school_id"]) == me.school_id:
            rows.append((me.school_id, None, None))
        elif e.get("group_id"):
            g = db.one("SELECT id FROM people_groups WHERE id = ? AND school_id = ?", int(e["group_id"]), me.school_id)
            if g:
                rows.append((None, None, g["id"]))
        elif e.get("person_id"):
            u = db.one("SELECT id FROM people WHERE id = ? AND school_id = ? AND deleted_at IS NULL", int(e["person_id"]), me.school_id)
            if u:
                rows.append((None, u["id"], None))
    t = iso()
    with db.tx() as tx:
        tx.many([("DELETE FROM packet_releases WHERE packet_id = ? AND by_school = ?", (pid, me.school_id))] +
                [("INSERT INTO packet_releases (packet_id, by_school, school_id, person_id, group_id, released_by, created_at) "
                  "VALUES (?, ?, ?, ?, ?, ?, ?)", (pid, me.school_id, sc, pe, g, me.id, t)) for sc, pe, g in dict.fromkeys(rows)])
    return {"ok": True}


# ================================================================ packets
def packet_summary(db, pkts, me):
    if not pkts:
        return []
    ids = [p["id"] for p in pkts]
    marks = ",".join("?" * len(ids))
    crows, trows, krows, vrows, erows = db.many([
        (f"SELECT packet_id, COUNT(*) AS n, SUM(CASE WHEN stem != '' THEN 1 ELSE 0 END) AS filled "
         f"FROM questions WHERE packet_id IN ({marks}) GROUP BY packet_id", ids),
        (f"SELECT pt.packet_id, t.name FROM packet_tags pt JOIN tags t ON t.id = pt.tag_id "
         f"WHERE pt.packet_id IN ({marks}) ORDER BY t.name", ids),
        ("SELECT school_id, discord FROM people WHERE role = 'captain' AND deleted_at IS NULL AND discord IS NOT NULL "
         "ORDER BY username", ()),
        (f"SELECT packet_id, at FROM packet_views WHERE person_id = ? AND packet_id IN ({marks})", [me.id or 0] + ids),
        (f"SELECT packet_id, MAX(updated_at) AS at FROM questions WHERE updated_by = ? AND packet_id IN ({marks}) "
         "GROUP BY packet_id", [me.id or 0] + ids),
    ])
    viewed = {r["packet_id"]: r["at"] for r in vrows}
    edited = {r["packet_id"]: r["at"] for r in erows}
    counts = {r["packet_id"]: r for r in crows}
    tg, caps = {}, {}
    for r in trows:
        tg.setdefault(r["packet_id"], []).append(r["name"])
    for r in krows:
        caps.setdefault(r["school_id"], []).append(r["discord"])
    out = []
    for p in pkts:
        c = counts.get(p["id"], {"n": 0, "filled": 0})
        out.append({"id": p["id"], "name": p["name"], "level": p["level"], "difficulty": p["difficulty"],
                    "print_difficulty": bool(p["print_difficulty"]), "school_id": p["school_id"],
                    "school_name": p["school_name"], "published_at": p["published_at"],
                    "first_published_at": p["first_published_at"],
                    "season": season_of(parse_iso(p["first_published_at"])) if p["first_published_at"] else None,
                    "audience": p["audience"], "tags": tg.get(p["id"], []), "count": c["n"], "filled": c["filled"] or 0,
                    "can_edit": p["can_edit"], "can_manage": p["can_manage"], "is_editor": p["is_editor"],
                    "community": p["community"], "contacts": caps.get(p["school_id"], []) if p["published_at"] else [],
                    "updated_at": p["updated_at"], "own": me.school_id == p["school_id"], "kind": p.get("kind"),
                    "snapshot": bool(p.get("snapshot")), "viewed_at": viewed.get(p["id"]), "edited_at": edited.get(p["id"]),
                    "created_at": p.get("created_at"), "official": bool(p.get("official")), "official_date": p.get("official_date"),
                    "name_detail": p.get("name_detail") or "",
                    "official_number": official.number(db, p["official_date"]) if p.get("official") and p.get("official_date") else None})
    return out


@app.get("/api/packets")
def list_packets(request: Request):
    me = me_of(request)
    db = get_db()
    perms = Perms(db, me)
    pkts = perms.visible_packets()
    if me.school_id and me.p.get("school_active") and not any(p.get("kind") == "dump" and p["school_id"] == me.school_id for p in pkts):
        ensure_dump(db, me.school_id)
        pkts = Perms(db, me).visible_packets()
    return {"packets": packet_summary(db, pkts, me)}


DUMP = "Dump"


def ensure_dump(db, school_id):
    """Each active school's Dump packet (created the first time it is needed); returns its id."""
    r = db.one("SELECT id FROM packets WHERE school_id = ? AND kind = 'dump'", school_id)
    if r:
        return r["id"]
    s = db.one("SELECT level, active FROM schools WHERE id = ?", school_id)
    if not s or not s["active"]:
        raise ApiError(409, "community")
    t = iso()
    old = db.one("SELECT id FROM packets WHERE school_id = ? AND lower(name) = 'dump'", school_id)
    if old:   # a packet someone named "Dump" before Dump packets existed
        db.run("UPDATE packets SET name = ? WHERE id = ?", unique_free(db, school_id, "Dump (old)"), old["id"])
    with db.tx() as tx:
        pid = tx.run("INSERT INTO packets (school_id, name, level, kind, created_at, updated_at) VALUES (?, ?, ?, 'dump', ?, ?)",
                     school_id, DUMP, s["level"] or "HS", t, t).rowid
        tx.run("INSERT INTO packet_editors (packet_id, school_id) VALUES (?, ?)", pid, school_id)
    return pid


def ensure_deleted(db, school_id):
    """A school's Deleted packet (made the first time a question is deleted); None for an inactive school."""
    r = db.one("SELECT id FROM packets WHERE school_id = ? AND kind = 'deleted'", school_id)
    if r:
        return r["id"]
    s = db.one("SELECT level, active FROM schools WHERE id = ?", school_id)
    if not s or not s["active"]:
        return None
    t = iso()
    with db.tx() as tx:
        pid = tx.run("INSERT INTO packets (school_id, name, level, kind, created_at, updated_at) VALUES (?, ?, ?, 'deleted', ?, ?)",
                     school_id, unique_free(db, school_id, "Deleted"), s["level"] or "HS", t, t).rowid
        tx.run("INSERT INTO packet_editors (packet_id, school_id) VALUES (?, ?)", pid, school_id)
    return pid


def unique_free(db, school_id, base):
    name, k = base, 2
    while db.one("SELECT 1 FROM packets WHERE school_id = ? AND name = ?", school_id, name):
        name, k = f"{base} ({k})", k + 1
    return name


def not_dump(p):
    if p.get("kind") == "dump":
        raise ApiError(409, "dump")


def unique_name(db, school_id, name, skip=None):
    name = (name or "").strip()
    if not name:
        raise ApiError(400, "bad_name")
    if name.lower() == DUMP.lower():
        raise ApiError(409, "name_taken")
    r = db.one("SELECT id FROM packets WHERE school_id = ? AND name = ?", school_id, name)
    if r and r["id"] != skip:
        raise ApiError(409, "name_taken")
    return name


@app.post("/api/packets")
def create_packet(request: Request, data: dict = Body(default={})):
    """Any member of a school makes packets.  A captain's packet starts shared with the school; a student's with just
    the student (the school's captains manage it, as for every packet whose list names no captain)."""
    me = me_of(request)
    require_person(me)
    if not me.school_id:
        raise ApiError(403, "no_school")
    db = get_db()
    guards.require_writes(db)
    name = unique_name(db, me.school_id, data.get("name"))
    level = me.p.get("school_level") or "HS"
    diff = data.get("difficulty") if data.get("difficulty") in ("RR", "Early DE", "Mid DE", "Late DE") else None
    pre = data.get("preload") or {}
    n = max(0, int(pre.get("n") or 0))
    subjects = [s for s in (pre.get("subjects") or []) if isinstance(s, str) and s.strip()]
    if n > 2000:
        raise ApiError(400, "too_many")
    t = iso()
    with db.tx() as tx:
        r = tx.run("INSERT INTO packets (school_id, name, level, difficulty, print_difficulty, created_by, created_at, "
                   "updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", me.school_id, name, level, diff,
                   1 if data.get("print_difficulty") else 0, me.id, t, t)
        pid = r.rowid
        stmts = [("INSERT INTO packet_editors (packet_id, school_id) VALUES (?, ?)", (pid, me.school_id)) if me.captain
                 else ("INSERT INTO packet_editors (packet_id, person_id) VALUES (?, ?)", (pid, me.id))]
        if n and subjects:
            pos = 1024.0
            for i in range(n):
                subj = subjects[i % len(subjects)] if pre.get("mode") != "random" else random.choice(subjects)
                for typ in ("TOSS-UP", "BONUS"):
                    stmts.append(("INSERT INTO questions (id, packet_id, position, type, subject, kind, created_at, updated_at) "
                                  "VALUES (?, ?, ?, ?, ?, 'SA', ?, ?)", (new_qid(), pid, pos, typ, subj, t, t)))
                    pos += 1024
        tx.many(stmts)
    return {"id": pid}


def packet_detail(db, perms, p):
    """Everything the editor needs for one packet, in two round trips (plus the access check)."""
    me = perms.me
    lists = perms.lists(p["id"])
    sids = sorted({e["school_id"] for e in lists["ed"] + lists["aud"] if e["school_id"]})
    pids = sorted({e["person_id"] for e in lists["ed"] + lists["aud"] if e["person_id"]})
    gids = sorted({e["group_id"] for e in lists["ed"] + lists["aud"] if e.get("group_id")})
    asids = sorted({p["school_id"]} | {e["school_id"] for e in lists["ed"] if e["school_id"]})
    apids = sorted({e["person_id"] for e in lists["ed"] if e["person_id"]})
    mk = lambda xs: ",".join("?" * len(xs)) or "NULL"
    rows, crows, rv, snames, pnames, authors, gnames, _v = db.many([
        ("SELECT q.*, a.username AS author_name, a.initials AS author_initials, u.username AS updated_name FROM questions q "
         "LEFT JOIN people a ON a.id = q.author_id LEFT JOIN people u ON u.id = q.updated_by "
         "WHERE q.packet_id = ? ORDER BY q.position", (p["id"],)),
        ("SELECT c.question_id, a.username, a.id FROM contributors c JOIN people a ON a.id = c.person_id "
         "WHERE c.question_id IN (SELECT id FROM questions WHERE packet_id = ?) ORDER BY c.first_at", (p["id"],)),
        ("SELECT * FROM packet_reviews WHERE packet_id = ? ORDER BY id DESC LIMIT 1", (p["id"],)),
        (f"SELECT id, name FROM schools WHERE id IN ({mk(sids)})", sids),
        (f"SELECT id, username FROM people WHERE id IN ({mk(pids)})", pids),
        (f"SELECT id, username FROM people WHERE deleted_at IS NULL AND (school_id IN ({mk(asids)}) OR id IN ({mk(apids)})) "
         "ORDER BY username", asids + apids),
        (f"SELECT g.id, g.name, s.name AS school FROM people_groups g LEFT JOIN schools s ON s.id = g.school_id WHERE g.id IN ({mk(gids)})", gids),
        # "most recently viewed by you" on the packets page
        ("INSERT OR REPLACE INTO packet_views (person_id, packet_id, at) SELECT ?, ?, ? WHERE ? IS NOT NULL",
         (me.id, p["id"], iso(), me.id)),
    ])
    contrib = {}
    for r in crows:
        contrib.setdefault(r["question_id"], []).append({"id": r["id"], "name": r["username"]})
    recent = iso(now() - timedelta(minutes=10))
    qs = []
    for r in rows:
        q = from_row(r)
        q.update(position=r["position"], version=r["version"], deleted_at=r.get("deleted_at"), author={"id": r["author_id"], "name": r["author_name"], "initials": r.get("author_initials")}
                 if r["author_id"] else None, contributors=contrib.get(r["id"], []), check=check_info(r),
                 checking=bool(r.get("check_started_at") and r["check_started_at"] > recent))
        qs.append(q)
    out = packet_summary(db, [p], me)[0]
    names = {("s", r["id"]): r["name"] for r in snames}
    names.update({("p", r["id"]): r["username"] for r in pnames})
    names.update({("g", r["id"]): f"{r['name']} ({r['school']})" if r["school"] else r["name"] for r in gnames})
    if p["can_manage"] or p["is_editor"]:
        out["editors"] = [entry(e, names) for e in lists["ed"]]
    if p["can_manage"]:
        out["viewers"] = [entry(e, names) for e in lists["aud"]]
        out["managers"] = perms.managers(p) if not p["community"] else []
    out["questions"] = qs
    out["ignored"] = jload(p.get("ignored"), []) if p.get("ignored") else []
    if rv and (p["can_manage"] or (me.captain and p["is_editor"])):
        rv = rv[0]
        out["review"] = {"id": rv["id"], "status": rv["status"], "result": jload(rv["result"]), "at": rv["created_at"],
                         "stale": rv["content_hash"] != exporter.packet_content_hash({**p, "questions": qs})}
        if rv["status"] == "running":   # its steps so far, and how far through the packet it has got
            out["review"]["progress"] = shared.get(f"rev:{rv['id']}")
    if me.captain and (p["can_manage"] or p["is_editor"]):
        out["authors"] = authors
    if p["published_at"]:
        out["pdf_settings"] = jload(p.get("pdf_settings"), None)
        # another school's captain: who of their own school they have released it to
        if me.captain and me.school_id and me.school_id != p["school_id"]:
            rel = [r for r in perms.rel.get(p["id"], []) if r["by_school"] == me.school_id]
            out["released"] = [entry(r, name_lookup(db, rel)) for r in rel]
    return out


def name_lookup(db, entries):
    sids = {e["school_id"] for e in entries if e["school_id"]}
    pids = {e["person_id"] for e in entries if e["person_id"]}
    gids = {e.get("group_id") for e in entries if e.get("group_id")}
    out = {}
    if gids:
        for r in db.all(f"SELECT g.id, g.name, s.name AS school FROM people_groups g LEFT JOIN schools s ON s.id = g.school_id "
                        f"WHERE g.id IN ({','.join('?' * len(gids))})", *gids):
            out[("g", r["id"])] = f"{r['name']} ({r['school']})" if r["school"] else r["name"]
    if sids:
        for r in db.all(f"SELECT id, name FROM schools WHERE id IN ({','.join('?' * len(sids))})", *sids):
            out[("s", r["id"])] = r["name"]
    if pids:
        for r in db.all(f"SELECT id, username, deleted_at FROM people WHERE id IN ({','.join('?' * len(pids))})", *pids):
            out[("p", r["id"])] = r["username"]
    return out


def entry(e, names):
    if e.get("group_id"):
        return {"group_id": e["group_id"], "name": names.get(("g", e["group_id"]), "?")}
    if e["school_id"]:
        return {"school_id": e["school_id"], "name": names.get(("s", e["school_id"]), "?")}
    return {"person_id": e["person_id"], "name": names.get(("p", e["person_id"]), "?")}


def author_candidates(db, p, lists):
    sids = {p["school_id"]} | {e["school_id"] for e in lists["ed"] if e["school_id"]}
    pids = {e["person_id"] for e in lists["ed"] if e["person_id"]}
    rows = db.all(f"SELECT id, username FROM people WHERE deleted_at IS NULL AND (school_id IN ({','.join('?' * len(sids))})"
                  + (f" OR id IN ({','.join('?' * len(pids))})" if pids else "") + ") ORDER BY username", *sids, *pids)
    return rows


@app.get("/api/packets/{pid}")
def get_packet(pid: int, request: Request):
    me = me_of(request)
    db = get_db()
    perms = Perms(db, me)
    p = perms.packet(pid)
    return packet_detail(db, perms, p)


@app.patch("/api/packets/{pid}")
def patch_packet(pid: int, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    p = Perms(db, me).packet(pid, "manage")
    guards.require_writes(db)
    sets, args = [], []
    if "name" in data:
        not_dump(p)
        if p.get("official"):   # official names are "School (detail) MM/DD/YYYY": change the detail or date instead
            raise ApiError(409, "official_name")
        sets.append("name = ?")
        args.append(unique_name(db, p["school_id"], data["name"], pid))
    if "level" in data:
        if p["published_at"]:
            raise ApiError(409, "published")
        sets.append("level = ?")
        args.append("MS" if data["level"] == "MS" else "HS")
    if "difficulty" in data:
        sets.append("difficulty = ?")
        args.append(data["difficulty"] if data["difficulty"] in ("RR", "Early DE", "Mid DE", "Late DE") else None)
    if "print_difficulty" in data:
        sets.append("print_difficulty = ?")
        args.append(1 if data["print_difficulty"] else 0)
    if sets:
        db.run(f"UPDATE packets SET {', '.join(sets)}, updated_at = ? WHERE id = ?", *args, iso(), pid)
    return {"ok": True}


@app.delete("/api/packets/{pid}")
def delete_packet(pid: int, request: Request):
    me = me_of(request)
    db = get_db()
    p = Perms(db, me).packet(pid, "manage")
    not_dump(p)
    if p["published_at"]:
        raise ApiError(409, "published")
    delete_packets(db, me, [pid])
    return {"ok": True}


def delete_packets(db, me, pids):
    """Delete packets with their questions (tombstoned, so open editors can say who deleted them)."""
    from .questions import fts_enabled
    stmts = []
    for pid in pids:
        sub = "SELECT id FROM questions WHERE packet_id = ?"
        t = iso()
        stmts += [("INSERT OR REPLACE INTO deleted_questions (id, packet_id, deleted_by, deleted_at) "
                   "SELECT id, packet_id, ?, ? FROM questions WHERE packet_id = ?", (me.id, t, pid))]
        owner = db.one("SELECT school_id FROM packets WHERE id = ?", pid)
        to = ensure_deleted(db, owner["school_id"]) if owner else None
        if to:   # questions with something in them are kept in the school's Deleted packet
            stmts.append(("UPDATE questions SET packet_id = ?, deleted_at = ?, position = 0, updated_at = ? WHERE packet_id = ? AND "
                          "(trim(stem) != '' OR trim(answer) != '' OR image_id IS NOT NULL)", (to, t, t, pid)))
        if fts_enabled(db):
            stmts.append((f"DELETE FROM question_fts WHERE id IN ({sub})", (pid,)))
        stmts += [(f"DELETE FROM contributors WHERE question_id IN ({sub})", (pid,)),
                  ("DELETE FROM questions WHERE packet_id = ?", (pid,))]
        stmts += [(f"DELETE FROM {t} WHERE packet_id = ?", (pid,))
                  for t in ("packet_editors", "packet_audience", "packet_tags", "packet_reviews", "pdf_cache")]
        stmts.append(("DELETE FROM packets WHERE id = ?", (pid,)))
    stmts.append(("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM packet_tags)", ()))
    with db.tx() as tx:
        tx.many(stmts)
    for pid in pids:
        exporter.drop_cache(db, pid)


@app.post("/api/packets/{pid}/template")
def template(pid: int, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    p = Perms(db, me).packet(pid, "manage")
    if p["community"]:
        raise ApiError(403, "captains_only")
    not_dump(p)
    guards.require_writes(db)
    name = unique_name(db, p["school_id"], data.get("name"))
    # the new-packet window can change the difficulty while copying the layout
    diff = data["difficulty"] if "difficulty" in data and data["difficulty"] in (None, "RR", "Early DE", "Mid DE", "Late DE") else p["difficulty"]
    t = iso()
    with db.tx() as tx:
        new = tx.run("INSERT INTO packets (school_id, name, level, difficulty, print_difficulty, created_by, created_at, "
                     "updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", p["school_id"], name, p["level"], diff,
                     p["print_difficulty"], me.id, t, t).rowid
        tx.run("INSERT INTO packet_editors (packet_id, school_id, person_id, group_id) SELECT ?, school_id, person_id, group_id "
               "FROM packet_editors WHERE packet_id = ?", new, pid)
        tx.run("INSERT INTO packet_tags (packet_id, tag_id) SELECT ?, tag_id FROM packet_tags WHERE packet_id = ?", new, pid)
        tx.many([("INSERT INTO questions (id, packet_id, position, type, subject, kind, created_at, updated_at) "
                  "VALUES (?, ?, ?, ?, ?, 'SA', ?, ?)", (new_qid(), new, r["position"], r["type"], r["subject"], t, t))
                 for r in tx.all("SELECT type, subject, position FROM questions WHERE packet_id = ? ORDER BY position", pid)])
    return {"id": new}


def clean_entries(db, entries, me=None):
    """[(school_id, person_id, group_id)] of the entries that exist (a group: one's own school's, or a Captains group)."""
    out = []
    for e in entries or []:
        if e.get("group_id"):
            g = db.one("SELECT school_id, kind FROM people_groups WHERE id = ?", int(e["group_id"]))
            if g and (g["kind"] == "captains" or (me and g["school_id"] == me.school_id)):
                out.append((None, None, int(e["group_id"])))
        elif e.get("school_id"):
            if db.one("SELECT 1 FROM schools WHERE id = ? AND active = 1", int(e["school_id"])):
                out.append((int(e["school_id"]), None, None))
        elif e.get("person_id"):
            if db.one("SELECT 1 FROM people WHERE id = ? AND deleted_at IS NULL", int(e["person_id"])):
                out.append((None, int(e["person_id"]), None))
    return list(dict.fromkeys(out))


@app.put("/api/packets/{pid}/access")
def put_access(pid: int, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    p = Perms(db, me).packet(pid, "manage")
    if p["community"]:
        raise ApiError(409, "community")
    not_dump(p)
    entries = clean_entries(db, data.get("entries"), me)
    caps = [r["id"] for r in db.all("SELECT id FROM people WHERE school_id = ? AND role = 'captain' AND deleted_at IS NULL",
                                    p["school_id"])]
    own_caps = db.one("SELECT id FROM people_groups WHERE school_id = ? AND kind = 'captains'", p["school_id"])
    if caps and not any(s == p["school_id"] or pid_ in caps or (own_caps and g == own_caps["id"]) for s, pid_, g in entries):
        raise ApiError(409, "need_captain")
    with db.tx() as tx:
        tx.many([("DELETE FROM packet_editors WHERE packet_id = ?", (pid,))] +
                [("INSERT INTO packet_editors (packet_id, school_id, person_id, group_id) VALUES (?, ?, ?, ?)", (pid, sc, person, g))
                 for sc, person, g in entries] + [("UPDATE packets SET updated_at = ? WHERE id = ?", (iso(), pid))])
    return {"ok": True}


@app.put("/api/packets/{pid}/publish")
def publish(pid: int, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    p = Perms(db, me).packet(pid, "manage")
    not_dump(p)
    audience = data.get("audience") if data.get("audience") in ("chosen", "captains") else "everyone"
    if p.get("official"):   # always to every school's captains, and never with a blank question or any error
        audience = "captains"
        if not p["published_at"]:
            qs = [from_row(r) for r in db.all("SELECT * FROM questions WHERE packet_id = ? ORDER BY position", pid)]
            bad = official.problems(qs)
            if bad:
                raise ApiError(400, "official_problems", {"problems": bad})
    viewers = clean_entries(db, data.get("viewers"), me) if audience == "chosen" else []
    if audience == "captains":   # stored as the all-captains group, so captains added later see it too
        allc = db.one("SELECT id FROM people_groups WHERE kind = 'allcaptains'")
        audience, viewers = "chosen", [(None, None, allc["id"])] if allc else []
    t = iso()
    # the PDF settings it is published with (the Published tab's download, and the web version, use them)
    pdf = jdump(exporter.clean_settings(data["pdf_settings"])) if isinstance(data.get("pdf_settings"), dict) else p.get("pdf_settings")
    with db.tx() as tx:
        tx.many([("UPDATE packets SET audience = ?, published_at = COALESCE(published_at, ?), pdf_settings = ?, "
                  "first_published_at = COALESCE(first_published_at, ?), updated_at = ? WHERE id = ?", (audience, t, pdf, t, t, pid)),
                 ("DELETE FROM packet_audience WHERE packet_id = ?", (pid,))] +
                [("INSERT INTO packet_audience (packet_id, school_id, person_id, group_id) VALUES (?, ?, ?, ?)", (pid, sc, person, g))
                 for sc, person, g in viewers])
    if p.get("official") and p.get("official_date"):   # the open Discord reminder crosses this school off
        discordbot.refresh_soon(db, p["official_date"])
    changed = isinstance(data.get("pdf_settings"), dict) and pdf != p.get("pdf_settings")
    if data.get("wait") and (not p["published_at"] or changed):   # "Download?": the snapshot is made now, then downloaded
        precompile(pid, me.id if not me.admin else None)
    elif not p["published_at"] or changed:
        try:
            jobs["precompile"](pid, me.id if not me.admin else None)
        except Exception as e:
            print("precompile spawn failed", e)
    return {"ok": True}


@app.put("/api/packets/{pid}/official")
def set_official(pid: int, request: Request, data: dict = Body(default={})):
    """Make a packet official (or not), with its roundshare date and the name's detail: the name becomes
    "School (detail) MM/DD/YYYY".  A published one's snapshot is made again."""
    me = me_of(request)
    db = get_db()
    p = Perms(db, me).packet(pid, "manage")
    not_dump(p)
    if p.get("kind"):
        raise ApiError(409, "not_official")
    on = bool(data.get("official", True))
    if not on:
        if p["published_at"]:
            raise ApiError(409, "published")
        db.run("UPDATE packets SET official = 0, updated_at = ? WHERE id = ?", iso(), pid)
        return {"ok": True}
    d = str(data.get("date") or p.get("official_date") or official.next_date(db).isoformat())[:10]
    try:
        okd = official.valid(db, d)
    except ValueError:
        okd = False
    if not okd:
        raise ApiError(400, "bad_date")
    nm, detail = official.name(p["school_name"], data.get("detail", p.get("name_detail") or ""), d)
    nm = unique_name(db, p["school_id"], nm, pid)
    db.run("UPDATE packets SET official = 1, official_date = ?, name_detail = ?, name = ?, updated_at = ? WHERE id = ?",
           d, detail, nm, iso(), pid)
    if p["published_at"]:
        exporter.drop_cache(db, pid)
        try:
            jobs["precompile"](pid, me.id)
        except Exception as e:
            print("precompile spawn failed", e)
    # several official packets of the school for this date: each needs a detail to tell them apart
    same = db.all("SELECT id, name, name_detail FROM packets WHERE school_id = ? AND official = 1 AND official_date = ?", p["school_id"], d)
    unnamed = [r["name"] for r in same if not r["name_detail"]] if len(same) > 1 else []
    discordbot.refresh_soon(db, d)
    return {"ok": True, "name": nm, "date": d, "detail": detail, "number": official.number(db, d), "unnamed": unnamed}


@app.get("/api/packets/{pid}/official/problems")
def official_problems(pid: int, request: Request):
    """What keeps an official packet from being published (checked before the publish window opens)."""
    me = me_of(request)
    db = get_db()
    Perms(db, me).packet(pid, "manage")
    qs = [from_row(r) for r in db.all("SELECT * FROM questions WHERE packet_id = ? ORDER BY position", pid)]
    return {"problems": official.problems(qs)}


def release_marks(schools, p, rel):
    """[{name, released, partial}] for each other school, those that released the packet first."""
    whole = {r["by_school"] for r in rel if r["school_id"]}
    some = {r["by_school"] for r in rel} - whole
    out = [{"name": s["name"], "released": s["id"] in whole, "partial": s["id"] in some} for s in schools if s["id"] != p["school_id"]]
    return sorted(out, key=lambda s: (not s["released"], not s["partial"]))


@app.get("/api/official")
def official_list(request: Request):
    """The Official tab: every season (newest first), its dates (with the roundshare number) and every official packet
    published for each, whoever may open it; for a captain's school whether it is released to the whole school."""
    me = me_of(request)
    db = get_db()
    perms = Perms(db, me)
    # published once: unpublished ones stay listed (disabled), so nobody forgets who they were shared with
    pk = perms.annotate(perms._load("WHERE p.official = 1 AND p.first_published_at IS NOT NULL"))
    ids = [p["id"] for p in pk]
    counts = {r["packet_id"]: r["n"] for r in db.all(
        f"SELECT packet_id, COUNT(*) AS n FROM questions WHERE packet_id IN ({','.join('?' * len(ids)) or 'NULL'}) GROUP BY packet_id", *ids)} if ids else {}
    # your own packets: every other school, and whether it has released it to all of its people or some of them
    schools = db.all("SELECT id, name FROM schools WHERE active = 1 ORDER BY name") if any(p["school_id"] == me.school_id for p in pk) else []
    by_date = {}
    for p in pk:
        rel = [r for r in perms.rel.get(p["id"], []) if r["by_school"] == me.school_id]
        mine = me.school_id == p["school_id"]
        label = p["school_name"] + (f" ({p['name_detail']})" if p.get("name_detail") else "")
        by_date.setdefault(p["official_date"], []).append({
            "id": p["id"], "label": label, "school_id": p["school_id"], "count": counts.get(p["id"], 0), "mine": mine,
            "released": mine or any(r["school_id"] == me.school_id for r in rel), "partial": bool(rel) and not any(r["school_id"] for r in rel),
            "can_open": p["can_view"] and bool(p["published_at"]), "unpublished": not p["published_at"], "snapshot": bool(p.get("snapshot")),
            "releases": release_marks(schools, p, perms.rel.get(p["id"], [])) if mine else None})
    out = []
    for se in reversed(official.seasons(db)):
        ds = []
        for i, d in enumerate(se["dates"]):
            items = sorted(by_date.pop(d.isoformat(), []), key=lambda x: x["label"].lower())
            if items or d <= official.today_pt() + timedelta(days=14):
                ds.append({"date": d.isoformat(), "number": i + 1, "packets": items})
        out.append({"start": se["start"].isoformat(), "end": se["end"].isoformat(), "dates": list(reversed(ds))})
    return {"seasons": out, "next": official.next_date(db).isoformat(), "valid": [d for se in official.season_json(db) for d in se["dates"]]}


@app.post("/api/discord/interactions")
async def discord_interactions(request: Request):
    """Discord's slash commands, buttons and popups (signed by Discord; see discordbot.py)."""
    raw = await request.body()
    if not discordbot.enabled() or not discordbot.verify_signature(raw, request.headers.get("x-signature-ed25519", ""),
                                                                   request.headers.get("x-signature-timestamp", "")):
        return JSONResponse({"error": "bad_signature"}, status_code=401)
    import asyncio
    out = await asyncio.to_thread(discordbot.handle, get_db(), json.loads(raw), client_ip(request))
    return JSONResponse(out)


@app.post("/api/packets/{pid}/discuss")
def discuss_packet(pid: int, request: Request):
    """The packet's Discord channel (made the first time), with this person added: its address."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    perms = Perms(db, me)
    p = perms.packet(pid)
    return discordbot.discuss(db, p, me)


@app.get("/api/admin/discord")
def admin_discord(request: Request):
    require_admin(me_of(request))
    db = get_db()
    c = discordbot.cfg(db)
    try:
        chans = discordbot.guild_channels(db)
    except ApiError:
        chans = []
    caps = db.all("SELECT p.id, p.username, p.discord, p.discord_id, s.name AS school FROM people p LEFT JOIN schools s ON s.id = p.school_id "
                  "WHERE p.role = 'captain' AND p.deleted_at IS NULL ORDER BY s.name, p.username")
    return {"config": {k: c.get(k) for k in ("guild", "channels", "categories", "admin_person")}, "channels": chans,
            "captains": [dict(r, discord_id=bool(r["discord_id"])) for r in caps], "enabled": discordbot.enabled()}


@app.put("/api/admin/discord")
def put_admin_discord(request: Request, data: dict = Body(default={})):
    """Which channel or category each feature uses, and the admin (a captain: pinged about errors, named in messages)."""
    require_admin(me_of(request))
    db = get_db()
    c = discordbot.cfg(db)
    for k in ("channels", "categories"):
        if isinstance(data.get(k), dict):
            c[k] = {**(c.get(k) or {}), **{a: str(b) for a, b in data[k].items() if a in ("verify", "roundshare", "admin", "info", "captains", "scrims", "packets", "voice", "subjects", "schools") and b}}
    if "admin_person" in data:
        p = db.one("SELECT id, discord FROM people WHERE id = ? AND role = 'captain'", int(data["admin_person"] or 0))
        if not p:
            raise ApiError(400, "no_person")
        c["admin_person"] = p["id"]
        if p["discord"]:
            set_setting(db, "admin_discord", p["discord"])
        discordbot.save_cfg(db, c)
        threading.Thread(target=discordbot._quiet, args=(discordbot.set_admin, db, p["id"]), daemon=True).start()   # the "admin" role follows
    discordbot.save_cfg(db, c)
    return {"ok": True}


@app.get("/api/admin/official")
def admin_official(request: Request):
    require_admin(me_of(request))
    return {"seasons": official.season_json(get_db())}


@app.put("/api/admin/official")
def put_admin_official(request: Request, data: dict = Body(default={})):
    require_admin(me_of(request))
    db = get_db()
    official.set_season(db, data.get("start"), data.get("end"), data.get("next"))
    return {"seasons": official.season_json(db)}


def precompile(pid, person_id=None):
    """The PDF snapshot of a newly published packet, with the publisher's PDF settings: viewers download it
    at once instead of waiting for a compile (Discord names and the like are as they were at publishing)."""
    db = get_db()
    try:
        guards.require_compute(db)
        p = db.one("SELECT p.*, s.name AS school_name, s.slug AS school_slug FROM packets p JOIN schools s ON s.id = p.school_id "
                   "WHERE p.id = ?", pid)
        if not p or not p["published_at"]:
            return
        if p.get("pdf_settings"):   # chosen when publishing
            s = exporter.prefs_settings(p["pdf_settings"])
        else:
            prefs = db.one("SELECT prefs FROM people WHERE id = ?", person_id) if person_id else None
            s = exporter.prefs_settings(prefs["prefs"] if prefs else None)
        pk = exporter.load_packets(db, [dict(p)])
        data = exporter.compile_pdfs(db, pk, s)[pid]
        rel = f"pdf/{pid}/snapshot.pdf"
        storage.write(rel, data)
        db.run("UPDATE packets SET snapshot = ? WHERE id = ?", rel, pid)
    except Exception as e:
        print("precompile failed", pid, repr(e))


@app.post("/api/packets/{pid}/unpublish")
def unpublish(pid: int, request: Request):
    me = me_of(request)
    db = get_db()
    Perms(db, me).packet(pid, "manage")
    db.run("UPDATE packets SET published_at = NULL, snapshot = NULL, updated_at = ? WHERE id = ?", iso(), pid)
    exporter.drop_cache(db, pid)
    return {"ok": True}


@app.put("/api/packets/{pid}/tags")
def put_tags(pid: int, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    Perms(db, me).packet(pid, "manage")
    names = []
    for t in data.get("tags") or []:
        t = re.sub(r"\s+", " ", str(t)).strip().lstrip("#")[:40]
        if t and t.lower() not in [n.lower() for n in names]:
            names.append(t)
    with db.tx() as tx:
        stmts = [("DELETE FROM packet_tags WHERE packet_id = ?", (pid,))]
        for n in names:
            stmts += [("INSERT INTO tags (name, created_by, created_at) SELECT ?, ?, ? WHERE NOT EXISTS "
                       "(SELECT 1 FROM tags WHERE lower(name) = lower(?))", (n, me.id, iso(), n)),
                      ("INSERT OR IGNORE INTO packet_tags (packet_id, tag_id) SELECT ?, id FROM tags WHERE lower(name) = lower(?)",
                       (pid, n))]
        tx.many(stmts + [("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM packet_tags)", ())])
    return {"ok": True}


@app.post("/api/packets/bulk")
def bulk(request: Request, data: dict = Body(default={})):
    """One action on several packets the person manages: delete, publish (to everyone), unpublish, tag."""
    me = me_of(request)
    db = get_db()
    pkts = Perms(db, me).packets(data.get("ids") or [])
    if not pkts or any(not p["can_manage"] for p in pkts):
        raise ApiError(403, "no_access")
    action, t = data.get("action"), iso()
    ids = [p["id"] for p in pkts]
    if action in ("delete", "publish") and any(p.get("kind") == "dump" for p in pkts):
        raise ApiError(409, "dump")
    if action == "delete":
        if any(p["published_at"] for p in pkts):
            raise ApiError(409, "published")
        delete_packets(db, me, ids)
    elif action == "publish":
        fresh = [p["id"] for p in pkts if not p["published_at"]]
        db.many([("UPDATE packets SET audience = 'everyone', published_at = ?, first_published_at = COALESCE(first_published_at, ?), "
                  "updated_at = ? WHERE id = ?", (t, t, t, i)) for i in fresh])
        for i in fresh:
            try:
                jobs["precompile"](i, me.id)
            except Exception as e:
                print("precompile spawn failed", e)
    elif action == "unpublish":
        db.many([("UPDATE packets SET published_at = NULL, snapshot = NULL, updated_at = ? WHERE id = ?", (t, i)) for i in ids])
        for i in ids:
            exporter.drop_cache(db, i)
    elif action == "tag":
        name = re.sub(r"\s+", " ", str(data.get("tag") or "")).strip().lstrip("#")[:40]
        if not name:
            raise ApiError(400, "bad_name")
        db.many([("INSERT INTO tags (name, created_by, created_at) SELECT ?, ?, ? WHERE NOT EXISTS "
                  "(SELECT 1 FROM tags WHERE lower(name) = lower(?))", (name, me.id, t, name))] +
                [("INSERT OR IGNORE INTO packet_tags (packet_id, tag_id) SELECT ?, id FROM tags WHERE lower(name) = lower(?)",
                  (i, name)) for i in ids])
    elif action == "untag":   # take a tag off every chosen packet
        name = str(data.get("tag") or "").strip().lstrip("#")
        db.many([("DELETE FROM packet_tags WHERE packet_id = ? AND tag_id IN (SELECT id FROM tags WHERE lower(name) = lower(?))", (i, name))
                 for i in ids] + [("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM packet_tags)", ())])
    else:
        raise ApiError(400, "bad_action")
    return {"ok": True}


# ================================================================ saving questions
@app.post("/api/packets/{pid}/save")
def save(pid: int, request: Request, data: dict = Body(default={})):
    """Write changed questions.  Each carries the version it was loaded at; a question changed by
    someone else since is not written (conflict).  Three round trips whatever the size."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    perms = Perms(db, me)
    try:
        perms.packet(pid, "edit")
    except ApiError:
        raise ApiError(403, "no_access")
    guards.require_writes(db)
    force = set(data.get("force") or [])
    incoming = []
    removed = 0
    for raw in data.get("questions") or []:
        qid = str(raw.get("id") or "")
        if not re.fullmatch(r"[a-z0-9]{8}", qid):
            raise ApiError(400, "bad_id")
        q, rm = clean(raw)
        removed += rm
        incoming.append((qid, raw, q, float(raw.get("position") or 0)))
    ids = [x[0] for x in incoming] or ["-"]
    imgs = sorted({x[2]["image"] for x in incoming if x[2]["image"]}) or [-1]
    mk = lambda xs: ",".join("?" * len(xs))
    t = iso()
    from .questions import fts_enabled, search_body
    fts = fts_enabled(db)
    results = {}
    with db.tx() as tx:
        rows, tombs, images, order = tx.many([
            (f"SELECT q.*, u.username AS updated_name, k.kind AS packet_kind FROM questions q LEFT JOIN people u ON u.id = q.updated_by "
             f"LEFT JOIN packets k ON k.id = q.packet_id WHERE q.id IN ({mk(ids)})", ids),
            (f"SELECT d.id, p.username FROM deleted_questions d LEFT JOIN people p ON p.id = d.deleted_by WHERE d.id IN ({mk(ids)})", ids),
            (f"SELECT id FROM images WHERE id IN ({mk(imgs)})", imgs),
            ("SELECT id, position FROM questions WHERE packet_id = ?", (pid,)),
        ])
        rows = {r["id"]: r for r in rows}
        tombs = {r["id"]: r["username"] for r in tombs}
        images = {r["id"] for r in images}
        positions = {r["id"]: r["position"] for r in order}
        writes = []

        def index(qid, q):
            if fts:
                writes.append(("DELETE FROM question_fts WHERE id = ?", (qid,)))
                writes.append(("INSERT INTO question_fts (id, body) VALUES (?, ?)", (qid, search_body(q))))

        for qid, raw, q, pos in incoming:
            if q["image"] and q["image"] not in images:
                q["image"] = None
            row = rows.get(qid)
            restore = raw.get("restore")
            if row is not None and row.get("packet_kind") == "deleted" and pid != row["packet_id"]:
                if not restore:
                    results[qid] = {"status": "deleted", "by": tombs.get(qid)}
                    continue
                writes.append(("DELETE FROM questions WHERE id = ?", (qid,)))   # brought back: the saved copy replaces it
                row = None
            if row is None:
                if qid in tombs and not restore:
                    results[qid] = {"status": "deleted", "by": tombs[qid]}
                    continue
                if raw.get("version") and not restore and qid not in tombs:
                    results[qid] = {"status": "deleted", "by": None}
                    continue
                author = first = None
                if restore and restore.get("author_id"):
                    author, first = int(restore["author_id"]), restore.get("first_edited_at") or t
                elif has_content(q):
                    author, first = me.id, t
                cols = to_cols(q)
                writes.append(("INSERT INTO questions (id, packet_id, position, " + ", ".join(cols) + ", author_id, first_edited_at, "
                               "created_at, updated_at, updated_by, version) VALUES (?, ?, ?, " + ", ".join("?" * len(cols)) +
                               ", ?, ?, ?, ?, ?, 1)", (qid, pid, pos, *cols.values(), author, first, t, t, me.id)))
                if restore:
                    for c in restore.get("contributors") or []:
                        writes.append(("INSERT OR IGNORE INTO contributors (question_id, person_id, first_at) VALUES (?, ?, ?)",
                                       (qid, int(c), t)))
                    writes.append(("DELETE FROM deleted_questions WHERE id = ?", (qid,)))
                index(qid, q)
                positions[qid] = pos
                results[qid] = {"status": "ok", "version": 1, "author": author}
                continue
            if row["packet_id"] != pid:
                results[qid] = {"status": "moved", "by": row["updated_name"]}
                continue
            if raw.get("version") != row["version"] and qid not in force:
                results[qid] = {"status": "conflict", "by": row["updated_name"], "version": row["version"]}
                continue
            if content_key(from_row(row)) == content_key(q):
                if abs(row["position"] - pos) > 1e-12:
                    writes.append(("UPDATE questions SET position = ? WHERE id = ?", (pos, qid)))
                    positions[qid] = pos
                results[qid] = {"status": "noop", "version": row["version"]}
                continue
            cols = to_cols(q)
            extra, args = "", []
            if row["author_id"] is None and has_content(q):
                extra, args = ", author_id = ?, first_edited_at = ?", [me.id, t]
            elif row["author_id"] is not None and row["author_id"] != me.id:
                writes.append(("INSERT OR IGNORE INTO contributors (question_id, person_id, first_at) VALUES (?, ?, ?)", (qid, me.id, t)))
            writes.append(("UPDATE questions SET " + ", ".join(f"{k} = ?" for k in cols) + ", position = ?, updated_at = ?, "
                           "updated_by = ?, version = version + 1" + extra + " WHERE id = ?",
                           (*cols.values(), pos, t, me.id, *args, qid)))
            index(qid, q)
            positions[qid] = pos
            results[qid] = {"status": "ok", "version": row["version"] + 1, "author": me.id if args else row["author_id"]}
        # renumber the packet (1024, 2048, ...) if two positions came within 1e-6 of each other
        ordered = sorted(positions.items(), key=lambda kv: (kv[1], kv[0]))
        if any(b[1] - a[1] < 1e-6 for a, b in zip(ordered, ordered[1:])):
            positions = {}
            for i, (qid, _) in enumerate(ordered, 1):
                positions[qid] = i * 1024.0
                writes.append(("UPDATE questions SET position = ? WHERE id = ?", (i * 1024.0, qid)))
        writes.append(("UPDATE packets SET updated_at = ? WHERE id = ?", (t, pid)))
        tx.many(writes)
    # suggestions of the packet review that these edits have made by hand go away
    try:
        ai.prune_review(db, pid, {qid: q for qid, raw, q, pos in incoming if results.get(qid, {}).get("status") == "ok"})
    except Exception as e:   # noqa: BLE001  (never fails a save)
        print("prune_review:", repr(e))
    return {"results": results, "positions": positions, "removed": removed}


def question_rows(db, ids):
    if not ids:
        return []
    return db.all(f"SELECT id, packet_id, type, subject FROM questions WHERE id IN ({','.join('?' * len(ids))})", *ids)


def blank_row(r):
    """A question row with nothing written in it (no text, answer, choices, parts or picture)."""
    opts = jload(r["options"], []) if r["options"] else []
    return not (r["stem"] or "").strip() and not (r["answer"] or "").strip() and not any(str(o).strip() for o in opts) \
        and not jload(r["parts"], []) and not r["image_id"]


@app.post("/api/questions/move")
def move(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    perms = Perms(db, me)
    ids = [str(i) for i in data.get("ids") or []]
    rows = {r["id"]: r for r in question_rows(db, ids)}
    if len(rows) != len(set(ids)):
        raise ApiError(409, "gone")
    srcs = sorted({r["packet_id"] for r in rows.values()})
    target = int(data.get("packet_id") or 0)
    for p in perms.packets(srcs + [target]):
        if not p["can_edit"]:
            raise ApiError(403, "no_access")
    guards.require_writes(db)
    t = iso()
    with db.tx() as tx:
        top = tx.one("SELECT MAX(position) AS m FROM questions WHERE packet_id = ?", target)["m"] or 0
        slots = [top + i * 1024 for i in range(1, len(ids) + 1)]
        # "before"/"after" a question of the target packet (Move to): between it and its neighbor
        anchor = str(data.get("before") or data.get("after") or "")
        if anchor:
            order = [r for r in tx.all("SELECT id, position FROM questions WHERE packet_id = ? ORDER BY position", target)
                     if r["id"] not in rows]
            at = next((k for k, r in enumerate(order) if r["id"] == anchor), None)
            if at is not None:
                k = at if data.get("before") else at + 1
                lo = order[k - 1]["position"] if k > 0 else None
                hi = order[k]["position"] if k < len(order) else None
                n = len(ids)
                if lo is None and hi is None:
                    pass
                elif hi is None:
                    slots = [lo + i * 1024 for i in range(1, n + 1)]
                elif lo is None:
                    slots = [hi - (n + 1 - i) * 1024 for i in range(1, n + 1)]
                else:
                    slots = [lo + (hi - lo) * i / (n + 1) for i in range(1, n + 1)]
                if lo is not None and hi is not None and (hi - lo) / (n + 1) < 1e-6:   # crowded: renumber the packet
                    rest = [r["id"] for r in order]
                    final = rest[:k] + ids + rest[k:]
                    tx.many([("UPDATE questions SET position = ? WHERE id = ?", ((j + 1) * 1024, x))
                             for j, x in enumerate(final) if x not in rows])
                    slots = [(final.index(x) + 1) * 1024 for x in ids]
        # out of the Deleted packet: brought back (no longer deleted); into it: deleted now
        into_bin = db.one("SELECT 1 FROM packets WHERE id = ? AND kind = 'deleted'", target) is not None
        kind = (tx.one("SELECT kind FROM packets WHERE id = ?", target) or {}).get("kind")
        drop = []
        # the mover's setting (on by default): a moved question takes the place of a blank question of the same type and
        # subject in the target packet (deleted); "split" lets each go to its own blank, else they stay together at the first
        if not anchor and not kind and data.get("replace_blanks", True):
            blanks = [r for r in tx.all("SELECT id, position, type, subject, stem, answer, options, parts, image_id FROM questions "
                                        "WHERE packet_id = ? ORDER BY position", target) if r["id"] not in rows and blank_row(r)]
            if data.get("split", True):
                for i, qid in enumerate(ids):
                    b = next((x for x in blanks if x["type"] == rows[qid]["type"] and x["subject"] == rows[qid]["subject"]), None)
                    if b:
                        slots[i] = b["position"]
                        blanks.remove(b)
                        drop.append(b["id"])
            else:
                first = rows[ids[0]]
                b = next((x for x in blanks if x["type"] == first["type"] and x["subject"] == first["subject"]), None)
                if b:
                    k = blanks.index(b)
                    run = [x for x in blanks[k:k + len(ids)]]
                    matched = [x for x, qid in zip(run, ids) if x["type"] == rows[qid]["type"] and x["subject"] == rows[qid]["subject"]]
                    nxt = tx.one("SELECT MIN(position) AS m FROM questions WHERE packet_id = ? AND position > ?", target, b["position"])["m"]
                    hi = nxt if nxt is not None else b["position"] + 1024 * (len(ids) + 1)
                    slots = [b["position"] + (hi - b["position"]) * i / (len(ids) + 1) for i in range(len(ids))]
                    drop = [x["id"] for x in matched]
        if drop:
            tx.many([(f"DELETE FROM questions WHERE id IN ({','.join('?' * len(drop))})", tuple(drop))])
        tx.many([("UPDATE questions SET packet_id = ?, position = ?, version = version + 1, updated_at = ?, updated_by = ?, "
                  "deleted_at = ? WHERE id = ?", (target, slots[i - 1], t, me.id, t if into_bin else None, qid)) for i, qid in enumerate(ids, 1)] +
                ([] if into_bin else [(f"DELETE FROM deleted_questions WHERE id IN ({','.join('?' * len(ids))})", tuple(ids))]) +
                [("UPDATE packets SET updated_at = ? WHERE id = ?", (t, sp)) for sp in set(srcs) | {target}])
    return {"ok": True}


@app.post("/api/questions/dump")
def to_dump(request: Request, data: dict = Body(default={})):
    """Move questions into their school's Dump packet (out of the packet, without deleting them)."""
    me = me_of(request)
    db = get_db()
    perms = Perms(db, me)
    ids = [str(i) for i in data.get("ids") or []]
    rows = {r["id"]: r for r in question_rows(db, ids)}
    if len(rows) != len(set(ids)):
        raise ApiError(409, "gone")
    pkts = {p["id"]: p for p in perms.packets(sorted({r["packet_id"] for r in rows.values()}))}
    if any(not p["can_edit"] for p in pkts.values()):
        raise ApiError(403, "no_access")
    guards.require_writes(db)
    t = iso()
    dumps = {}
    for p in pkts.values():
        if p["community"]:
            raise ApiError(409, "community")
        dumps[p["id"]] = ensure_dump(db, p["school_id"])
    tops = {r["packet_id"]: r["m"] or 0 for r in db.all(
        f"SELECT packet_id, MAX(position) AS m FROM questions WHERE packet_id IN ({','.join('?' * len(set(dumps.values())))}) "
        "GROUP BY packet_id", *set(dumps.values()))}
    stmts = []
    for n, qid in enumerate(ids, 1):
        target = dumps[rows[qid]["packet_id"]]
        stmts.append(("UPDATE questions SET packet_id = ?, position = ?, version = version + 1, updated_at = ?, updated_by = ?, "
                      "deleted_at = NULL WHERE id = ?", (target, tops.get(target, 0) + n * 1024, t, me.id, qid)))
    stmts.append((f"DELETE FROM deleted_questions WHERE id IN ({','.join('?' * len(ids))})", tuple(ids)))
    stmts += [("UPDATE packets SET updated_at = ? WHERE id = ?", (t, x)) for x in set(pkts) | set(dumps.values())]
    with db.tx() as tx:
        tx.many(stmts)
    return {"ok": True, "dump": sorted(set(dumps.values()))}


@app.post("/api/questions/{qid}/override")
def override_check(qid: str, request: Request, data: dict = Body(default={})):
    """Mark the current AI check as overridden: the question counts as fine (green, no check mark); {"undo": true}
    takes the override back."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    row = db.one("SELECT * FROM questions WHERE id = ?", qid)
    if not row:
        raise ApiError(404, "gone")
    Perms(db, me).packet(row["packet_id"], "edit")
    if data.get("undo"):
        db.run("UPDATE questions SET check_override = NULL WHERE id = ?", qid)
        return {"ok": True}
    if not row["checked_at"]:
        raise ApiError(409, "nothing")
    h = check_hash(from_row(row))
    if row["check_hash"] != h:
        raise ApiError(409, "stale")
    db.run("UPDATE questions SET check_override = ? WHERE id = ?", h, qid)
    return {"ok": True}


@app.get("/api/questions/{qid}/prompt")
def check_prompt(qid: str, request: Request):
    """The exact prompt of the question's last AI check."""
    me = me_of(request)
    db = get_db()
    row = db.one("SELECT packet_id, check_prompt FROM questions WHERE id = ?", qid)
    if not row:
        raise ApiError(404, "gone")
    Perms(db, me).packet(row["packet_id"])
    text = ai.prompt_text(db, row["check_prompt"])
    if text is None:
        raise ApiError(404, "nothing")
    return {"text": text}


@app.post("/api/questions/delete")
def delete_questions(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    perms = Perms(db, me)
    rows = question_rows(db, [str(i) for i in data.get("ids") or []])
    for p in perms.packets(sorted({r["packet_id"] for r in rows})):
        if not p["can_edit"]:
            raise ApiError(403, "no_access")
    from .questions import fts_enabled
    fts = fts_enabled(db)
    t = iso()
    kinds = {p["id"]: p for p in perms.packets(sorted({r["packet_id"] for r in rows}))}
    # only questions with something in them are kept in the Deleted packet; blank ones go for good
    ids_ = [r["id"] for r in rows] or ["-"]
    filled = {x["id"] for x in db.all(f"SELECT id FROM questions WHERE id IN ({','.join('?' * len(ids_))}) AND (trim(stem) != '' OR "
                                       "trim(answer) != '' OR image_id IS NOT NULL OR options GLOB '*[A-Za-z0-9$]*' OR parts GLOB '*\"stem\":\"[^\"]*')", *ids_)}
    bins = {}
    stmts = []
    for r in rows:
        p = kinds[r["packet_id"]]
        stmts.append(("INSERT OR REPLACE INTO deleted_questions (id, packet_id, deleted_by, deleted_at) VALUES (?, ?, ?, ?)",
                      (r["id"], r["packet_id"], me.id, t)))
        if p.get("kind") != "deleted" and p["school_id"] not in bins:
            bins[p["school_id"]] = ensure_deleted(db, p["school_id"])
        to = bins.get(p["school_id"]) if p.get("kind") != "deleted" and r["id"] in filled else None
        if to:   # kept, unnumbered, in the school's Deleted packet (captains can bring it back or delete it for good)
            stmts.append(("UPDATE questions SET packet_id = ?, deleted_at = ?, position = ?, updated_at = ?, updated_by = ? WHERE id = ?",
                          (to, t, 0.0, t, me.id, r["id"])))
        else:
            stmts += [("DELETE FROM contributors WHERE question_id = ?", (r["id"],)),
                      ("DELETE FROM questions WHERE id = ?", (r["id"],))]
            if fts:
                stmts.append(("DELETE FROM question_fts WHERE id = ?", (r["id"],)))
    with db.tx() as tx:
        tx.many(stmts)
    return {"ok": True, "deleted": [r["id"] for r in rows]}


@app.put("/api/questions/{qid}/author")
def set_author(qid: str, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    require_captain(me)
    db = get_db()
    row = db.one("SELECT packet_id, author_id FROM questions WHERE id = ?", qid)
    if not row:
        raise ApiError(404, "gone")
    perms = Perms(db, me)
    p = perms.packet(row["packet_id"])
    if not (p["can_manage"] or (p["is_editor"] and not p["published_at"])):
        raise ApiError(403, "no_access")
    t = iso()
    if data.get("remove_contributor"):   # a captain takes someone off the contributors
        db.run("DELETE FROM contributors WHERE question_id = ? AND person_id = ?", qid, int(data["remove_contributor"]))
    else:
        pid = int(data.get("person_id") or 0)
        if pid not in [c["id"] for c in author_candidates(db, p, perms.lists(p["id"]))]:
            raise ApiError(400, "bad_author")
        # the new author stops being a contributor; the old author becomes one
        stmts = [("UPDATE questions SET author_id = ?, first_edited_at = COALESCE(first_edited_at, ?) WHERE id = ?", (pid, t, qid)),
                 ("DELETE FROM contributors WHERE question_id = ? AND person_id = ?", (qid, pid))]
        if row["author_id"] and row["author_id"] != pid:
            stmts.append(("INSERT OR IGNORE INTO contributors (question_id, person_id, first_at) VALUES (?, ?, ?)", (qid, row["author_id"], t)))
        db.many(stmts)
    crow = db.all("SELECT c.person_id AS id, a.username AS name FROM contributors c JOIN people a ON a.id = c.person_id "
                  "WHERE c.question_id = ? ORDER BY c.first_at", qid)
    return {"ok": True, "contributors": [dict(r) for r in crow]}


@app.post("/api/prompt")
def ai_prompt(request: Request, data: dict = Body(default={})):
    """The site's own prompt with the question(s) filled in, for pasting into any AI chat:
    kind "check" with a question (from the editor, saved or not) or packet_ids; kind "parse"."""
    me = me_of(request)
    if not me.admin:   # the admin may read every prompt too (it costs nothing)
        require_person(me)
    P = prompts.get()
    if data.get("kind") == "parse":   # with the import window's AI Options, if any
        st = prompts.clean_review_settings(data.get("settings")) if data.get("settings") else None
        text = prompts.parse_prompt(st, P.subcategories) if st else P.parse
        counts = ({m: sum(1 for k in prompts.CAP_KEYS if k in prompts.FIELD_CAPS and st["caps"][k] == m) for m in prompts.MODES}
                  if st else None)
        return {"text": text + "\n\n=== RAW TEXT ===\n(paste the questions here)\n", "counts": counts}
    if data.get("kind") == "review":
        db = get_db()
        pkt = export_packets(db, me, [int(data.get("packet_id") or 0)])[0]
        user, _, _ = ai.review_payload(db, pkt)
        return {"text": P.review(data.get("settings") or {}) + "\n\n=== USER MESSAGE ===\n" + user + "\n"}
    level = data.get("level") if data.get("level") in ("HS", "MS") else "HS"
    if data.get("question"):
        q, _ = clean(data["question"])
        return {"text": P.check + "\n\n=== QUESTION ===\n" + ai.check_payload(q, level) + "\n"}
    items = []
    if isinstance(data.get("questions"), list):   # several questions from the editor (saved or not)
        items = [ai.check_payload(clean(x)[0], level) for x in data["questions"][:200] if isinstance(x, dict)]
    else:
        db = get_db()
        for p in export_packets(db, me, [int(x) for x in data.get("packet_ids") or []]):
            items += [ai.check_payload(q, p["level"]) for q in p["questions"] if has_content(q)]
    head = ("\n\n=== QUESTIONS ===\nCheck each of the following questions separately, as above, and output a JSON array "
            "with one object per question, in order.\n")
    return {"text": P.check + head + "\n".join(items) + "\n"}


@app.post("/api/questions/similar")
def questions_similar(request: Request, data: dict = Body(default={})):
    """Plagiarism check: the outside bank's and visible packets' questions most like this one (unsaved text is fine)."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    guards.require_reads(db)
    q = data.get("question") if isinstance(data.get("question"), dict) else {}
    from . import similar
    pkts = [p["id"] for p in Perms(db, me).visible_packets()]
    try:
        bank = similar.bank_matches(q)
    except Exception as e:   # noqa: BLE001  (the bank unreachable: packets only)
        print(f"similar: bank failed {e!r}")
        bank = []
    return {"matches": sorted(similar.packet_matches(db, q, pkts) + bank, key=lambda x: -x["score"])[:12]}


@app.post("/api/questions/snippet")
def snippet(request: Request, data: dict = Body(default={})):
    me_of(request)
    if isinstance(data.get("questions"), list):   # several: {question, num} each, joined in order
        out = {"tex": [], "csv": [], "plain": []}
        for x in data["questions"][:200]:
            q, _ = clean((x or {}).get("question") or {})
            num = str(int((x or {}).get("num") or 1))
            tex, row = exporter.question_snippets(q, num=num)
            out["tex"].append(tex); out["csv"].append(row); out["plain"].append(exporter.plain_tex(q, num))
        return {"tex": "\n\n".join(out["tex"]), "csv": "\n".join(out["csv"]), "plain": "\n\n".join(out["plain"])}
    q, _ = clean(data.get("question") or {})
    num = str(int(data.get("num") or 1))
    tex, row = exporter.question_snippets(q, num=num)
    return {"tex": tex, "csv": row, "plain": exporter.plain_tex(q, num)}


# ================================================================ AI check
def check_stream(qid, first=None):
    key = ai.check_state_key(qid)

    def gen():
        last, t0 = None, time.time()
        if first:
            yield "data: " + json.dumps(first) + "\n\n"
        while time.time() - t0 < 600:
            st = shared.get(key)
            if st is None:
                yield "data: " + json.dumps({"done": True, "error": "gone"}) + "\n\n"
                return
            s = json.dumps(st, ensure_ascii=False)
            if s != last:
                last = s
                yield "data: " + s + "\n\n"
            if st.get("done"):
                return
            time.sleep(0.3)
            yield ": keepalive\n\n" if int(time.time() - t0) % 15 == 0 else ""
    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/questions/{qid}/check")
def start_check(qid: str, request: Request):
    me = me_of(request)
    require_person(me)
    db = get_db()
    row = db.one("SELECT * FROM questions WHERE id = ?", qid)
    if not row:
        raise ApiError(404, "gone")
    Perms(db, me).packet(row["packet_id"], "edit")
    st = shared.get(ai.check_state_key(qid))
    if st and not st.get("done"):
        return check_stream(qid)
    if unfinished(from_row(row)):   # the AI never writes content: every choice, item and answer first
        raise ApiError(400, "unfinished")
    b = ai.budget_state(db, me.id)
    # out of budget: the check may still try Gemma on Google (separate free limits), with no promise it answers
    gemma = b["reason"] == "budget" and b.get("gemma")
    if b["reason"] and not gemma:
        raise ApiError(429, b["reason"], b)
    if row["kind"] == "VISUAL" and not b["visual"]:
        raise ApiError(429, "visual")
    if not row["stem"].strip() and not has_content(from_row(row)):
        raise ApiError(400, "empty")
    ai.mark_check_started(db, me.id)
    db.run("UPDATE questions SET check_started_at = ? WHERE id = ?", iso(), qid)
    job = secrets.token_hex(6)
    shared.put(ai.check_state_key(qid), {"job": job, "text": "", "done": False}, 900)
    jobs["check"](qid, me.id, job, bool(gemma))
    return check_stream(qid)


@app.get("/api/questions/{qid}/check")
def watch_check(qid: str, request: Request):
    me = me_of(request)
    db = get_db()
    row = db.one("SELECT * FROM questions WHERE id = ?", qid)
    if not row:
        raise ApiError(404, "gone")
    Perms(db, me).packet(row["packet_id"])
    st = shared.get(ai.check_state_key(qid))
    if st and not st.get("done"):
        return check_stream(qid)
    return JSONResponse({"check": check_info(row), "done": True})


@app.post("/api/packets/{pid}/negbait")
def rate_negbait(pid: int, request: Request):
    """Rate every toss-up of a packet for neg-bait at once (Decisions API, one call per toss-up, a few at a time)."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    pkt = Perms(db, me).packet(pid, "edit")
    rows = db.all("SELECT * FROM questions WHERE packet_id = ? AND type = 'TOSS-UP' ORDER BY position", pid)
    todo = [r for r in rows if has_content(from_row(r))]
    from concurrent.futures import ThreadPoolExecutor

    def one(r):
        q = from_row(r)
        got = ai.classify(db, q, ai.check_payload(q, pkt["level"]), only={"neg_bait"}) or {}
        return r["id"], got.get("neg_bait")
    with ThreadPoolExecutor(4) as ex:
        found = [x for x in ex.map(one, todo) if x[1] is not None]
    if found:
        db.many([("UPDATE questions SET check_neg_bait = ? WHERE id = ?", (v, i)) for i, v in found])
    return {"rated": dict(found), "missed": len(todo) - len(found)}


@app.post("/api/questions/{qid}/clear-ai")
def clear_ai(qid: str, request: Request):
    """Close a question's AI check for everyone: everything it said goes (verdict, model, neg-bait, round, feedback);
    anyone can check it again."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    row = db.one("SELECT packet_id FROM questions WHERE id = ?", qid)
    if not row:
        raise ApiError(404, "gone")
    Perms(db, me).packet(row["packet_id"], "edit")
    # what it said is kept for half an hour, so Ctrl+Z on the page can bring it back (/restore-ai)
    old = db.one("SELECT " + ", ".join(CHECK_COLS) + " FROM questions WHERE id = ?", qid)
    shared.put(f"clr:{qid}", dict(old), 1800)
    if old and old["check_verdict"] == "Verified":   # Verified stays (nobody wants to lose it); only its suggestions go
        db.run("UPDATE questions SET check_feedback = '', check_also_accept = '[]', check_answer = NULL, check_dispute = NULL, "
               "check_type = NULL, check_subject = NULL, check_subcategory = NULL WHERE id = ?", qid)
        return {"check": check_info(db.one("SELECT * FROM questions WHERE id = ?", qid))}
    db.run("UPDATE questions SET check_hash = NULL, check_verdict = NULL, check_feedback = NULL, check_type = NULL, "
           "check_subject = NULL, check_subcategory = NULL, check_also_accept = NULL, check_neg_bait = NULL, "
           "check_difficulty = NULL, checked_at = NULL, checked_by = NULL, check_model = NULL, check_thoughts = NULL, "
           "check_answer = NULL, check_override = NULL, check_prompt = NULL, check_dispute = NULL WHERE id = ?", qid)
    return {"check": check_info(db.one("SELECT * FROM questions WHERE id = ?", qid))}


CHECK_COLS = ("check_hash", "check_verdict", "check_feedback", "check_type", "check_subject", "check_subcategory",
              "check_also_accept", "check_neg_bait", "check_difficulty", "checked_at", "checked_by", "check_model",
              "check_thoughts", "check_answer", "check_override", "check_prompt", "check_dispute")


@app.post("/api/questions/{qid}/restore-ai")
def restore_ai(qid: str, request: Request):
    """Ctrl+Z after closing a question's AI check: what it said comes back, exactly as the server kept it."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    row = db.one("SELECT packet_id FROM questions WHERE id = ?", qid)
    if not row:
        raise ApiError(404, "gone")
    Perms(db, me).packet(row["packet_id"], "edit")
    old = shared.get(f"clr:{qid}")
    if not old:
        raise ApiError(409, "gone")
    db.run("UPDATE questions SET " + ", ".join(f"{k} = ?" for k in CHECK_COLS) + " WHERE id = ?", *[old.get(k) for k in CHECK_COLS], qid)
    shared.delete(f"clr:{qid}")
    return {"check": check_info(db.one("SELECT * FROM questions WHERE id = ?", qid))}


@app.post("/api/packets/{pid}/transfer")
def transfer_packet(pid: int, request: Request, data: dict = Body(default={})):
    """Give a packet to another school on its edit list.  The new school's captains manage it; the old school stays
    on the edit list as an editor."""
    me = me_of(request)
    db = get_db()
    guards.require_writes(db)
    pkt = Perms(db, me).packet(pid, "manage")
    if pkt.get("kind") == "dump" or pkt.get("published_at") or not pkt.get("school_id"):
        raise ApiError(409, "no_transfer")
    to = int(data.get("school_id") or 0)
    on_list = db.one("SELECT 1 FROM packet_editors e LEFT JOIN people p ON p.id = e.person_id WHERE e.packet_id = ? AND "
                     "(e.school_id = ? OR p.school_id = ?)", pid, to, to)
    sch = db.one("SELECT id, level FROM schools WHERE id = ? AND active = 1", to)
    if not on_list or not sch or to == pkt["school_id"]:
        raise ApiError(409, "not_shared")
    name = pkt["name"]
    if db.one("SELECT 1 FROM packets WHERE school_id = ? AND name = ?", to, name):
        name = unique_free(db, to, name)
    old = pkt["school_id"]
    stmts = [("UPDATE packets SET school_id = ?, name = ?, level = ?, updated_at = ? WHERE id = ?", (to, name, sch["level"] or "HS", iso(), pid)),
             # all the new school's captains manage it: a school entry, and no entries for its single people
             ("DELETE FROM packet_editors WHERE packet_id = ? AND person_id IN (SELECT id FROM people WHERE school_id = ?)", (pid, to))]
    if not db.one("SELECT 1 FROM packet_editors WHERE packet_id = ? AND school_id = ?", pid, to):
        stmts.append(("INSERT INTO packet_editors (packet_id, school_id) VALUES (?, ?)", (pid, to)))
    if not db.one("SELECT 1 FROM packet_editors WHERE packet_id = ? AND school_id = ?", pid, old):
        stmts.append(("INSERT INTO packet_editors (packet_id, school_id) VALUES (?, ?)", (pid, old)))
    db.many(stmts)
    return {"ok": True, "name": name}


@app.put("/api/packets/{pid}/ignored")
def set_ignored(pid: int, request: Request, data: dict = Body(default={})):
    """Packet-order warnings someone chose to ignore: kinds for the whole packet ("subject") or single ones
    ("subject:<toss-up id>")."""
    me = me_of(request)
    db = get_db()
    Perms(db, me).packet(pid, "edit")
    keys = sorted({str(k)[:60] for k in data.get("ignored") or []})[:500]
    db.run("UPDATE packets SET ignored = ? WHERE id = ?", jdump(keys), pid)
    return {"ignored": keys}


@app.get("/api/budget")
def budget(request: Request):
    me = me_of(request)
    require_person(me)
    db = get_db()
    return ai.status(db, me.id, me.captain)


@app.post("/api/packets/{pid}/review")
def start_review(pid: int, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    require_captain(me)
    db = get_db()
    perms = Perms(db, me)
    p = perms.packet(pid)
    if not (p["can_manage"] or p["is_editor"]):
        raise ApiError(403, "no_access")
    if p["published_at"]:
        raise ApiError(409, "published")
    state = ai.review_state(db, me.id)
    if state:
        raise ApiError(429, "review_" + state, {"daily": all_settings(db)["review_daily_person"]})
    if db.one("SELECT 1 FROM packet_reviews WHERE packet_id = ? AND status = 'running'", pid):
        raise ApiError(409, "running")
    settings = prompts.clean_review_settings(data.get("settings"))
    pk = exporter.load_packets(db, [dict(p)])[0]
    rid = db.run("INSERT INTO packet_reviews (packet_id, requested_by, day, status, content_hash, created_at, settings) "
                 "VALUES (?, ?, ?, 'running', ?, ?, ?)", pid, me.id, pt_day(), exporter.packet_content_hash(pk), iso(),
                 jdump(settings)).rowid
    jobs["review"](rid, pid, settings)
    return {"ok": True}


@app.post("/api/packets/{pid}/review/import")
def import_review(pid: int, request: Request, data: dict = Body(default={})):
    """A packet review made by an AI chat elsewhere (the review dialog's copied prompt), pasted back: it shows like any
    review, everything as a suggestion (nothing is changed until someone accepts), and isn't one of the daily reviews."""
    me = me_of(request)
    require_captain(me)
    db = get_db()
    p = Perms(db, me).packet(pid)
    if not (p["can_manage"] or p["is_editor"]):
        raise ApiError(403, "no_access")
    if p["published_at"]:
        raise ApiError(409, "published")
    text = str(data.get("text") or "")
    try:
        raw = ai.extract_json(text)
    except ValueError:
        raw = None
    if not isinstance(raw, dict):
        raise ApiError(400, "bad_reply", {"json_error": lenient.explain(text)})
    settings = prompts.clean_review_settings(data.get("settings"))
    settings["caps"] = {k: ("off" if v == "off" else "suggest") for k, v in settings["caps"].items()}
    pk = exporter.load_packets(db, [dict(p)])[0]
    _, _, byref = ai.review_payload(db, p)
    result = ai.process_review(db, p, byref, raw, settings, me.id, "external", None, verify=False)
    result["model"] = "external"
    db.run("INSERT INTO packet_reviews (packet_id, requested_by, day, status, content_hash, created_at, settings, result, finished_at) "
           "VALUES (?, ?, 'external', 'done', ?, ?, ?, ?, ?)", pid, me.id, exporter.packet_content_hash(pk), iso(), jdump(settings),
           jdump(result), iso())
    return {"ok": True, "suggestions": len(result["suggestions"])}


def review_row(db, me, rid, need="edit"):
    rv = db.one("SELECT * FROM packet_reviews WHERE id = ?", rid)
    if not rv:
        raise ApiError(404, "gone")
    Perms(db, me).packet(rv["packet_id"], need)
    return rv


@app.post("/api/reviews/{rid}/suggestions/{sid}")
def decide(rid: int, sid: int, request: Request, data: dict = Body(default={})):
    """Accept or reject one suggestion of a packet review (anyone who can edit the packet)."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    rv = review_row(db, me, rid)
    guards.require_writes(db)
    fields = data.get("fields") if isinstance(data.get("fields"), list) else None
    res, out = ai.decide_suggestion(db, rv, sid, bool(data.get("accept")), me.id, fields, data.get("seen"), bool(data.get("keep_rest")))
    return {"result": res, **out}


@app.delete("/api/reviews/{rid}")
def close_review(rid: int, request: Request):
    """Close a packet review for everyone (it can always be run again)."""
    me = me_of(request)
    db = get_db()
    rv = review_row(db, me, rid)   # edit access
    if rv["status"] == "failed":   # every failed attempt in a row goes, so the last good review shows again
        db.run("DELETE FROM packet_reviews WHERE packet_id = ? AND status = 'failed'", rv["packet_id"])
    else:
        # closed is closed: an earlier review or failed attempt must not show up in its place
        db.run("DELETE FROM packet_reviews WHERE packet_id = ? AND id <= ?", rv["packet_id"], rid)
    return {"ok": True}


@app.post("/api/reviews/{rid}/suggestions/{sid}/undo")
def undo_decision(rid: int, sid: int, request: Request):
    """Ctrl+Z after accepting or rejecting a suggestion: the question and the suggestion as they were."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    rv = review_row(db, me, rid)
    guards.require_writes(db)
    return {"result": ai.undo_suggestion(db, rv, sid, me.id)}


@app.post("/api/reviews/{rid}/flags/{qid}")
def ignore_flag(rid: int, qid: str, request: Request, data: dict = Body(default={})):
    """Ignore (or bring back) what a review said about a question it couldn't fix."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    rv = review_row(db, me, rid)
    guards.require_writes(db)
    return {"result": ai.ignore_flag(db, rv, qid, bool(data.get("ignore", True)), me.id)}


@app.get("/api/reviews/{rid}/prompt")
def review_prompt(rid: int, request: Request):
    me = me_of(request)
    db = get_db()
    rv = review_row(db, me, rid, "view")
    text = ai.prompt_text(db, rv["prompt"])
    if text is None:
        raise ApiError(404, "nothing")
    return {"text": text}


@app.get("/api/reviews/{rid}/originals")
def review_originals(rid: int, request: Request):
    """The questions as they were before the review changed them, as CSV."""
    me = me_of(request)
    db = get_db()
    rv = review_row(db, me, rid, "view")
    res = jload(rv["result"], {})
    origs = res.get("originals") or {}
    pk = export_packets(db, me, [rv["packet_id"]])[0]
    qs = []
    for q in pk["questions"]:
        if q["id"] in origs:
            o = origs[q["id"]]
            qs.append({**q, **{k: o.get(k, q.get(k)) for k in o}, "check": None})
    rows, _, _ = exporter.build_rows([{**pk, "questions": qs}])
    return download(exporter.csv_bytes(rows), f"{exporter.file_names([pk])[pk['id']]}-original.csv", "text/csv; charset=utf-8")


# ================================================================ images
@app.post("/api/images")
def upload_image(request: Request, file: UploadFile = File(...)):
    me = me_of(request)
    db = get_db()
    guards.require_upload(db)
    data = file.file.read()
    row = storage.save_image(db, data, me.id)
    return {"id": row["id"], "width": row["width"], "height": row["height"], "mime": row["mime"]}


@app.get("/api/images/{iid}")
def get_image(iid: int, request: Request):
    me_of(request)
    data, mime = storage.image_bytes(get_db(), iid)
    if data is None:
        raise ApiError(404, "no_image")
    return Response(data, media_type=mime, headers={"Cache-Control": "private, max-age=31536000, immutable"})


# ================================================================ import
@app.post("/api/import/parse")
def import_parse(request: Request, kind: str = Form("text"), text: str = Form(""),
                       file: UploadFile | None = File(None)):
    me = me_of(request)
    require_person(me)
    db = get_db()
    data = file.file.read() if file else None
    name = (file.filename or "").lower() if file else ""
    images = {}
    if data and (name.endswith(".zip") or kind == "zip"):
        rows, files = importer.read_zip(data)
        staged = importer.rows_to_staged(rows)
        guards.require_upload(db)
        for s in staged:
            img = importer.match_image(s["image_path"], files)
            if img and s["q"]["kind"] == "VISUAL":
                if s["image_path"] not in images:
                    images[s["image_path"]] = storage.save_image(db, scale_image(img), me.id)["id"]
                s["q"]["image"] = images[s["image_path"]]
        return {"rows": staged, "source": "zip"}
    content = data.decode("utf-8", "replace") if data else text
    # the paste-parsing prompt's output, made by any AI chat (see /api/prompt)
    # the paste-parsing prompt's output, made by any AI chat: an array, objects one per line, or (with AI Options) an
    # object with "questions" plus "changes" (suggestions), "applied" (made, with old values) and "cannot"
    head = content.strip()[:300]
    keys = len(re.findall(r'"stem"\s*:', content))
    if head[:1] in "[{" or "```" in head or keys:
        try:
            got = lenient.loads(content)
        except ValueError:
            got = None
        if isinstance(got, dict) and isinstance(got.get("questions"), list):
            return {"source": "json", **importer.ai_result(got)}
        if isinstance(got, dict) and "stem" in got:
            got = [got]
        if isinstance(got, list) and got and all(isinstance(x, dict) and ("stem" in x or "question" in x) for x in got):
            return {"rows": importer.ai_rows(got), "source": "json"}
        # part of a reply (its start or end cut off): the complete questions in it, and where it breaks
        whole = lenient.salvage(content) if keys else []
        if whole:
            return {"rows": importer.ai_rows(whole), "source": "json", "json_error": lenient.explain(content) if len(whole) < keys else None}
        if (got is None and head[:1] in "[{") or keys:   # meant as JSON but unreadable: say where, instead of guessing at it as text
            return {"rows": [importer.raw_row(content)], "source": "json", "json_error": lenient.explain(content)}
    if name.endswith(".csv") or kind == "csv":
        return {"rows": importer.rows_to_staged(importer.read_csv_text(content)), "source": "csv"}
    if name.endswith(".tex") or kind == "tex" or re.search(r"\\(TossUp|Bonus)(MC|Visual)?\s*[\[{]", content):
        rows = importer.read_tex_text(content)
        if rows:
            return {"rows": importer.rows_to_staged(rows), "source": "tex"}
    return {"rows": importer.parse_paste(content), "source": "text"}


def scale_image(data, long_side=1920):
    """ZIP images skip the browser, so scale them here the same way (§11)."""
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    if max(im.size) > long_side:
        im.thumbnail((long_side, long_side))
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    if buf.tell() > 400 * 1024:
        buf = io.BytesIO()
        im.convert("RGB").save(buf, "JPEG", quality=85)
    return buf.getvalue()


IMPORT_WAIT = 0   # the import answers with a token at once; the page polls it for the steps and the result


def run_import(token, person_id, text, heavy):
    """AI import as a job (it can outlast a request): its steps and then its result go to the shared store under
    `imp:<token>`; `imp:<token>:cancel` stops it at the next step."""
    db = get_db()
    prog = {"step": "finding", "tried": [], "retries_left": None, "model": None}

    def on_event(ev):
        if shared.get("imp:" + token + ":cancel"):
            raise ai.Cancelled()
        if ev.get("failed"):
            prog["tried"].append({"model": ev["failed"], "key": ev.get("key"), "why": ev.get("why")})
        for k in ("step", "model", "retries_left", "done"):
            if k in ev:
                prog[k] = ev[k]
        shared.put("imp:" + token, {"person": person_id, "done": False, "progress": prog}, 3600)

    ai._PROGRESS.fn = on_event
    try:
        try:
            items = ai.import_text(db, person_id, text) if heavy else ai.parse_text(db, person_id, text)
        except ApiError as e:
            if not (heavy and e.code == "exhausted"):
                raise
            on_event({"step": "finding", "retries_left": None, "fallback": True})   # Hydrogen busy: the fast models instead
            items = ai.parse_text(db, person_id, text)
        out = {"rows": importer.ai_rows(items)}
    except ai.Cancelled:
        out = {"error": "cancelled", "status": 409}
    except ApiError as e:
        out = {"error": e.code, "status": e.status}
    except Exception as e:   # noqa: BLE001
        ref = secrets.token_hex(3)
        print(f"ERR {ref} import job failed: {e!r}")
        out = {"error": "ai_failed", "status": 502, "ref": ref}
    finally:
        ai._PROGRESS.fn = None
    shared.put("imp:" + token, {"person": person_id, "done": True, "progress": prog, **out}, 3600)


def import_result(db, me, token):
    r = shared.get("imp:" + token)
    if not r or r.get("person") != me.id:
        raise ApiError(404, "not_found")
    if not r.get("done"):
        return {"job": token, "progress": r.get("progress")}
    shared.delete("imp:" + token)
    if r.get("error"):
        raise ApiError(r.get("status") or 502, r["error"], {"ref": r.get("ref"), "progress": r.get("progress")})
    st = ai.status(db, me.id, me.captain)
    return {"rows": r["rows"], "budget": st["budget"], "review": st["review"], "reviews_left": st["reviews_left"]}


@app.post("/api/import/ai")
def import_ai(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    require_person(me)
    text = str(data.get("text") or "")
    if not text.strip():
        return {"rows": []}
    db = get_db()
    heavy = bool(data.get("heavy") and me.captain)
    if heavy:
        st = ai.review_state(db, me.id)
        if st:
            raise ApiError(429, "review_" + st, {"daily": all_settings(db)["review_daily_person"]})
    token = secrets.token_urlsafe(12)
    shared.put("imp:" + token, {"person": me.id, "done": False}, 3600)
    jobs["import"](token, me.id, text, heavy)
    # the page polls for the steps and the result (and can cancel)
    if IMPORT_WAIT:
        end = time.time() + IMPORT_WAIT
        while time.time() < end:
            r = shared.get("imp:" + token)
            if r and r.get("done"):
                break
            time.sleep(0.2)
    return import_result(db, me, token)


# ================================================================ voice mode (Gemini Live, browser to Google directly)
LIVE_WS = ("wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService."
           "BidiGenerateContentConstrained?access_token=")


@app.post("/api/voice/session")
def voice_session(request: Request, data: dict = Body(default={})):
    """An ephemeral Gemini Live token for voice mode, with the whole setup (model, prompt, functions, transcription, turn
    detection, compression, resumption) locked into it; the browser connects to Google with it, and no audio or message
    passes through here.  `handle` resumes a session that dropped (or that Google asked to move)."""
    me = me_of(request)
    require_person(me)
    db = get_db()
    s = all_settings(db)
    P = prompts.get()
    keys = ai.keys_for("google")
    if not keys:
        raise ApiError(503, "exhausted")
    n = int(shared.get("voice:n") or 0)
    shared.put("voice:n", n + 1, 86400 * 30)
    handle = str(data.get("handle") or "")[:200]
    t = now()
    z = lambda d: d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    last = None
    for model in s.get("voice_models") or ["gemini-4-live"]:
        setup = {"model": f"models/{model}", "generationConfig": {"responseModalities": ["AUDIO"]},
                 "systemInstruction": {"parts": [{"text": prompts.voice_prompt(P.subcategories)}]}, "tools": prompts.VOICE_TOOLS,
                 "inputAudioTranscription": {},
                 # the page marks turns itself (every few seconds at a pause between words), so fields fill in while
                 # the person is still talking; a new turn never cuts off the model's function calls
                 "realtimeInputConfig": {"automaticActivityDetection": {"disabled": True}, "activityHandling": "NO_INTERRUPTION"},
                 "contextWindowCompression": {"slidingWindow": {}}, "sessionResumption": {"handle": handle} if handle else {}}
        for i in range(len(keys)):
            k = (n + i) % len(keys)
            try:
                r = httpx.post("https://generativelanguage.googleapis.com/v1beta/auth_tokens", headers={"x-goog-api-key": keys[k]}, timeout=20,
                               json={"uses": 1, "expireTime": z(t + timedelta(minutes=30)),
                                     "newSessionExpireTime": z(t + timedelta(minutes=2)),
                                     "bidiGenerateContentSetup": setup})
            except httpx.HTTPError as e:
                last = repr(e)
                continue
            if r.status_code == 200 and r.json().get("name"):
                print(f"VOICE session {me.id} {model} key#{k + 1}{' resume' if handle else ''}")
                return {"url": LIVE_WS + r.json()["name"], "model": model, "fields": prompts.VOICE_FIELDS}
            last = f"{r.status_code} {r.text[:200]}"
            print(f"VOICE token {model} key#{k + 1}: {last}")
    raise ApiError(503, "exhausted", {"why": last})


@app.post("/api/voice/log")
def voice_log(request: Request, data: dict = Body(default={})):
    """Voice mode's transcript and events, written to the Modal logs for debugging (nothing is stored)."""
    me = me_of(request)
    require_person(me)
    for line in (data.get("lines") or [])[:200]:
        print(f"VOICE {me.id} {str(line)[:500]}")
    return {"ok": True}


@app.post("/api/people/lookup")
def people_lookup(request: Request, data: dict = Body(default={})):
    """Which of these usernames are real people (for imported authors): {found: {username: id}}."""
    me = me_of(request)
    require_captain(me)
    names = sorted({str(u).strip().lower() for u in data.get("usernames") or [] if str(u).strip()})[:500]
    if not names:
        return {"found": {}}
    rows = get_db().all(f"SELECT id, username FROM people WHERE deleted_at IS NULL AND username IN ({','.join('?' * len(names))})", *names)
    return {"found": {r["username"]: r["id"] for r in rows}}


@app.post("/api/import/ai/{token}/cancel")
def import_ai_cancel(request: Request, token: str):
    me = me_of(request)
    r = shared.get("imp:" + token)
    if not r or r.get("person") != me.id:
        raise ApiError(404, "not_found")
    shared.put("imp:" + token + ":cancel", True, 3600)
    return {"ok": True}


@app.get("/api/import/ai/{token}")
def import_ai_poll(request: Request, token: str):
    me = me_of(request)
    require_person(me)
    return import_result(get_db(), me, token)


@app.post("/api/import/commit")
def import_commit(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    require_person(me)
    db = get_db()
    guards.require_writes(db)
    perms = Perms(db, me)
    rows = data.get("rows") or []
    groups = []   # (packet id, [rows])
    if data.get("per_round"):
        require_captain(me)
        by = {}
        for r in rows:
            by.setdefault((r.get("round") or "", r.get("set") or ""), []).append(r)
        for (rnd, st), rs in by.items():
            name = (st or rnd or "Imported").strip()
            base, k = name, 2
            while db.one("SELECT 1 FROM packets WHERE school_id = ? AND name = ?", me.school_id, name):
                name, k = f"{base} ({k})", k + 1
            lvl = "MS" if (rs[0].get("level") or "").upper() == "MS" else "HS"
            t = iso()
            pid = db.run("INSERT INTO packets (school_id, name, level, created_by, created_at, updated_at) VALUES "
                         "(?, ?, ?, ?, ?, ?)", me.school_id, name, lvl, me.id, t, t).rowid
            db.run("INSERT INTO packet_editors (packet_id, school_id) VALUES (?, ?)", pid, me.school_id)
            groups.append((pid, rs))
    elif data.get("new_packet"):
        require_captain(me)
        npk = data["new_packet"] if isinstance(data["new_packet"], dict) else {}
        name = unique_name(db, me.school_id, npk.get("name"))
        diff = npk.get("difficulty") if npk.get("difficulty") in ("RR", "Early DE", "Mid DE", "Late DE") else None
        t = iso()
        pid = db.run("INSERT INTO packets (school_id, name, level, difficulty, created_by, created_at, updated_at) VALUES "
                     "(?, ?, ?, ?, ?, ?, ?)", me.school_id, name, me.p.get("school_level") or "HS", diff, me.id, t, t).rowid
        db.run("INSERT INTO packet_editors (packet_id, school_id) VALUES (?, ?)", pid, me.school_id)
        groups.append((pid, rows))
    else:
        p = perms.packet(int(data.get("packet_id") or 0), "edit")
        groups.append((p["id"], rows))
    after = data.get("after")      # insert after this question id ("" = at the start; missing = at the end)
    t = iso()
    created = []
    from .questions import fts_enabled
    fts = fts_enabled(db)
    from .questions import search_body
    wanted = [str(r.get("id")) for _, rs in groups for r in rs if re.fullmatch(r"[a-z0-9]{8}", str(r.get("id") or ""))]
    imgs = sorted({r.get("q", {}).get("image") for _, rs in groups for r in rs if isinstance(r.get("q", {}).get("image"), int)})
    mk = lambda xs: ",".join("?" * len(xs)) or "NULL"
    with db.tx() as tx:
        taken, known, tops = tx.many([
            (f"SELECT id FROM questions WHERE id IN ({mk(wanted)}) UNION SELECT id FROM deleted_questions WHERE id IN ({mk(wanted)})",
             wanted + wanted),
            (f"SELECT id FROM images WHERE id IN ({mk(imgs)})", imgs),
            (f"SELECT packet_id, MAX(position) AS m FROM questions WHERE packet_id IN ({mk([g[0] for g in groups])}) "
             "GROUP BY packet_id", [g[0] for g in groups]),
        ])
        taken = {r["id"] for r in taken}
        known = {r["id"] for r in known}
        tops = {r["packet_id"]: r["m"] or 0 for r in tops}
        stmts = []
        slots = {}
        if after is not None and len(groups) == 1:
            ids_pos = tx.all("SELECT id, position FROM questions WHERE packet_id = ? ORDER BY position", groups[0][0])
            k = 0 if after == "" else next((n + 1 for n, r in enumerate(ids_pos) if r["id"] == after), len(ids_pos))
            lo = ids_pos[k - 1]["position"] if k > 0 else 0.0
            hi = ids_pos[k]["position"] if k < len(ids_pos) else lo + 1024 * (len(groups[0][1]) + 1)
            step = (hi - lo) / (len(groups[0][1]) + 1)
            slots = {i: lo + step * i for i in range(1, len(groups[0][1]) + 1)}
        # a captain's import can name each question's author (resolved to a real person in the import window)
        want = sorted({int(r["author_id"]) for _, rs in groups for r in rs if me.captain and str(r.get("author_id") or "").isdigit()})
        real = {x["id"] for x in tx.all(f"SELECT id FROM people WHERE deleted_at IS NULL AND id IN ({','.join('?' * len(want))})", *want)} if want else set()
        for pid, rs in groups:
            top = tops.get(pid, 0)
            for i, r in enumerate(rs, 1):
                q, _ = clean(r.get("q") or {})
                if q["image"] and q["image"] not in known:
                    q["image"] = None
                qid = str(r.get("id") or "")
                if not re.fullmatch(r"[a-z0-9]{8}", qid) or qid in taken:
                    qid = new_qid()
                taken.add(qid)
                cols = to_cols(q)
                named = int(r["author_id"]) if str(r.get("author_id") or "").isdigit() and int(r["author_id"]) in real else None
                author = (named or me.id) if has_content(q) else None
                stmts.append(("INSERT INTO questions (id, packet_id, position, " + ", ".join(cols) + ", author_id, first_edited_at, "
                              "created_at, updated_at, updated_by) VALUES (?, ?, ?, " + ", ".join("?" * len(cols)) +
                              ", ?, ?, ?, ?, ?)", (qid, pid, slots.get(i, top + i * 1024), *cols.values(), author,
                                                   t if author else None, t, t, me.id)))
                if fts:
                    stmts.append(("INSERT INTO question_fts (id, body) VALUES (?, ?)", (qid, search_body(q))))
                created.append(qid)
            stmts.append(("UPDATE packets SET updated_at = ? WHERE id = ?", (t, pid)))
        tx.many(stmts)
    if slots:   # renumber if the inserted positions crowd each other
        ordered = db.all("SELECT id, position FROM questions WHERE packet_id = ? ORDER BY position", groups[0][0])
        if any(b["position"] - a["position"] < 1e-6 for a, b in zip(ordered, ordered[1:])):
            db.many([("UPDATE questions SET position = ? WHERE id = ?", ((n + 1) * 1024.0, r["id"])) for n, r in enumerate(ordered)])
    return {"created": len(created), "packets": [g[0] for g in groups]}


# ================================================================ export
def export_packets(db, me, ids, question_ids=None):
    """Packets to export, or (`question_ids`, e.g. search results) one "Search results" packet of those questions the
    person can see, in that order."""
    if question_ids:
        perms = Perms(db, me)
        vis = {p["id"]: p for p in perms.visible_packets()}
        pkts = exporter.load_packets(db, [dict(p) for p in vis.values() if p["id"] in
                                          {r["packet_id"] for r in db.all(f"SELECT packet_id FROM questions WHERE id IN ({','.join('?' * len(question_ids))})", *question_ids)}])
        byid = {q["id"]: q for p in pkts for q in p["questions"]}
        qs = [byid[i] for i in question_ids if i in byid and not byid[i].get("deleted_at")]
        if not qs:
            raise ApiError(400, "nothing")
        return [{"id": 0, "name": "Search results", "level": me.p.get("school_level") or "HS", "school_id": me.school_id or 0,
                 "school_name": me.p.get("school_name") or "", "school_slug": "search", "first_published_at": None, "published_at": None,
                 "difficulty": None, "print_difficulty": 0, "contacts": [], "tags": [], "questions": qs}]
    pkts = Perms(db, me).packets(ids)
    return exporter.load_packets(db, [dict(p) for p in pkts])


@app.post("/api/export/check")
def export_check(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    pkts = export_packets(db, me, data.get("packet_ids") or [])
    return {"warnings": exporter.warnings_for(pkts)}


def download(data, name, mime):
    return Response(data, media_type=mime, headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.post("/api/export")
def export(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    ids = data.get("packet_ids") or []
    qids = [str(x) for x in data.get("question_ids") or []][:500]
    if not ids and not qids:
        raise ApiError(400, "nothing")
    pkts = export_packets(db, me, ids, qids)
    fmt = data.get("format")
    prefs = jload(me.p.get("prefs"), {})
    s = exporter.clean_settings({**prefs, **(data.get("settings") or {})})
    names = exporter.file_names(pkts)
    day = pt_day()
    if fmt == "csv":
        if len(pkts) == 1 or data.get("csv_mode") != "separate":
            rows, _, _ = exporter.build_rows(pkts)
            nm = f"{names[pkts[0]['id']]}.csv" if len(pkts) == 1 else f"packets-{day}.csv"
            return download(exporter.csv_bytes(rows), nm, "text/csv; charset=utf-8")
        files = {}
        rows, _, _ = exporter.build_rows(pkts)
        for p in pkts:
            files[f"{names[p['id']]}.csv"] = exporter.csv_bytes([r for r in rows if r["round"] == names[p["id"]]])
        return download(exporter.bundle(files), f"packets-{day}.zip", "application/zip")
    if fmt == "json":   # every field, for AI chats and scripts
        nm = f"{names[pkts[0]['id']]}.json" if len(pkts) == 1 else f"packets-{day}.json"
        return download(exporter.json_bytes(pkts), nm, "application/json; charset=utf-8")
    if fmt == "plaintex":   # one standard LaTeX document for any editor
        nm = f"{names[pkts[0]['id']]}.tex" if len(pkts) == 1 else f"packets-{day}.tex"
        return download(exporter.plain_tex_document(pkts).encode("utf-8"), nm, "application/x-tex; charset=utf-8")
    if fmt in ("zip", "tex"):   # the TeX project as a ZIP (compiles on Overleaf or with pdflatex)
        nm = f"{names[pkts[0]['id']]}.zip" if len(pkts) == 1 else f"packets-{day}.zip"
        return download(exporter.tex_zip(db, pkts, s), nm, "application/zip")
    if fmt == "pdf":
        # published packets: the snapshot made at publishing, unless this download changes a setting
        out = {}
        if not data.get("settings"):
            for p in pkts:
                if p.get("published_at") and p.get("snapshot"):
                    snap = storage.read(p["snapshot"])
                    if snap:
                        out[p["id"]] = snap
        todo = [p for p in pkts if p["id"] not in out]
        if todo:
            guards.require_compute(db)
            out.update(exporter.pdfs(db, todo, s, me.id))
        if len(pkts) == 1:
            return download(out[pkts[0]["id"]], f"{names[pkts[0]['id']]}.pdf", "application/pdf")
        return download(exporter.bundle({f"{names[p['id']]}.pdf": out[p["id"]] for p in pkts}), f"packets-{day}.zip",
                        "application/zip")
    raise ApiError(400, "bad_format")


@app.post("/api/export/questions")
def export_questions(request: Request, data: dict = Body(default={})):
    """CSV of chosen questions (search results, or questions about to be deleted), or their TeX."""
    me = me_of(request)
    db = get_db()
    perms = Perms(db, me)
    ids = [str(i) for i in data.get("ids") or []]
    by_packet = {}
    for i in ids:
        r = db.one("SELECT packet_id FROM questions WHERE id = ?", i)
        if r:
            by_packet.setdefault(r["packet_id"], set()).add(i)
    pkts = exporter.load_packets(db, [dict(perms.packet(pid)) for pid in by_packet])
    for p in pkts:
        p["questions"] = [q for q in p["questions"] if q["id"] in by_packet[p["id"]]]
    if data.get("format") in ("zip", "tex"):
        return download(exporter.tex_zip(db, pkts, exporter.clean_settings(jload(me.p.get("prefs"), {}))),
                        f"questions-{pt_day()}.zip", "application/zip")
    if data.get("format") == "json":
        return download(exporter.json_bytes(pkts), f"questions-{pt_day()}.json", "application/json; charset=utf-8")
    if data.get("format") == "plaintex":
        return download(exporter.plain_tex_document(pkts).encode("utf-8"), f"questions-{pt_day()}.tex", "application/x-tex; charset=utf-8")
    rows, _, _ = exporter.build_rows(pkts)
    return download(exporter.csv_bytes(rows), f"questions-{pt_day()}.csv", "text/csv; charset=utf-8")


# ================================================================ search, leaderboard
@app.post("/api/search")
def search_route(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    guards.require_reads(db)
    perms = Perms(db, me)
    pkts = perms.visible_packets()
    edit = {p["id"] for p in pkts if p["can_edit"]}
    res = search.search(db, [p["id"] for p in pkts], data.get("q", ""))
    for r in res:
        r["can_edit"] = r["packet_id"] in edit
    return {"results": res}


@app.get("/api/leaderboard")
def leaderboard(request: Request, window: str = "week", scope: str = "all", by: str = "people"):
    me = me_of(request)
    db = get_db()
    a, b = window_bounds(window if window in ("week", "month", "year") else "week")
    where, args = "", []
    if scope == "school" and me.school_id:
        where, args = " AND a.school_id = ?", [me.school_id]
    # by school: each school's members' questions together (the name column holds the school)
    who, key = ("s.name", "s.id") if by == "schools" else ("a.username", "a.id")
    rows = db.all(f"SELECT {who} AS username, q.subject, COUNT(*) AS n FROM questions q JOIN people a ON a.id = q.author_id "
                  "LEFT JOIN schools s ON s.id = a.school_id "
                  "WHERE a.deleted_at IS NULL AND q.deleted_at IS NULL AND q.first_edited_at >= ? AND q.first_edited_at < ?" + where +
                  (" AND a.school_id IS NOT NULL" if by == "schools" else "") + f" GROUP BY {key}, q.subject", iso(a), iso(b), *args)
    table = {}
    for r in rows:
        col = r["subject"] if r["subject"] in SUBJECTS else "Other"
        table.setdefault(r["username"], {}).setdefault(col, 0)
        table[r["username"]][col] += r["n"]
    out = [{"username": u, "counts": c, "total": sum(c.values())} for u, c in table.items()]
    out.sort(key=lambda r: (-r["total"], r["username"]))
    from .util import PT
    return {"rows": out, "columns": SUBJECTS + ["Other"], "from": a.astimezone(PT).date().isoformat(),
            "to": (b.astimezone(PT) - timedelta(days=1)).date().isoformat()}


# ================================================================ school roster and people
def person_out(r, full=False):
    d = {"id": r["id"], "username": r["username"], "role": r["role"], "grade": r["grade"],
         "school_id": r["school_id"], "initials": r.get("initials")}
    # the Discord column: everyone who verified in the server (their name comes from their account)
    d["discord"] = r["discord"] if r.get("discord_id") else None
    d["discord_linked"] = bool(r.get("discord_id"))
    if full:
        d.update(deleted=bool(r["deleted_at"]), last_seen_at=r["last_seen_at"])
    return d


@app.get("/api/school")
def school(request: Request):
    me = me_of(request)
    require_person(me)
    db = get_db()
    if not me.school_id:
        return {"school": None, "people": []}
    people = db.all("SELECT * FROM people WHERE school_id = ? AND deleted_at IS NULL ORDER BY role, username", me.school_id)
    out = {"school": {"id": me.school_id, "name": me.p.get("school_name")},
           "people": [person_out(r, me.captain) for r in people]}
    if me.captain:
        out["school"]["join_code"] = join_code(db, me.school_id)
        out["deleted"] = [person_out(r, True) for r in db.all(
            "SELECT * FROM people WHERE school_id = ? AND deleted_at IS NOT NULL ORDER BY username", me.school_id)]
    return out


def grade_of(g):
    g = None if g in (None, "") else str(g)
    if g is not None and g not in ("6", "7", "8", "9", "10", "11", "12", "unc"):
        raise ApiError(400, "bad_grade")
    return g


@app.post("/api/school/people")
def add_people(request: Request, data: dict = Body(default={})):
    me = me_of(request)
    require_captain(me)
    db = get_db()
    guards.require_writes(db)
    names = [str(u).strip().lower() for u in data.get("usernames") or [] if str(u).strip()]
    grade = grade_of(data.get("grade"))
    bad = [u for u in names if not re.fullmatch(r"[a-z]{3,10}", u)]
    taken = [u for u in names if db.one("SELECT 1 FROM people WHERE username = ?", u)]
    dup = sorted({u for u in names if names.count(u) > 1})
    if bad or taken or dup:
        raise ApiError(409, "usernames", {"bad": bad, "taken": taken, "duplicate": dup})
    out = []
    for u in names:
        pid = db.run("INSERT INTO people (school_id, username, role, grade, created_at) VALUES (?, ?, 'student', ?, ?)",
                     me.school_id, u, grade, iso()).rowid
        out.append({"id": pid, "username": u, "code": auth.issue_code(db, pid)})
    return {"people": out}


def target(db, me, pid, students_only=True, allow_deleted=False):
    """The person a captain (own school) or the admin is acting on."""
    p = db.one("SELECT * FROM people WHERE id = ?", pid)
    if not p or (p["deleted_at"] and not allow_deleted):
        raise ApiError(404, "no_person")
    if me.admin:
        return p
    require_captain(me)
    if p["school_id"] != me.school_id or (students_only and p["role"] != "student"):
        raise ApiError(403, "no_access")
    return p


@app.patch("/api/people/{pid}")
def patch_person(pid: int, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    # initials: captains set them for anyone in their school (themselves and other captains too)
    target(db, me, pid, students_only=set(data) != {"initials"})
    if "initials" in data:
        db.run("UPDATE people SET initials = ? WHERE id = ?", check_initials(data["initials"]), pid)
    if "username" in data:
        u = check_username(str(data["username"]).strip().lower())
        r = db.one("SELECT id FROM people WHERE username = ?", u)
        if r and r["id"] != pid:
            raise ApiError(409, "taken")
        db.run("UPDATE people SET username = ? WHERE id = ?", u, pid)
    if "grade" in data:
        db.run("UPDATE people SET grade = ? WHERE id = ?", grade_of(data["grade"]), pid)
    if "discord" in data and me.admin:
        db.run("UPDATE people SET discord = ? WHERE id = ?", check_discord(data["discord"]), pid)
    return {"ok": True}


# ================================================================ groups (per school, like tags)
def group_of(db, me, gid):
    g = db.one("SELECT * FROM people_groups WHERE id = ?", gid)
    if not g or g["school_id"] != me.school_id or g["kind"] != "custom":
        raise ApiError(404, "no_group")
    return g


@app.get("/api/school/groups")
def school_groups(request: Request):
    me = me_of(request)
    require_person(me)
    db = get_db()
    gs, ms = db.many([
        ("SELECT id, name, kind FROM people_groups WHERE school_id = ? ORDER BY kind DESC, name", (me.school_id or 0,)),
        ("SELECT m.group_id, m.person_id FROM group_members m JOIN people_groups g ON g.id = m.group_id WHERE g.school_id = ?",
         (me.school_id or 0,)),
    ])
    return {"groups": [{**g, "members": [m["person_id"] for m in ms if m["group_id"] == g["id"]]} for g in gs]}


@app.post("/api/people/{pid}/groups")
def add_to_group(pid: int, request: Request, data: dict = Body(default={})):
    """Put a person in a group of their school, by id or by a new name (made on the spot)."""
    me = me_of(request)
    require_captain(me)
    db = get_db()
    person = db.one("SELECT * FROM people WHERE id = ? AND deleted_at IS NULL", pid)
    if not person or person["school_id"] != me.school_id:
        raise ApiError(404, "no_person")
    if data.get("group_id"):
        gid = group_of(db, me, int(data["group_id"]))["id"]
    else:
        name = " ".join(str(data.get("name") or "").split())[:30]
        if not name or name.lower() == "captains":
            raise ApiError(400, "bad_name")
        r = db.one("SELECT id, kind FROM people_groups WHERE school_id = ? AND name = ?", me.school_id, name)
        gid = r["id"] if r and r["kind"] == "custom" else db.run(
            "INSERT INTO people_groups (school_id, name, kind, created_at) VALUES (?, ?, 'custom', ?)", me.school_id, name, iso()).rowid
    db.run("INSERT OR IGNORE INTO group_members (group_id, person_id) VALUES (?, ?)", gid, pid)
    return {"group_id": gid}


@app.delete("/api/people/{pid}/groups/{gid}")
def remove_from_group(pid: int, gid: int, request: Request):
    """Take a person out of a group; a group left empty (and on no list) goes away."""
    me = me_of(request)
    require_captain(me)
    db = get_db()
    group_of(db, me, gid)
    db.run("DELETE FROM group_members WHERE group_id = ? AND person_id = ?", gid, pid)
    if not db.one("SELECT 1 FROM group_members WHERE group_id = ?", gid) and not db.one(
            "SELECT 1 FROM packet_editors WHERE group_id = ? UNION SELECT 1 FROM packet_audience WHERE group_id = ?", gid, gid):
        db.run("DELETE FROM people_groups WHERE id = ?", gid)
    return {"ok": True}


# ================================================================ the new school year (started by a captain)
def new_year_due(p):
    """From July 1 (Pacific), until a captain of the school has started this calendar year's new school year."""
    from .util import PT
    t = now().astimezone(PT)
    return t.month >= 7 and (p.get("school_new_year") or 0) < t.year


@app.post("/api/school/new-year")
def new_school_year(request: Request, data: dict = Body(default={})):
    """Everything a school does once a year, each part chosen in the window: grades up one (graduates: unc, then kept or
    removed from the school), a graduating captain hands over to a student, packets' questions to the Dump, empty packets
    deleted, the Deleted and Dump packets' questions erased for good, a new join code."""
    me = me_of(request)
    require_captain(me)
    db = get_db()
    guards.require_writes(db)
    sid, out = me.school_id, {}
    from .util import PT
    if data.get("grades"):
        db.run("UPDATE people SET grade = CASE grade WHEN '12' THEN 'unc' WHEN 'unc' THEN 'unc' "
               "ELSE CAST(CAST(grade AS INTEGER) + 1 AS TEXT) END WHERE grade IS NOT NULL AND school_id = ? AND deleted_at IS NULL", sid)
    if data.get("unc") == "remove":   # graduates leave the school (their questions stay); captains are kept
        out["removed"] = db.run("UPDATE people SET school_id = NULL WHERE school_id = ? AND grade = 'unc' AND role = 'student' "
                                "AND deleted_at IS NULL", sid).changes
    pids = [int(x) for x in data.get("dump") or []]
    if pids:
        dump = ensure_dump(db, sid)
        for pk in Perms(db, me).packets(pids):
            if pk["school_id"] != sid or pk["published_at"] or pk.get("kind") or not pk["can_manage"]:
                continue
            top = db.one("SELECT MAX(position) AS m FROM questions WHERE packet_id = ?", dump)["m"] or 0
            rows = db.all("SELECT id FROM questions WHERE packet_id = ? AND (trim(stem) != '' OR trim(answer) != '' OR image_id IS NOT NULL) "
                          "ORDER BY position", pk["id"])
            db.many([("UPDATE questions SET packet_id = ?, position = ?, version = version + 1, updated_at = ? WHERE id = ?",
                      (dump, top + i * 1024, iso(), r["id"])) for i, r in enumerate(rows, 1)])
            out["dumped"] = out.get("dumped", 0) + len(rows)
    if data.get("delete_empty"):
        empty = [r["id"] for r in db.all("SELECT p.id FROM packets p WHERE p.school_id = ? AND p.kind IS NULL AND p.published_at IS NULL "
                                         "AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.packet_id = p.id AND "
                                         "(trim(q.stem) != '' OR trim(q.answer) != '' OR q.image_id IS NOT NULL))", sid)]
        if empty:
            delete_packets(db, me, empty)
        out["deleted"] = len(empty)
    # questions in the Deleted and Dump packets, erased for good
    for key, kind in (("purge_deleted", "deleted"), ("purge_dump", "dump")):
        if not data.get(key):
            continue
        from .questions import fts_enabled
        ids_ = [r["id"] for r in db.all("SELECT q.id FROM questions q JOIN packets p ON p.id = q.packet_id "
                                         "WHERE p.school_id = ? AND p.kind = ?", sid, kind)]
        fts, t = fts_enabled(db), iso()
        stmts = []
        for qid in ids_:
            stmts += [("INSERT OR REPLACE INTO deleted_questions (id, packet_id, deleted_by, deleted_at) "
                       "SELECT id, packet_id, ?, ? FROM questions WHERE id = ?", (me.id, t, qid)),
                      ("DELETE FROM contributors WHERE question_id = ?", (qid,)), ("DELETE FROM questions WHERE id = ?", (qid,))]
            if fts:
                stmts.append(("DELETE FROM question_fts WHERE id = ?", (qid,)))
        if stmts:
            with db.tx() as tx:
                tx.many(stmts)
        out[key] = len(ids_)
    if data.get("join_code"):
        out["join_code"] = join_code(db, sid, reset=True)
    succ = data.get("successor") or {}
    if succ.get("id"):   # a graduating captain hands over: the student becomes a captain, the captain a student
        s2 = db.one("SELECT * FROM people WHERE id = ? AND school_id = ? AND role = 'student' AND deleted_at IS NULL", int(succ["id"]), sid)
        if not s2:
            raise ApiError(404, "no_person")
        d = check_discord(succ["discord"]) if succ.get("discord") else s2.get("discord")
        db.many([("UPDATE people SET role = 'captain', discord = ? WHERE id = ?", (d, s2["id"])),
                 ("UPDATE people SET role = 'student', discord = NULL WHERE id = ?", (me.id,))])
        out["successor"] = s2["username"]
    db.run("UPDATE schools SET new_year = ? WHERE id = ?", now().astimezone(PT).year, sid)
    return out


@app.post("/api/people/{pid}/code")
def regen_code(pid: int, request: Request):
    me = me_of(request)
    db = get_db()
    target(db, me, pid)
    return {"code": auth.issue_code(db, pid)}


@app.post("/api/people/{pid}/remove")
def remove_from_school(pid: int, request: Request):
    me = me_of(request)
    db = get_db()
    p = target(db, me, pid, students_only=not me.admin)
    if not me.admin and p["id"] == me.id:
        raise ApiError(409, "self")
    db.run("UPDATE people SET school_id = NULL, role = 'student' WHERE id = ?", pid)
    return {"ok": True}


@app.post("/api/school/remove-unc")
def remove_unc(request: Request):
    me = me_of(request)
    require_captain(me)
    db = get_db()
    r = db.run("UPDATE people SET school_id = NULL, role = 'student' WHERE school_id = ? AND grade = 'unc' AND id != ? "
               "AND deleted_at IS NULL AND role = 'student'", me.school_id, me.id)
    return {"removed": r.changes}


@app.post("/api/people/{pid}/promote")
def promote(pid: int, request: Request, data: dict = Body(default={})):
    me = me_of(request)
    db = get_db()
    p = target(db, me, pid)
    if not p["school_id"]:
        raise ApiError(409, "no_school")
    # their Discord name: from their linked Discord account (set when they verify), unless given
    d = check_discord(data["discord"]) if data.get("discord") else p.get("discord")
    db.run("UPDATE people SET role = 'captain', discord = ? WHERE id = ?", d, pid)
    return {"ok": True}


@app.delete("/api/people/{pid}")
def delete_person(pid: int, request: Request):
    me = me_of(request)
    db = get_db()
    p = target(db, me, pid)
    if p["id"] == me.id:
        raise ApiError(409, "self")
    db.run("UPDATE people SET deleted_at = ?, code_hash = NULL WHERE id = ?", iso(), pid)
    return {"ok": True}


@app.delete("/api/admin/people/{pid}")
def purge_person(pid: int, request: Request):
    """Admin: erase a deleted person for good (test accounts).  Their questions stay, without an author."""
    require_admin(me_of(request))
    db = get_db()
    p = db.one("SELECT * FROM people WHERE id = ?", pid)
    if not p:
        raise ApiError(404, "no_person")
    return erase(db, p)


@app.post("/api/people/{pid}/erase")
def erase_student(pid: int, request: Request):
    """A captain erases a deleted student of their school for good (the admin may erase anyone)."""
    me = me_of(request)
    db = get_db()
    return erase(db, target(db, me, pid, allow_deleted=True))


def erase(db, p):
    pid = p["id"]
    if not p["deleted_at"]:
        raise ApiError(409, "not_deleted")
    with db.tx() as t:
        t.many([
            ("DELETE FROM contributors WHERE person_id = ?", (pid,)),
            ("DELETE FROM ai_usage WHERE person_id = ?", (pid,)),
            ("DELETE FROM packet_editors WHERE person_id = ?", (pid,)),
            ("DELETE FROM packet_audience WHERE person_id = ?", (pid,)),
            ("DELETE FROM packet_reviews WHERE requested_by = ?", (pid,)),
            ("UPDATE compile_log SET person_id = NULL WHERE person_id = ?", (pid,)),
            ("UPDATE questions SET author_id = NULL WHERE author_id = ?", (pid,)),
            ("UPDATE questions SET updated_by = NULL WHERE updated_by = ?", (pid,)),
            ("UPDATE questions SET checked_by = NULL WHERE checked_by = ?", (pid,)),
            ("UPDATE deleted_questions SET deleted_by = NULL WHERE deleted_by = ?", (pid,)),
            ("UPDATE packets SET created_by = NULL WHERE created_by = ?", (pid,)),
            ("UPDATE tags SET created_by = NULL WHERE created_by = ?", (pid,)),
            ("UPDATE images SET uploaded_by = NULL WHERE uploaded_by = ?", (pid,)),
            ("DELETE FROM people WHERE id = ?", (pid,)),
        ])
    return {"ok": True}


@app.post("/api/people/{pid}/undelete")
def undelete_person(pid: int, request: Request):
    me = me_of(request)
    db = get_db()
    p = target(db, me, pid, students_only=False, allow_deleted=True)
    if not p["deleted_at"]:
        raise ApiError(409, "not_deleted")
    if p["school_id"]:
        s = db.one("SELECT active FROM schools WHERE id = ?", p["school_id"])
        if not s or not s["active"]:
            db.run("UPDATE people SET school_id = NULL, role = 'student' WHERE id = ?", pid)
    db.run("UPDATE people SET deleted_at = NULL WHERE id = ?", pid)
    return {"code": auth.issue_code(db, pid)}


# ================================================================ admin
ADMIN_SETTINGS = {"admin_discord", "warm_hours", "ai_user_daily_tokens", "ai_global_daily_tokens", "review_daily_site", "review_daily_person", "check_gap_seconds", "ai_models", "ai_order_check",
                  "ai_order_visual", "ai_model_classify", "ai_model_review", "ai_model_import", "allowances", "guards"}


@app.get("/api/admin")
def admin_state(request: Request):
    me = me_of(request)
    require_admin(me)
    db = get_db()
    schools = db.all("SELECT s.*, (SELECT COUNT(*) FROM people p WHERE p.school_id = s.id AND p.deleted_at IS NULL) AS people, "
                     "(SELECT COUNT(*) FROM packets k WHERE k.school_id = s.id) AS packets FROM schools s ORDER BY s.name")
    for sc in schools:
        if sc["active"] and not sc.get("join_code"):
            sc["join_code"] = join_code(db, sc["id"])
    people = db.all("SELECT * FROM people ORDER BY username")
    perms = Perms(db, me)
    community = perms.annotate(perms._load("WHERE p.school_id IN (SELECT id FROM schools WHERE active = 0)"))
    day = pt_day()
    usage = {}
    for r in db.all("SELECT * FROM ai_model_usage WHERE day = ?", day):
        m = ai.base_model(r["model"])
        u = usage.setdefault(m, {"model": m, "requests": 0, "tokens": 0, "keys": 0})
        u["requests"] += r["requests"]
        u["tokens"] += r["tokens"]
        u["keys"] += 1
    usage = list(usage.values())
    mins = {m: ai.minute_tally(m) for m in all_settings(db)["ai_models"]}
    month = now().strftime("%Y-%m")
    comp = db.one("SELECT COUNT(*) AS n, COALESCE(SUM(seconds), 0) AS s FROM compile_log WHERE at >= ?", month + "-01")
    return {"schools": schools,
            "captains": [person_out(p, True) for p in people if p["role"] == "captain" and not p["deleted_at"]],
            "students": [person_out(p, True) for p in people if p["role"] == "student" and not p["deleted_at"]],
            "deleted": [person_out(p, True) for p in people if p["deleted_at"]],
            "community": packet_summary(db, community, me),
            "settings": {k: v for k, v in all_settings(db).items() if k in ADMIN_SETTINGS},
            "meters": guards.meters(db),
            "ai": {"today": usage, "minute": {m: {"tokens": v[0], "requests": v[1]} for m, v in mins.items()},
                   "reviews": db.one("SELECT COUNT(*) AS n FROM packet_reviews WHERE day = ?", day)["n"],
                   "google_keys": len(ai.google_keys()),
                   "tokens_today": ai.global_tokens(db)},
            "compile": comp}


@app.post("/api/admin/schools")
def add_school(request: Request, data: dict = Body(default={})):
    require_admin(me_of(request))
    db = get_db()
    name = str(data.get("name") or "").strip()
    level = "MS" if data.get("level") == "MS" else "HS"
    if not name:
        raise ApiError(400, "bad_name")
    slug, k = slugify(name, 30), 2
    while db.one("SELECT 1 FROM schools WHERE slug = ?", slug):
        slug, k = f"{slugify(name, 27)}-{k}", k + 1
    sid = db.run("INSERT INTO schools (name, slug, level, created_at) VALUES (?, ?, ?, ?)", name, slug, level, iso()).rowid
    ensure_dump(db, sid)
    db.run("INSERT OR IGNORE INTO people_groups (school_id, name, kind, created_at) VALUES (?, 'Captains', 'captains', ?)", sid, iso())
    if discordbot.enabled():   # its Discord role, and the open reminder lists it too
        threading.Thread(target=lambda: (discordbot._quiet(discordbot.school_role, db, sid, name), discordbot._quiet(discordbot.refresh_ping, db)),
                         daemon=True).start()
    return {"id": sid}


@app.patch("/api/admin/schools/{sid}")
def patch_school(sid: int, request: Request, data: dict = Body(default={})):
    require_admin(me_of(request))
    db = get_db()
    if "name" in data:
        name = str(data["name"]).strip()
        if not name:
            raise ApiError(400, "bad_name")
        db.run("UPDATE schools SET name = ? WHERE id = ?", name, sid)
    if data.get("level") in ("HS", "MS"):
        # a school's packets take its level (published ones too: level is a property of the school)
        db.many([("UPDATE schools SET level = ? WHERE id = ?", (data["level"], sid)),
                 ("UPDATE packets SET level = ? WHERE school_id = ?", (data["level"], sid))])
    if "active" in data:
        if not data["active"] and db.one("SELECT 1 FROM people WHERE school_id = ? AND deleted_at IS NULL", sid):
            raise ApiError(409, "has_people")
        db.run("UPDATE schools SET active = ? WHERE id = ?", 1 if data["active"] else 0, sid)
        if data["active"]:
            ensure_dump(db, sid)
    return {"ok": True}


@app.delete("/api/admin/schools/{sid}")
def delete_school(sid: int, request: Request):
    require_admin(me_of(request))
    db = get_db()
    if db.one("SELECT 1 FROM people WHERE school_id = ?", sid) or db.one("SELECT 1 FROM packets WHERE school_id = ?", sid):
        raise ApiError(409, "not_empty")
    db.run("DELETE FROM packet_editors WHERE school_id = ?", sid)
    db.run("DELETE FROM packet_audience WHERE school_id = ?", sid)
    db.run("DELETE FROM schools WHERE id = ?", sid)
    return {"ok": True}


@app.post("/api/admin/captains")
def add_captain(request: Request, data: dict = Body(default={})):
    require_admin(me_of(request))
    db = get_db()
    u = check_username(str(data.get("username") or "").strip().lower())
    d = check_discord(data.get("discord")) if data.get("discord") else None   # else it comes from their Discord account
    sid = int(data.get("school_id") or 0)
    if not db.one("SELECT 1 FROM schools WHERE id = ? AND active = 1", sid):
        raise ApiError(400, "no_school")
    if db.one("SELECT 1 FROM people WHERE username = ?", u):
        raise ApiError(409, "taken")
    pid = db.run("INSERT INTO people (school_id, username, role, discord, grade, created_at) VALUES (?, ?, 'captain', ?, ?, ?)",
                 sid, u, d, grade_of(data.get("grade")), iso()).rowid
    return {"id": pid, "code": auth.issue_code(db, pid)}


@app.post("/api/admin/people")
def admin_add_person(request: Request, data: dict = Body(default={})):
    """A student, in a school or free-floating."""
    require_admin(me_of(request))
    db = get_db()
    u = check_username(str(data.get("username") or "").strip().lower())
    sid = int(data.get("school_id") or 0) or None
    if sid and not db.one("SELECT 1 FROM schools WHERE id = ? AND active = 1", sid):
        raise ApiError(400, "no_school")
    if db.one("SELECT 1 FROM people WHERE username = ?", u):
        raise ApiError(409, "taken")
    pid = db.run("INSERT INTO people (school_id, username, role, grade, created_at) VALUES (?, ?, 'student', ?, ?)",
                 sid, u, grade_of(data.get("grade")), iso()).rowid
    return {"id": pid, "code": auth.issue_code(db, pid)}


@app.post("/api/admin/people/{pid}/move")
def move_person(pid: int, request: Request, data: dict = Body(default={})):
    require_admin(me_of(request))
    db = get_db()
    sid = int(data.get("school_id") or 0)
    if not db.one("SELECT 1 FROM schools WHERE id = ? AND active = 1", sid):
        raise ApiError(400, "no_school")
    db.run("UPDATE people SET school_id = ? WHERE id = ? AND deleted_at IS NULL", sid, pid)
    return {"ok": True}


@app.post("/api/admin/people/{pid}/demote")
def demote(pid: int, request: Request):
    require_admin(me_of(request))
    get_db().run("UPDATE people SET role = 'student' WHERE id = ?", pid)
    return {"ok": True}


@app.put("/api/admin/settings")
def put_settings(request: Request, data: dict = Body(default={})):
    require_admin(me_of(request))
    db = get_db()
    models = data.get("ai_models", all_settings(db)["ai_models"])
    if not isinstance(models, dict) or not all(isinstance(m, dict) and m.get("provider") in ("google", "groq")
                                               for m in models.values()):
        raise ApiError(400, "bad_setting")
    for k in ("ai_order_check", "ai_order_visual", "ai_model_classify", "ai_model_review"):
        if k in data and (not isinstance(data[k], list) or not data[k] or any(x not in models for x in data[k])):
            raise ApiError(400, "bad_setting")
    for k, v in data.items():
        if k == "admin_discord":   # everything else comes from the code, so it can't drift
            set_setting(db, k, v)
    return {"ok": True}


@app.post("/api/admin/code")
def rotate_admin(request: Request):
    require_admin(me_of(request))
    return {"code": auth.rotate_admin_code(get_db())}


@app.get("/api/health")
def health():
    return {"ok": True, "at": iso()}


# Generate (#/gen): its routes live in their own module
from . import genapi  # noqa: E402,F401
