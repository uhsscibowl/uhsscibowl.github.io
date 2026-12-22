"""Codes, sign-in throttling and the request's identity."""
import os
from datetime import timedelta

from .util import ApiError, iso, new_code, now, sha256

FAIL_LIMIT, FAIL_WINDOW = 10, timedelta(minutes=10)


def pepper():
    p = os.environ.get("ROUNDSHARE_PEPPER")
    if not p:
        raise RuntimeError("ROUNDSHARE_PEPPER is not set")
    return p


def code_hash(code):
    return sha256(pepper() + code)


class Me:
    """Who is making the request.  `admin` is True for the admin code (no person row)."""

    def __init__(self, person=None, admin=False):
        self.p = person or {}
        self.admin = admin

    id = property(lambda s: s.p.get("id"))
    username = property(lambda s: s.p.get("username"))
    school_id = property(lambda s: s.p.get("school_id"))
    captain = property(lambda s: s.p.get("role") == "captain" and s.p.get("school_id") is not None)


def identify(db, code, ip):
    """Return Me for a code, or raise.  Failed attempts are throttled per IP.  One round trip."""
    iph = sha256("ip:" + (ip or "?"))
    since = iso(now() - FAIL_WINDOW)
    ok = bool(code) and len(code) == 10 and code.isalnum() and code.isascii()
    h = code_hash(code) if ok else "-"
    fails, admin, person, groups = db.many([
        ("SELECT COUNT(*) AS n FROM signin_failures WHERE ip_hash = ? AND at > ?", (iph, since)),
        ("SELECT value FROM settings WHERE key = 'admin_code_hash'", ()),
        ("SELECT p.*, s.active AS school_active, s.name AS school_name, s.level AS school_level, s.new_year AS school_new_year "
         "FROM people p LEFT JOIN schools s ON s.id = p.school_id WHERE p.code_hash = ? AND p.deleted_at IS NULL", (h,)),
        # the person's groups: those they were added to, and their school's Captains group if they are a captain
        ("SELECT m.group_id AS g FROM group_members m JOIN people p ON p.id = m.person_id WHERE p.code_hash = ? "
         "UNION SELECT g.id FROM people_groups g JOIN people p ON p.school_id = g.school_id AND p.role = 'captain' "
         "WHERE g.kind = 'captains' AND p.code_hash = ? "
         "UNION SELECT g.id FROM people_groups g JOIN people p ON p.role = 'captain' AND p.school_id IS NOT NULL "
         "WHERE g.kind = 'allcaptains' AND p.code_hash = ?", (h, h, h)),
    ])
    if fails[0]["n"] >= FAIL_LIMIT:
        raise ApiError(429, "throttled")
    if admin and admin[0]["value"].strip('"') == h:
        return Me(admin=True)
    if not person:
        _fail(db, iph)
    return Me({**person[0], "groups": {r["g"] for r in groups}})


def _fail(db, iph):
    db.run("INSERT INTO signin_failures (ip_hash, at) VALUES (?, ?)", iph, iso())
    raise ApiError(401, "bad_code")


def touch(db, me):
    if me.id:
        db.run("UPDATE people SET last_seen_at = ? WHERE id = ?", iso(), me.id)


def issue_code(db, person_id):
    """Give a person a fresh code (voids the old one) and return it; shown once."""
    for _ in range(5):
        code = new_code()
        if code.upper().startswith("JOIN"):   # those are schools' join codes
            continue
        h = code_hash(code)
        if not db.one("SELECT 1 FROM people WHERE code_hash = ?", h):
            db.run("UPDATE people SET code_hash = ? WHERE id = ?", h, person_id)
            return code
    raise ApiError(500, "code_collision")


def join_school(db, code, ip):
    """The active school whose join code this is (throttled like sign-in), or raise."""
    iph = sha256("ip:" + (ip or "?"))
    if db.one("SELECT COUNT(*) AS n FROM signin_failures WHERE ip_hash = ? AND at > ?", iph, iso(now() - FAIL_WINDOW))["n"] >= FAIL_LIMIT:
        raise ApiError(429, "throttled")
    s = db.one("SELECT id, name, level FROM schools WHERE join_code = ? AND active = 1", code) if code.startswith("JOIN") else None
    if not s:
        _fail(db, iph)
    return s


def ensure_admin_code(db):
    """Create the admin code the first time only; returns it, or None if one already exists."""
    if db.one("SELECT 1 FROM settings WHERE key = 'admin_code_hash'"):
        return None
    code = new_code()
    db.run("INSERT INTO settings (key, value) VALUES ('admin_code_hash', ?)", '"' + code_hash(code) + '"')
    return code


def rotate_admin_code(db):
    code = new_code()
    db.run("INSERT INTO settings (key, value) VALUES ('admin_code_hash', ?) "
           "ON CONFLICT(key) DO UPDATE SET value = excluded.value", '"' + code_hash(code) + '"')
    return code
