"""The Roundshare Discord bot, without a live connection: Discord sends slash commands, button clicks and popups to
/api/discord/interactions (signed; verified with the app's public key), and the site calls Discord's REST API itself
(roles, nicknames, packet channels, reminders).  The evening cron (6 PM PT) posts reminders and tidies channels.

Secrets (Modal secret `roundshare-discord`): DISCORD_APP_ID, DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN.  Everything about
the server (its ID, channels, categories, roles, the admin) is the setting `discord`, edited on the admin dashboard.
The bot's words are in docs/Discord.md (the owner edits them)."""
import hashlib
import hmac
import json
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone

import httpx

from .util import ApiError, get_setting, iso, set_setting

API = "https://discord.com/api/v10"
SITE = "https://bowl.uhsscienceclub.org/share/"
INVITE = "https://discord.gg/aeyFYfXya2"
PURPLE, GREEN = 0x674EA7, 0x2E7D4F
VIEW, SEND, HISTORY = 1 << 10, 1 << 11, 1 << 16
CHANGE_NICK = 1 << 26
EPHEMERAL = 64
SILENT = 1 << 12   # like "@silent": no notification
ADMINISTRATOR, MANAGE_CHANNELS = 1 << 3, 1 << 4
GRADES = ["6", "7", "8", "9", "10", "11", "12", "unc"]
NO_PINGS = {"parse": []}


def enabled():
    return bool(os.environ.get("DISCORD_BOT_TOKEN"))


# ------------------------------------------------------------------ the bot's words (docs/Discord.md)
_TEXT = {}


def text(key, **kw):
    if not _TEXT:
        for path in ("/root/docs/Discord.md", os.path.join(os.path.dirname(__file__), "..", "..", "docs", "Discord.md")):
            if os.path.exists(path):
                cur = None
                for line in open(path, encoding="utf-8").read().splitlines():
                    m = re.match(r"^## (\w+)\s*$", line)
                    if m:
                        cur = m.group(1)
                        _TEXT[cur] = []
                    elif cur:
                        _TEXT[cur].append(line)
                for k in _TEXT:
                    _TEXT[k] = "\n".join(_TEXT[k]).strip()
                break
    s = _TEXT.get(key, key)
    for k, v in {"site": SITE, **kw}.items():
        s = s.replace("{" + k + "}", str(v))
    return s


# ------------------------------------------------------------------ REST
def rest(method, path, body=None, reason=None, ok404=False):
    """One call to Discord's API (waits out a rate limit once)."""
    hdr = {"Authorization": "Bot " + os.environ["DISCORD_BOT_TOKEN"], "User-Agent": "DiscordBot (roundshare, 1)"}
    if reason:
        hdr["X-Audit-Log-Reason"] = reason
    for _ in range(3):
        r = httpx.request(method, API + path, json=body, headers=hdr, timeout=20)
        if r.status_code == 429:
            time.sleep(min(10, float(r.json().get("retry_after", 1))))
            continue
        if r.status_code == 404 and ok404:
            return None
        if r.status_code >= 400:
            raise ApiError(502, "discord", {"status": r.status_code, "body": r.text[:300], "path": path})
        return r.json() if r.content else None
    raise ApiError(502, "discord", {"status": 429, "path": path})


def cfg(db):
    return dict(get_setting(db, "discord") or {})


def save_cfg(db, c):
    set_setting(db, "discord", c)


def snow_time(sid):
    """When a Discord ID (snowflake) was made."""
    return datetime.fromtimestamp(((int(sid) >> 22) + 1420070400000) / 1000, timezone.utc)


def ts(dt, style="R"):
    return f"<t:{int(dt.timestamp())}:{style}>"


# ------------------------------------------------------------------ roles and members
def grade_label(g):
    return "unc" if g == "unc" else f"{g}th" if g else None


def ensure_role(db, c, key, name, mentionable=False, color=0):
    """A role the bot manages (school, school captains, grade, verified, captain, subject), made the first time it is
    needed.  Only school captains roles are mentionable by anyone (power and above can mention any role)."""
    roles = c.setdefault("roles", {})
    if roles.get(key) and role_exists(c["guild"], roles[key]):
        return roles[key]
    r = rest("POST", f"/guilds/{c['guild']}/roles", {"name": name.lower(), "mentionable": mentionable, "hoist": False, "color": color}, "Roundshare role")
    roles[key] = r["id"]
    save_cfg(db, c)
    return r["id"]


_ROLES = {"at": 0.0, "ids": set()}


def role_exists(guild, rid):
    """Whether a role is still there (someone may have deleted it by hand); the server's list is kept for 10 minutes."""
    if rid in _ROLES["ids"] and time.time() - _ROLES["at"] < 600:
        return True
    got = rest("GET", f"/guilds/{guild}/roles")
    if not isinstance(got, list):
        return True
    _ROLES.update(at=time.time(), ids={r["id"] for r in got})
    return rid in _ROLES["ids"]


CATEGORIES = {"packets": "PACKETS", "voice": "VOICE", "schools": "SCHOOLS", "subjects": "SUBJECTS"}


def category(db, c, key):
    """The category for a kind of channel, by its ID (so it can be renamed and moved); made again if it was deleted."""
    cats = c.setdefault("categories", {})
    if cats.get(key) and rest("GET", f"/channels/{cats[key]}", ok404=True):
        return cats[key]
    got = rest("GET", f"/guilds/{c['guild']}/channels")
    same = next((x for x in got if x["type"] == 4 and x["name"].upper() == CATEGORIES[key]), None) if isinstance(got, list) else None
    cats[key] = (same or rest("POST", f"/guilds/{c['guild']}/channels", {"name": CATEGORIES[key], "type": 4}, "Roundshare category"))["id"]
    save_cfg(db, c)
    return cats[key]


def person_row(db, pid):
    return db.one("SELECT p.*, s.name AS school_name FROM people p LEFT JOIN schools s ON s.id = p.school_id WHERE p.id = ?", pid)


def sync_member(db, pid):
    """A linked person's nickname (their username) and roles: verified, captain, their school's and grade's.  A deleted
    person loses every role the bot manages."""
    c = cfg(db)
    p = person_row(db, pid)
    if not c.get("guild") or not p or not p.get("discord_id"):
        return
    m = rest("GET", f"/guilds/{c['guild']}/members/{p['discord_id']}", ok404=True)
    if not m:
        return   # not in the server (yet)
    managed = {v for k, v in (c.get("roles") or {}).items() if k not in ("admin", "power") and not k.startswith("subject:")}
    want = set()
    if not p["deleted_at"]:
        want.add(ensure_role(db, c, "verified", "verified"))
        if p["role"] == "captain" and p["school_id"]:
            want.add(ensure_role(db, c, "captain", "captain"))
            want.add(ensure_role(db, c, f"capt:{p['school_id']}", f"{p['school_name']} captains", mentionable=True))
        if p["school_id"]:
            want.add(ensure_role(db, c, f"school:{p['school_id']}", p["school_name"]))
        if p["grade"]:
            want.add(ensure_role(db, c, f"grade:{p['grade']}", grade_label(p["grade"])))
    roles = [r for r in m["roles"] if r not in managed] + sorted(want)
    body = {"roles": roles}
    if not p["deleted_at"]:
        body["nick"] = p["username"]
    try:
        rest("PATCH", f"/guilds/{c['guild']}/members/{p['discord_id']}", body, "Roundshare sync")
    except ApiError:
        body.pop("nick", None)   # the server owner can't be renamed by a bot
        rest("PATCH", f"/guilds/{c['guild']}/members/{p['discord_id']}", body, "Roundshare sync")


def sync_soon(db, pid):
    """sync_member in the background (site requests don't wait for Discord)."""
    if not enabled():
        return
    threading.Thread(target=_quiet, args=(sync_member, db, pid), daemon=True).start()


def _quiet(fn, *a):
    try:
        fn(*a)
    except Exception as e:   # noqa: BLE001
        print("discord:", fn.__name__, repr(e)[:300])


def school_role(db, school_id, name):
    c = cfg(db)
    if c.get("guild"):
        ensure_role(db, c, f"school:{school_id}", name)
        ensure_role(db, c, f"capt:{school_id}", f"{name} captains", mentionable=True)
        school_channel(db, school_id, name)


def school_channel(db, school_id, name):
    """A school's own channel in SCHOOLS, seen only by its members (and the admin); made once, with the school."""
    from .util import slugify
    c = cfg(db)
    have = (c.get("school_channels") or {}).get(str(school_id))
    if have and rest("GET", f"/channels/{have}", ok404=True):
        return have
    parent = category(db, c, "schools")
    ch = rest("POST", f"/guilds/{c['guild']}/channels", {"name": slugify(name, 90), "type": 0, "parent_id": parent,
                                                         "permission_overwrites": school_access(db, c, school_id, name)}, "School channel")
    c.setdefault("school_channels", {})[str(school_id)] = ch["id"]
    save_cfg(db, c)
    return ch["id"]


def school_access(db, c, school_id, name):
    see = str(VIEW | SEND | HISTORY)
    return [{"id": c["guild"], "type": 0, "deny": str(VIEW)}, {"id": os.environ["DISCORD_APP_ID"], "type": 1, "allow": see},
            {"id": ensure_role(db, c, f"school:{school_id}", name), "type": 0, "allow": see}]


# ------------------------------------------------------------------ interactions
def verify_signature(body: bytes, sig: str, stamp: str):
    from nacl.exceptions import BadSignatureError
    from nacl.signing import VerifyKey
    try:
        VerifyKey(bytes.fromhex(os.environ["DISCORD_PUBLIC_KEY"])).verify(stamp.encode() + body, bytes.fromhex(sig or ""))
        return True
    except (BadSignatureError, ValueError):
        return False


def card(text_, color=PURPLE, title=None):
    e = {"description": text_, "color": color}
    if title:
        e["title"] = title
    return e


def reply(content=None, ephemeral=True, embeds=None, components=None, update=False, mentions=NO_PINGS, pings=None):
    """Every message is an embed (it wraps and stands apart); people to ping go in the plain text beside it."""
    d = {"allowed_mentions": mentions, "content": pings or ""}
    if content is not None and embeds is None:
        embeds = [card(content)]
    if embeds is not None:
        d["embeds"] = embeds
    if components is not None:
        d["components"] = components
    if ephemeral and not update:
        d["flags"] = EPHEMERAL
    return {"type": 7 if update else 4, "data": d}


def button(label, cid, style=1):
    return {"type": 2, "style": style, "label": label, "custom_id": cid}


def row(*b):
    return {"type": 1, "components": list(b)}


def _sign(*parts):
    from .auth import pepper
    return hmac.new(pepper().encode(), ":".join(map(str, parts)).encode(), hashlib.sha256).hexdigest()[:16]


def admin_name(db):
    c = cfg(db)
    p = db.one("SELECT discord_id, username FROM people WHERE id = ?", c.get("admin_person")) if c.get("admin_person") else None
    return f"<@{p['discord_id']}>" if p and p.get("discord_id") else (get_setting(db, "admin_discord") or "the admin")


def handle(db, it, ip=None):
    """One interaction (already signature-checked): the response Discord shows."""
    t = it.get("type")
    if t == 1:
        return {"type": 1}
    user = (it.get("member") or {}).get("user") or it.get("user") or {}
    uid = user.get("id")
    data = it.get("data") or {}
    if t == 2:
        name = data.get("name")
        if name == "stats":
            return stats(db, {o["name"]: o.get("value") for o in data.get("options") or []})
        if name == "invite":
            return invite(db, it, uid, data)
        if name == "scrim":
            return scrim_cmd(db, it, uid, data)
        if name == "discuss":
            return discuss_cmd(db, it, uid, data)
        if name == "destroy":
            return destroy_cmd(db, it, uid, data)
        if name == "token":
            me = db.one("SELECT id FROM people WHERE discord_id = ? AND deleted_at IS NULL", uid)
            if not me:
                return reply(text("not_verified", verify=f"<#{cfg(db).get('channels', {}).get('verify', '')}>"))
            return reply(text("token_confirm"), components=[row(button(text("yes"), f"tk:{me['id']}:{_sign('tk', me['id'], uid)}", 4),
                                                              button(text("no"), "tkno", 2))])
    if t == 4 and data.get("name") == "scrim":   # autocomplete: the scrims you're in
        q = next((o.get("value", "") for sub in data.get("options") or [] for o in sub.get("options") or [] if o.get("focused")), "")
        return {"type": 8, "data": {"choices": scrim_choices(db, it, uid, q)}}
    if t == 4 and data.get("name") == "discuss":   # autocomplete: the published packets you can see
        q = next((o.get("value", "") for o in data.get("options") or [] if o.get("focused")), "")
        return {"type": 8, "data": {"choices": discuss_choices(db, uid, q)}}
    if t == 4:   # autocomplete: schools
        q = next((o.get("value", "") for o in data.get("options") or [] if o.get("focused")), "")
        rows = db.all("SELECT name FROM schools WHERE active = 1 AND lower(name) LIKE ? ORDER BY name LIMIT 25", f"%{str(q).lower()}%")
        return {"type": 8, "data": {"choices": [{"name": r["name"], "value": r["name"]} for r in rows]}}
    if t == 3:
        cid = data.get("custom_id", "")
        if cid == "verify":
            linked = db.one("SELECT username FROM people WHERE discord_id = ? AND deleted_at IS NULL", uid)
            if linked:
                return reply(text("already", username=linked["username"]))
            return {"type": 9, "data": {"custom_id": "verify_modal", "title": text("verify_title"), "components": [row(
                {"type": 4, "custom_id": "code", "label": text("verify_label"), "style": 1, "min_length": 10, "max_length": 12, "required": True})]}}
        if cid.startswith("vy:"):
            _, pid, sig = cid.split(":")
            if sig != _sign("vy", pid, uid):
                return reply(text("bad_code"), update=True, components=[])
            return link(db, int(pid), uid, user.get("username", ""))
        if cid == "vn":
            return reply(text("not_you"), update=True, components=[])
        if cid.startswith("tk:"):
            _, pid, sig = cid.split(":")
            if sig != _sign("tk", pid, uid):
                return reply(text("token_cancel"), update=True, components=[])
            from . import auth
            return reply(text("token_new", code=auth.issue_code(db, int(pid))), update=True, components=[])
        if cid == "tkno":
            return reply(text("token_cancel"), update=True, components=[])
        if cid == "destroy_cancel":
            if not has_power(it, cfg(db)):
                return reply(text("power_only"))
            db.run("DELETE FROM channel_ends WHERE channel_id = ?", it.get("channel_id"))
            return reply(text("destroy_cancelled"), update=True, components=[])
        if cid.startswith("sj:"):
            return scrim_join(db, uid, int(cid[3:]))
        if cid.startswith("role:"):
            return toggle_subject(db, it, uid, cid[5:])
    if t == 5 and str(data.get("custom_id", "")).startswith("scrim_"):
        return scrim_submit(db, it, uid, data["custom_id"], data)
    if t == 5 and data.get("custom_id") == "verify_modal":
        code = ""
        for r in data.get("components") or []:
            for comp in r.get("components") or []:
                if comp.get("custom_id") == "code":
                    code = re.sub(r"\s+", "", str(comp.get("value") or ""))   # pasted with spaces: still fine
        return check_code(db, code, uid, ip)
    return reply("?")


def check_code(db, code, uid, ip):
    from . import auth
    if code.upper().startswith("JOIN"):
        return reply(text("join_code"))
    try:
        me = auth.identify(db, code, "discord:" + str(ip or uid))
    except ApiError as e:
        return reply(text("throttled" if e.code == "throttled" else "bad_code"))
    if me.admin or not me.id:
        return reply(text("bad_code"))
    other = db.one("SELECT username FROM people WHERE discord_id = ? AND id != ? AND deleted_at IS NULL", uid, me.id)
    if other:
        return reply(text("taken_discord", username=other["username"], admin=admin_name(db)))
    if me.p.get("discord_id") and me.p["discord_id"] != uid:
        return reply(text("taken_person", admin=admin_name(db)))
    who = me.username + (f" ({me.p['school_name']})" if me.p.get("school_name") else "")
    return reply(text("confirm", who=who), components=[row(button(text("yes"), f"vy:{me.id}:{_sign('vy', me.id, uid)}", 3),
                                                           button(text("no"), "vn", 2))])


def link(db, pid, uid, discord_username):
    p = person_row(db, pid)
    if not p or p["deleted_at"]:
        return reply(text("bad_code"), update=True, components=[])
    # their Discord name comes from their account (shown on the People tab; captains' in the PDF's "Report errors to ...")
    db.run("UPDATE people SET discord_id = ?, discord = ? WHERE id = ?", uid, discord_username, pid)
    try:
        sync_member(db, pid)
    except ApiError as e:
        print("discord: sync after verify", e.detail)
    return reply(text("done", username=p["username"]), update=True, components=[])


# ------------------------------------------------------------------ /stats
def us_date(d):
    """1/4/27 (no leading zeros)."""
    return f"{d.month}/{d.day}/{str(d.year)[2:]}"


def parse_day(v):
    """A date typed in a command: 1/4/27, 1/4/2027, 1/4 (this year) or 2027-01-04."""
    from datetime import date
    v = str(v or "").strip()
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", v)
    if m:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})(?:/(\d{2}|\d{4}))?", v)
    if m:
        y = int(m.group(3) or datetime.now().year)
        return date(y + 2000 if y < 100 else y, int(m.group(1)), int(m.group(2)))
    raise ValueError(v)


def stats(db, o):
    """Top writers in a timeframe (or between two dates), optionally one category or school; the dates always shown."""
    from .util import PT, SUBJECTS, window_bounds
    tf = o.get("timeframe") or "week"
    by_school = o.get("by") == "schools"
    n = max(1, min(25, int(o.get("count") or 10)))
    where, args = ["a.deleted_at IS NULL", "q.deleted_at IS NULL", "q.stem != ''"], []
    a = b = None
    try:
        if o.get("from") or o.get("to"):
            d1 = parse_day(o["from"]) if o.get("from") else parse_day("2026-09-01")
            d2 = parse_day(o["to"]) if o.get("to") else datetime.now(PT).date()
            a = datetime(d1.year, d1.month, d1.day, tzinfo=PT)
            b = datetime(d2.year, d2.month, d2.day, tzinfo=PT) + timedelta(days=1)
            tf = "dates"
        elif tf in ("week", "month", "season"):
            a, b = window_bounds({"season": "year"}.get(tf, tf))
    except ValueError:
        return reply(text("bad_dates"))
    if a:
        where += ["q.first_edited_at >= ?", "q.first_edited_at < ?"]
        args += [iso(a), iso(b)]
    if o.get("category") in SUBJECTS:
        where.append("q.subject = ?")
        args.append(o["category"])
    if o.get("school"):
        where.append("lower(s.name) = ?")
        args.append(str(o["school"]).lower())
    rows = db.all("SELECT a.username, s.name AS school, COUNT(*) AS n FROM questions q JOIN people a ON a.id = q.author_id "
                  "LEFT JOIN schools s ON s.id = a.school_id WHERE " + " AND ".join(where) +
                  " GROUP BY a.id ORDER BY n DESC, a.username LIMIT ?", *args, n)
    label = {"week": "This week", "month": "This month", "season": "This season", "all": "All time", "dates": "dates"}.get(tf, tf)
    span = f"{us_date(a.astimezone(PT))}–{us_date((b - timedelta(days=1)).astimezone(PT))}" if a else None
    title = (span if tf == "dates" else label + (f" ({span})" if span else "")) + \
        (f" · {o['category']}" if o.get("category") else "") + (f" · {o['school']}" if o.get("school") else "")
    if by_school:
        rows = db.all("SELECT s.name AS username, NULL AS school, COUNT(*) AS n FROM questions q JOIN people a ON a.id = q.author_id "
                      "JOIN schools s ON s.id = a.school_id WHERE " + " AND ".join(where) + " GROUP BY s.id ORDER BY n DESC, s.name LIMIT ?", *args, n)
    if not rows:
        return reply(ephemeral=False, embeds=[card(text("stats_empty"), PURPLE, title)])
    lines = [f"**{i + 1}.** {r['username']}" + (f" ({r['school']})" if r["school"] else "") + f" · {r['n']}" for i, r in enumerate(rows)]
    e = card("\n".join(lines), PURPLE, title)
    e["footer"] = {"text": text("stats_footer")}
    return reply(ephemeral=False, embeds=[e])


# ------------------------------------------------------------------ /scrim: temporary voice channels
# /scrim create opens a popup (schools, people, when, how long, open or invite only); each scrim gets a number
# ("scrim-17"), an embed in #scrims (with Join when it's open to anyone), and a voice channel of that name made up to 10
# minutes before it opens and deleted when it closes (a reminder a day in).  /scrim add and /scrim cancel (before it
# opens) are for anyone in it.
def label(text_, comp, desc=None):
    d = {"type": 18, "label": text_, "component": comp}
    if desc:
        d["description"] = desc
    return d


def modal_values(data):
    """A submitted popup's fields: {custom_id: value or [values]} (labels and older action rows alike)."""
    out = {}
    def walk(x):
        if isinstance(x, dict):
            if x.get("custom_id") and ("value" in x or "values" in x):
                out[x["custom_id"]] = x.get("values", x.get("value"))
            for v in x.values():
                walk(v)
        elif isinstance(x, list):
            for v in x:
                walk(v)
    walk(data.get("components") or [])
    return out


def school_select(db, cid="schools"):
    rows = db.all("SELECT id, name FROM schools WHERE active = 1 ORDER BY name LIMIT 25")
    return {"type": 3, "custom_id": cid, "min_values": 0, "max_values": max(1, len(rows)), "required": False,
            "options": [{"label": r["name"], "value": str(r["id"])} for r in rows]}


def scrim_modal(db, cid, title, full=True):
    comps = [label(text("scrim_schools"), school_select(db)),
             label(text("scrim_people"), {"type": 5, "custom_id": "users", "min_values": 0, "max_values": 25, "required": False})]
    if full:
        comps += [label(text("scrim_opens"), {"type": 4, "custom_id": "opens", "style": 1, "required": False, "max_length": 40,
                                              "placeholder": text("scrim_opens_hint")}),
                  label(text("scrim_hours"), {"type": 4, "custom_id": "hours", "style": 1, "required": False, "max_length": 3, "placeholder": "48"}),
                  label(text("scrim_access"), {"type": 3, "custom_id": "access", "min_values": 1, "max_values": 1, "options": [
                      {"label": text("scrim_closed"), "value": "closed", "default": True}, {"label": text("scrim_open_all"), "value": "open"}]})]
    return {"type": 9, "data": {"custom_id": cid, "title": title, "components": comps}}


def in_scrim(it, uid, r):
    roles = set((it.get("member") or {}).get("roles") or [])
    return uid == r["created_by"] or uid in json.loads(r["users"]) or bool(roles & set(json.loads(r["roles"])))


def scrim_cmd(db, it, uid, data):
    c = cfg(db)
    if not db.one("SELECT 1 FROM people WHERE discord_id = ? AND deleted_at IS NULL", uid):
        return reply(text("not_verified", verify=f"<#{(c.get('channels') or {}).get('verify', '')}>"))
    sub = (data.get("options") or [{}])[0]
    opts = {o["name"]: o.get("value") for o in sub.get("options") or []}
    if sub.get("name") == "create":
        return scrim_modal(db, "scrim_new", text("scrim_title_new"))
    r = db.one("SELECT * FROM scrims WHERE id = ? AND done = 0", int(opts.get("id") or 0))
    if not r:
        return reply(text("scrim_none"))
    if not in_scrim(it, uid, r):
        return reply(text("scrim_not_in"))
    if sub.get("name") == "add":
        return scrim_modal(db, f"scrim_add:{r['id']}", f"scrim-{r['id']}", full=False)
    if sub.get("name") == "cancel":
        if datetime.fromisoformat(r["opens_at"].replace("Z", "+00:00")) <= datetime.now(timezone.utc):
            return reply(text("scrim_started"))
        if r["channel_id"]:
            rest("DELETE", f"/channels/{r['channel_id']}", ok404=True)
        db.run("UPDATE scrims SET done = 1, cancelled = 1 WHERE id = ?", r["id"])
        scrim_embed(db, r["id"])
        return reply(text("scrim_cancelled", id=r["id"]))
    return reply("?")


def scrim_submit(db, it, uid, cid, data):
    from .util import PT  # noqa: F401
    v = modal_values(data)
    c = cfg(db)
    roles = []
    for sid in v.get("schools") or []:
        sc = db.one("SELECT id, name FROM schools WHERE id = ? AND active = 1", int(sid))
        if sc:
            roles.append(ensure_role(db, c, f"school:{sc['id']}", sc["name"]))
            c = cfg(db)
    users = [str(u) for u in v.get("users") or []]
    if cid == "scrim_new":
        try:
            opens = parse_when(v["opens"]) if (v.get("opens") or "").strip() else datetime.now(timezone.utc)
            hours = max(1, min(168, int(v.get("hours") or 48)))
        except ValueError:
            return reply(text("bad_time"))
        access = (v.get("access") or ["closed"])[0] if isinstance(v.get("access"), list) else (v.get("access") or "closed")
        sid = db.run("INSERT INTO scrims (created_by, name, roles, users, opens_at, closes_at, created_at, access) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                     uid, "", json.dumps(sorted(set(roles))), json.dumps(sorted(set(users + [uid]))), iso(opens),
                     iso(opens + timedelta(hours=hours)), iso(), access).rowid
        db.run("UPDATE scrims SET name = ? WHERE id = ?", f"scrim-{sid}", sid)
        if opens <= datetime.now(timezone.utc) + timedelta(minutes=10):
            open_scrim(db, sid)
        scrim_embed(db, sid)
        return reply(text("scrim_made", id=sid, channel=f"<#{(c.get('channels') or {}).get('scrims', '')}>"))
    r = db.one("SELECT * FROM scrims WHERE id = ? AND done = 0", int(cid.split(":")[1]))
    if not r or not in_scrim(it, uid, r):
        return reply(text("scrim_none"))
    allr = sorted(set(json.loads(r["roles"]) + roles))
    allu = sorted(set(json.loads(r["users"]) + users))
    db.run("UPDATE scrims SET roles = ?, users = ? WHERE id = ?", json.dumps(allr), json.dumps(allu), r["id"])
    if r["channel_id"]:
        for x in roles:
            rest("PUT", f"/channels/{r['channel_id']}/permissions/{x}", {"type": 0, "allow": SCRIM_ALLOW}, "Scrim")
        for x in users:
            rest("PUT", f"/channels/{r['channel_id']}/permissions/{x}", {"type": 1, "allow": SCRIM_ALLOW}, "Scrim")
    scrim_embed(db, r["id"])
    who = " ".join([f"<@&{x}>" for x in roles] + [f"<@{x}>" for x in users])
    return reply(text("scrim_added", id=r["id"], who=who or "–"))


def scrim_join(db, uid, sid):
    r = db.one("SELECT * FROM scrims WHERE id = ? AND done = 0", sid)
    if not r or r["access"] != "open":
        return reply(text("scrim_none"))
    users = sorted(set(json.loads(r["users"]) + [uid]))
    db.run("UPDATE scrims SET users = ? WHERE id = ?", json.dumps(users), sid)
    if r["channel_id"]:
        rest("PUT", f"/channels/{r['channel_id']}/permissions/{uid}", {"type": 1, "allow": SCRIM_ALLOW}, "Scrim join")
    scrim_embed(db, sid)
    return reply(text("scrim_joined", id=sid))


def scrim_embed(db, sid):
    """The scrim's embed in #scrims (made the first time, then edited): when, who, and Join if it's open to anyone."""
    c = cfg(db)
    ch = (c.get("channels") or {}).get("scrims")
    r = db.one("SELECT * FROM scrims WHERE id = ?", sid)
    if not ch or not r:
        return
    when = lambda x: datetime.fromisoformat(x.replace("Z", "+00:00"))
    desc = text("scrim_cancelled_embed" if r["cancelled"] else "scrim_ended" if r["done"] else "scrim_embed",
                opens=ts(when(r["opens_at"]), "F"), closes=ts(when(r["closes_at"]), "F"),
                schools=" ".join(f"<@&{x}>" for x in json.loads(r["roles"])) or "–",
                people=" ".join(f"<@{x}>" for x in json.loads(r["users"])) or "–",
                access=text("scrim_open_all" if r["access"] == "open" else "scrim_closed"),
                channel=f"<#{r['channel_id']}>" if r["channel_id"] else f"`scrim-{sid}`")
    body = {"embeds": [card(desc, PURPLE, f"scrim-{sid}")], "allowed_mentions": NO_PINGS,
            "components": [row(button(text("scrim_join"), f"sj:{sid}", 3))] if r["access"] == "open" and not r["done"] else []}
    if r["message_id"]:
        rest("PATCH", f"/channels/{ch}/messages/{r['message_id']}", body)
    else:
        m = rest("POST", f"/channels/{ch}/messages", body)
        db.run("UPDATE scrims SET message_id = ? WHERE id = ?", m["id"], sid)


def scrim_choices(db, it, uid, q):
    out = []
    for r in db.all("SELECT * FROM scrims WHERE done = 0 ORDER BY id DESC LIMIT 100"):
        if in_scrim(it, uid, r) and str(q) in str(r["id"]):
            out.append({"name": f"scrim-{r['id']}", "value": r["id"]})
    return out[:25]


def parse_when(v):
    """A time typed in /scrim, Pacific: "7pm", "7:30 PM", "1/5 7pm", "1/5/27 19:30", "2027-01-05 19:30"."""
    from .util import PT
    v = str(v).strip().lower().replace(".", "")
    m = re.fullmatch(r"(?:(\d{1,2}/\d{1,2}(?:/\d{2,4})?|\d{4}-\d{1,2}-\d{1,2})\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?", v)
    if not m:
        raise ValueError(v)
    day = parse_day(m.group(1)) if m.group(1) else datetime.now(PT).date()
    h, mi = int(m.group(2)), int(m.group(3) or 0)
    if m.group(4) == "pm" and h < 12:
        h += 12
    if m.group(4) == "am" and h == 12:
        h = 0
    if h > 23 or mi > 59:
        raise ValueError(v)
    return datetime(day.year, day.month, day.day, h, mi, tzinfo=PT).astimezone(timezone.utc)


SCRIM_ALLOW = str(VIEW | (1 << 20) | (1 << 21) | SEND | HISTORY)   # see, connect, speak, chat


def open_scrim(db, sid):
    c = cfg(db)
    r = db.one("SELECT * FROM scrims WHERE id = ?", sid)
    over = [{"id": c["guild"], "type": 0, "deny": str(VIEW)}, {"id": os.environ["DISCORD_APP_ID"], "type": 1, "allow": SCRIM_ALLOW}]
    over += [{"id": x, "type": 0, "allow": SCRIM_ALLOW} for x in json.loads(r["roles"])]
    over += [{"id": x, "type": 1, "allow": SCRIM_ALLOW} for x in json.loads(r["users"])]
    body = {"name": f"scrim-{sid}", "type": 2, "permission_overwrites": over}
    body["parent_id"] = category(db, c, "voice")
    ch = rest("POST", f"/guilds/{c['guild']}/channels", body, "Scrim")
    db.run("UPDATE scrims SET channel_id = ? WHERE id = ?", ch["id"], sid)
    when = datetime.fromisoformat(r["opens_at"].replace("Z", "+00:00"))
    rest("POST", f"/channels/{ch['id']}/messages", {"embeds": [card(text("scrim_open", opens=ts(when, "R"),
                                                                     closes=ts(datetime.fromisoformat(r["closes_at"].replace("Z", "+00:00")), "F")))],
                                                    "allowed_mentions": NO_PINGS})


def scrim_tick(db):
    """Every 10 minutes: make the voice channels of scrims opening in the next 10 minutes (never late), remind a day
    after opening, delete closed ones."""
    now = datetime.now(timezone.utc)
    when = lambda x: datetime.fromisoformat(x.replace("Z", "+00:00"))
    for r in db.all("SELECT * FROM scrims WHERE done = 0"):
        try:
            if not r["channel_id"]:
                if when(r["opens_at"]) <= now + timedelta(minutes=11):
                    open_scrim(db, r["id"])
                    scrim_embed(db, r["id"])
                continue
            if when(r["closes_at"]) <= now:
                rest("DELETE", f"/channels/{r['channel_id']}", ok404=True)
                db.run("UPDATE scrims SET done = 1 WHERE id = ?", r["id"])
                scrim_embed(db, r["id"])
            elif not r["reminded"] and when(r["closes_at"]) - when(r["opens_at"]) > timedelta(hours=24) and now - when(r["opens_at"]) >= timedelta(hours=24):
                rest("POST", f"/channels/{r['channel_id']}/messages", {"embeds": [card(text("scrim_reminder", closes=ts(when(r["closes_at"]))))],
                                                                       "allowed_mentions": NO_PINGS})
                db.run("UPDATE scrims SET reminded = 1 WHERE id = ?", r["id"])
        except ApiError as e:
            print("scrim", r["id"], e.detail)


# ------------------------------------------------------------------ /destroy
def has_power(it, c):
    """The power or admin role, or the server's Administrator permission."""
    m = it.get("member") or {}
    roles = c.get("roles") or {}
    return bool({roles.get("power"), roles.get("admin")} & set(m.get("roles") or [])) or bool(int(m.get("permissions") or 0) & ADMINISTRATOR)


def parse_end(v, now=None):
    """When a channel ends: a time as in /scrim, or how long from now ("30m", "2h", "3d"); rounded up to a ten-minute
    mark, when the cron runs."""
    now = now or datetime.now(timezone.utc)
    m = re.fullmatch(r"(?:in\s+)?(\d{1,4})\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)", str(v).strip().lower())
    when = now + timedelta(**{{"m": "minutes", "h": "hours", "d": "days"}[m.group(2)[0]]: int(m.group(1))}) if m else parse_when(v)
    if when <= now or when > now + timedelta(days=366):
        raise ValueError(v)
    return datetime.fromtimestamp(-(-when.timestamp() // 600) * 600, timezone.utc)


def destroy_cmd(db, it, uid, data):
    """/destroy time (power only): this channel is deleted then; the reply everyone sees says so, with a Cancel button."""
    c = cfg(db)
    if not has_power(it, c):
        return reply(text("power_only"))
    ch = str(it.get("channel_id") or "")
    if ch in {str(x) for x in (c.get("channels") or {}).values()}:   # #verify, #roundshare, ...: the bot needs them
        return reply(text("destroy_needed"))
    have = db.one("SELECT ends_at FROM channel_ends WHERE channel_id = ?", ch)
    if have:
        return reply(text("destroy_already", when=ts(datetime.fromisoformat(have["ends_at"].replace("Z", "+00:00")), "F")))
    try:
        when = parse_end(next((o.get("value") for o in data.get("options") or [] if o["name"] == "time"), ""))
    except (ValueError, OverflowError):
        return reply(text("bad_end"))
    db.run("INSERT INTO channel_ends (channel_id, ends_at, set_by) VALUES (?, ?, ?)", ch, iso(when), uid)
    return reply(text("destroy_set", when=ts(when, "F"), left=ts(when, "R")), ephemeral=False,
                 components=[row(button(text("destroy_cancel"), "destroy_cancel", 4))])


def destroy_tick(db):
    for r in db.all("SELECT channel_id FROM channel_ends WHERE ends_at <= ?", iso()):
        try:
            rest("DELETE", f"/channels/{r['channel_id']}", reason="/destroy", ok404=True)
        except ApiError as e:
            print("destroy", r["channel_id"], e.detail)
            continue
        db.many([("DELETE FROM channel_ends WHERE channel_id = ?", (r["channel_id"],)),
                 ("DELETE FROM packet_channels WHERE channel_id = ?", (r["channel_id"],))])


# ------------------------------------------------------------------ the admin role
def set_admin(db, pid):
    """The admin dashboard's admin: the only member with the server's "admin" role."""
    c = cfg(db)
    role = (c.get("roles") or {}).get("admin")
    if not c.get("guild") or not role:
        return
    p = db.one("SELECT discord_id FROM people WHERE id = ?", pid)
    for m in rest("GET", f"/guilds/{c['guild']}/members?limit=1000"):
        if role in m["roles"] and (not p or m["user"]["id"] != p["discord_id"]):
            rest("DELETE", f"/guilds/{c['guild']}/members/{m['user']['id']}/roles/{role}", reason="Admin changed")
    if p and p.get("discord_id"):
        rest("PUT", f"/guilds/{c['guild']}/members/{p['discord_id']}/roles/{role}", reason="Admin changed")


# ------------------------------------------------------------------ packet channels
def packet_link(pid):
    return f"{SITE}#/read/{pid}"


def packet_title(p):
    """The packet's name, with its school after names that don't say it."""
    return p["name"] if p["school_name"].lower() in p["name"].lower() else f"{p['name']} ({p['school_name']})"


def packet_topic(p):
    """The channel's description (Discord links only plain addresses there, no masked links)."""
    return f"{packet_title(p)} · {packet_link(p['id'])}"[:1024]


def welcome_card(p):
    link = packet_link(p["id"])
    return card(text("channel_welcome", link=f"[{link.removeprefix('https://')}]({link})"), title=text("channel_title", packet=packet_title(p))[:256])


def discussion_access(db, c, p, *uids):
    """Who sees a packet's channel: nobody by default, the bot, the captains of the school that wrote it (by role, so new
    captains too), and the people who asked to join or were invited.  Everyone else has to opt in."""
    see = str(VIEW | SEND | HISTORY)
    over = [{"id": c["guild"], "type": 0, "deny": str(VIEW)}, {"id": os.environ["DISCORD_APP_ID"], "type": 1, "allow": see}]
    if p["school_id"]:
        over.append({"id": ensure_role(db, c, f"capt:{p['school_id']}", f"{p['school_name']} captains", mentionable=True), "type": 0, "allow": see})
    return over + [{"id": u, "type": 1, "allow": see} for u in dict.fromkeys(uids) if u]


def channel_url(c, cid):
    return f"https://discord.com/channels/{c['guild']}/{cid}"


def discuss(db, p, me):
    """The packet's discussion channel (made the first time), with this person in it: its address."""
    from .exporter import packet_slug
    c = cfg(db)
    if not c.get("guild"):
        raise ApiError(409, "no_discord")
    if not me.p.get("discord_id"):
        return {"need_link": True, "invite": INVITE}
    row_ = db.one("SELECT channel_id FROM packet_channels WHERE packet_id = ?", p["id"])
    cid = row_["channel_id"] if row_ else None
    if cid and not rest("GET", f"/channels/{cid}", ok404=True):
        db.run("DELETE FROM packet_channels WHERE packet_id = ?", p["id"])
        cid = None
    if not cid:
        g = c["guild"]
        body = {"name": packet_slug(p)[:95], "type": 0, "permission_overwrites": discussion_access(db, c, p, me.p["discord_id"]),
                "topic": packet_topic(p), "parent_id": category(db, c, "packets")}
        ch = rest("POST", f"/guilds/{g}/channels", body, "Packet discussion")
        cid = ch["id"]
        db.run("INSERT OR REPLACE INTO packet_channels (packet_id, channel_id, created_at) VALUES (?, ?, ?)", p["id"], cid, iso())
        rest("POST", f"/channels/{cid}/messages", {"embeds": [welcome_card(p)], "allowed_mentions": NO_PINGS, "flags": SILENT})
    else:
        rest("PUT", f"/channels/{cid}/permissions/{me.p['discord_id']}", {"type": 1, "allow": str(VIEW | SEND | HISTORY)}, "Joined discussion")
    cat = None
    if (c.get("categories") or {}).get("packets"):
        cat = (rest("GET", f"/channels/{c['categories']['packets']}", ok404=True) or {}).get("name")
    ch = rest("GET", f"/channels/{cid}", ok404=True) or {}
    return {"url": channel_url(c, cid), "channel": cid, "name": ch.get("name"), "category": cat, "created": not row_}


def as_me(db, uid):
    """The linked person behind a Discord account, as the site's permissions see them (with their groups)."""
    from . import auth
    p = db.one("SELECT p.*, s.name AS school_name, s.active AS school_active, s.level AS school_level FROM people p "
               "LEFT JOIN schools s ON s.id = p.school_id WHERE p.discord_id = ? AND p.deleted_at IS NULL", uid)
    if not p:
        return None
    p = dict(p)
    # groups they were added to, their school's Captains group, and the all-captains group (as auth.identify loads them)
    p["groups"] = {r["g"] for r in db.all("SELECT group_id AS g FROM group_members WHERE person_id = ?", p["id"])}
    if p["role"] == "captain" and p["school_id"]:
        p["groups"] |= {r["id"] for r in db.all("SELECT id FROM people_groups WHERE kind = 'allcaptains' OR (kind = 'captains' AND school_id = ?)", p["school_id"])}
    return auth.Me(p)


def discuss_choices(db, uid, q):
    """Newest first; the school goes after names that don't say it."""
    from .access import Perms
    me = as_me(db, uid)
    if not me:
        return []
    ps = [p for p in Perms(db, me).visible_packets() if p["published_at"]]
    ps.sort(key=lambda p: p["published_at"], reverse=True)
    out = []
    for p in ps:
        n = packet_title(p)
        if str(q).lower().strip() in n.lower():
            out.append({"name": n[:100], "value": str(p["id"])})
    return out[:25]


def discuss_cmd(db, it, uid, data):
    """/discuss packet: the same as the site's Discord button.  Making a channel can outlast Discord's 3 seconds, so the
    answer comes after a "thinking" reply."""
    me = as_me(db, uid)
    if not me:
        return reply(text("not_verified", verify=f"<#{(cfg(db).get('channels') or {}).get('verify', '')}>"))
    want = str(next((o.get("value") for o in data.get("options") or [] if o["name"] == "packet"), ""))
    threading.Thread(target=_quiet, args=(discuss_answer, db, it.get("token"), me, want), daemon=True).start()
    return {"type": 5, "data": {"flags": EPHEMERAL}}


def discuss_answer(db, token, me, want):
    from .access import Perms
    try:
        # a choice sends the packet's ID; a name typed without choosing one counts if it fits exactly one packet
        if not want.isdigit():
            hits = discuss_choices(db, me.p["discord_id"], want)
            want = hits[0]["value"] if len(hits) == 1 else "0"
        perms = Perms(db, me)
        p = perms.packet(int(want))
        if not p["published_at"]:
            raise ApiError(404, "no_packet")
        r = discuss(db, p, me)
        say = text("discuss_made" if r["created"] else "discuss_exists", channel=f"<#{r['channel']}>", packet=p["name"])
    except ApiError as e:
        say = text("discuss_none" if e.code in ("no_packet", "no_access") else "discuss_failed")
    rest("PATCH", f"/webhooks/{os.environ['DISCORD_APP_ID']}/{token}/messages/@original", {"embeds": [card(say)], "allowed_mentions": NO_PINGS})


def invite(db, it, uid, data):
    from .access import Perms
    c = cfg(db)
    ch = db.one("SELECT packet_id FROM packet_channels WHERE channel_id = ?", it.get("channel_id"))
    if not ch:
        return reply(text("invite_not_channel"))
    opts = {o["name"]: o.get("value") for o in data.get("options") or []}
    target = str(opts.get("user") or "")
    mention = f"<@{target}>"
    inviter = db.one("SELECT p.*, s.name AS school_name FROM people p LEFT JOIN schools s ON s.id = p.school_id "
                     "WHERE p.discord_id = ? AND p.deleted_at IS NULL", uid)
    if not inviter:
        return reply(text("not_verified", verify=f"<#{(c.get('channels') or {}).get('verify', '')}>"))
    person = as_me(db, target)
    if not person:
        return reply(text("invite_unlinked", user=mention))
    try:
        Perms(db, person).packet(ch["packet_id"])
        sees = True
    except ApiError:
        sees = False
    gave = False
    if not sees:
        if inviter["role"] != "captain" or not opts.get("give_access"):
            return reply(text("invite_no_access", user=mention))
        db.run("INSERT INTO packet_audience (packet_id, school_id, person_id, group_id) VALUES (?, NULL, ?, NULL)", ch["packet_id"], person.id)
        gave = True
    rest("PUT", f"/channels/{it['channel_id']}/permissions/{target}", {"type": 1, "allow": str(VIEW | SEND | HISTORY)}, "Invited")
    return reply(text("invite_done_access" if gave else "invite_done", user=mention), ephemeral=False, mentions={"users": [target]}, pings=mention)


# ------------------------------------------------------------------ the roundshare tracker and reminders (the evening cron)
def school_packets(db, d):
    """Each active school with its official packets published for date d (name detail and id)."""
    rows = db.all("SELECT s.id, s.name FROM schools s WHERE s.active = 1 ORDER BY s.name")
    pk = db.all("SELECT id, school_id, name_detail FROM packets WHERE official = 1 AND published_at IS NOT NULL AND official_date = ? "
                "ORDER BY name_detail", d)
    out = []
    for r in rows:
        out.append({**dict(r), "packets": [dict(x) for x in pk if x["school_id"] == r["id"]]})
    return out


def school_line(s):
    """✅ [University](web version), ✅ Wayzata ([A](…), [B](…), [(no name)](…)), or ❌ Arcadia."""
    ps = s["packets"]
    if not ps:
        return f"❌ {s['name']}"
    if len(ps) == 1 and not ps[0]["name_detail"]:
        return f"✅ [{s['name']}]({packet_link(ps[0]['id'])})"
    return f"✅ {s['name']} (" + ", ".join(f"[{p['name_detail'] or '(no name)'}]({packet_link(p['id'])})" for p in ps) + ")"


def summary_body(db, d):
    from . import official
    y, m, dd = d.split("-")
    lines = [school_line(s) for s in school_packets(db, d)]
    return {"embeds": [{"title": text("summary_title", number=official.number(db, d), date=f"{int(m)}/{int(dd)}/{y[2:]}"),
                        "url": SITE + "#/packets", "description": "\n".join(lines) or "–", "color": GREEN}],
            "allowed_mentions": NO_PINGS}


def post_summary(db, d):
    """The tracker for roundshare d: every school, ✅ with links to what it published or ❌; edited as schools publish."""
    c = cfg(db)
    ch = (c.get("channels") or {}).get("roundshare")
    if not ch:
        return
    m = rest("POST", f"/channels/{ch}/messages", summary_body(db, d))
    c.setdefault("summaries", {})[d] = m["id"]
    save_cfg(db, c)


def ping_body(db, d, reply_to=None):
    """The reminder: a reply to the tracker pinging the captains role of each school still missing (no embed)."""
    c = cfg(db)
    roles = []
    for s in school_packets(db, d):
        if not s["packets"]:
            r = (c.get("roles") or {}).get(f"capt:{s['id']}")
            if r:
                roles.append(r)
    if not roles:
        return None
    body = {"content": " ".join(f"<@&{r}>" for r in roles), "allowed_mentions": {"roles": roles}}
    if reply_to:
        body["message_reference"] = {"message_id": reply_to, "fail_if_not_exists": False}
    return body


def post_ping(db, d):
    c = cfg(db)
    ch = (c.get("channels") or {}).get("roundshare")
    if not ch or (c.get("pings") or {}).get(d):
        return
    if not (c.get("summaries") or {}).get(d):
        post_summary(db, d)
        c = cfg(db)
    body = ping_body(db, d, (c.get("summaries") or {}).get(d))
    if not body:
        return
    m = rest("POST", f"/channels/{ch}/messages", body)
    c.setdefault("pings", {})[d] = m["id"]
    save_cfg(db, c)


def refresh_ping(db, d=None):
    """After a publish, a new school or a renamed packet: the tracker shows it, and the reminder pings only those still
    missing (and goes away when nobody is left)."""
    c = cfg(db)
    ch = (c.get("channels") or {}).get("roundshare")
    if not ch:
        return
    for date_, mid in list((c.get("summaries") or {}).items()):
        if d and date_ != d:
            continue
        try:
            rest("PATCH", f"/channels/{ch}/messages/{mid}", summary_body(db, date_))
        except ApiError:
            pass
    for date_, mid in list((c.get("pings") or {}).items()):
        if d and date_ != d:
            continue
        body = ping_body(db, date_)
        if body:
            rest("PATCH", f"/channels/{ch}/messages/{mid}", {"content": body["content"], "allowed_mentions": {"roles": []}})
        else:
            rest("DELETE", f"/channels/{ch}/messages/{mid}", ok404=True)
            c["pings"].pop(date_, None)
            save_cfg(db, c)


def refresh_soon(db, d=None):
    if enabled():
        threading.Thread(target=_quiet, args=(refresh_ping, db, d), daemon=True).start()


def evening(db, today=None):
    """6 PM Pacific, every day: the day after a due date, the tracker for the next roundshare; two days before a due date,
    the reminder (a reply to the tracker pinging the captains still missing); and tidying the packet channels."""
    from . import official
    c = cfg(db)
    if not c.get("guild"):
        return "no server"
    today = today or official.today_pt()
    done = []
    nxt = official.next_date(db, today)
    if official.valid(db, today - timedelta(days=1)) and not (c.get("summaries") or {}).get(nxt.isoformat()):
        _quiet(post_summary, db, nxt.isoformat())   # a deleted #roundshare must not stop the rest
        done.append("tracker")
    if (nxt - today).days == 2:
        _quiet(post_ping, db, nxt.isoformat())
        done.append("ping")
    c = cfg(db)
    for date_ in [x for x in (c.get("pings") or {}) if x < today.isoformat()]:   # past due: the reminder stays as it was
        c["pings"].pop(date_, None)
    for date_ in [x for x in (c.get("summaries") or {}) if x < (today - timedelta(days=30)).isoformat()]:
        c["summaries"].pop(date_, None)
    save_cfg(db, c)
    done.append(tidy(db, today))
    return ", ".join(done)


def tidy(db, today):
    from . import official
    now = datetime.now(timezone.utc)
    season = official.season_of(db, today) or official.seasons(db)[-1]
    end = datetime.combine(season["end"], datetime.min.time(), timezone.utc) + timedelta(days=1)
    season_over = now >= end and today < season["next"]
    n = 0
    for r in db.all("SELECT * FROM packet_channels"):
        ch = rest("GET", f"/channels/{r['channel_id']}", ok404=True)
        if not ch:
            db.run("DELETE FROM packet_channels WHERE packet_id = ?", r["packet_id"])
            continue
        last = snow_time(ch["last_message_id"]) if ch.get("last_message_id") else snow_time(ch["id"])
        if season_over:
            gone = end + timedelta(days=30)
            if now >= gone:
                rest("DELETE", f"/channels/{r['channel_id']}", ok404=True)
                db.run("DELETE FROM packet_channels WHERE packet_id = ?", r["packet_id"])
                n += 1
            elif not r.get("season_warned"):
                rest("POST", f"/channels/{r['channel_id']}/messages", {"embeds": [card(text("season_warning", when=ts(gone, "F")))], "allowed_mentions": NO_PINGS})
                db.run("UPDATE packet_channels SET season_warned = 1 WHERE packet_id = ?", r["packet_id"])
            continue
        if r.get("warned_msg"):
            if ch.get("last_message_id") and ch["last_message_id"] != r["warned_msg"]:
                db.run("UPDATE packet_channels SET warned_msg = NULL, warned_at = NULL WHERE packet_id = ?", r["packet_id"])   # talked again
            elif now - datetime.fromisoformat(r["warned_at"].replace("Z", "+00:00")) >= timedelta(days=30):
                rest("DELETE", f"/channels/{r['channel_id']}", ok404=True)
                db.run("DELETE FROM packet_channels WHERE packet_id = ?", r["packet_id"])
                n += 1
        elif now - last >= timedelta(days=30):
            m = rest("POST", f"/channels/{r['channel_id']}/messages", {"embeds": [card(text("idle_warning", when=ts(now + timedelta(days=30), "F")))],
                                                                         "allowed_mentions": NO_PINGS})
            db.run("UPDATE packet_channels SET warned_msg = ?, warned_at = ? WHERE packet_id = ?", m["id"], iso(), r["packet_id"])
    return f"{n} channels deleted"


# ------------------------------------------------------------------ errors to #admin
_last_alert = {}


def alert(db, what):
    """Something serious (a crash): posted in #admin, pinging the admin; the same message at most once in 10 minutes."""
    if not enabled():
        return
    key = what[:80]
    if time.time() - _last_alert.get(key, 0) < 600:
        return
    _last_alert[key] = time.time()

    def go():
        c = cfg(db)
        ch = (c.get("channels") or {}).get("admin")
        if not ch:
            return
        who = admin_name(db)
        ids = re.findall(r"<@(\d+)>", who)
        rest("POST", f"/channels/{ch}/messages", {"content": who if ids else "", "embeds": [card(text("error_alert", what=what[:1500]), 0xB42318)],
                                                  "allowed_mentions": {"users": ids}})
    threading.Thread(target=_quiet, args=(lambda: go(),), daemon=True).start()


# ------------------------------------------------------------------ slash commands and one-time setup
COMMANDS = [
    {"name": "stats", "description": "Top question writers", "options": [
        {"type": 3, "name": "timeframe", "description": "When", "choices": [{"name": n, "value": v} for n, v in
                                                                              [("week", "week"), ("month", "month"), ("season", "season"), ("all", "all")]]},
        {"type": 4, "name": "count", "description": "How many people (1-25)", "min_value": 1, "max_value": 25},
        {"type": 3, "name": "category", "description": "Only this category", "choices": [{"name": n, "value": v} for n, v in
                                                                                         [("biology", "Biology"), ("chemistry", "Chemistry"), ("ess", "Earth and Space"), ("physics", "Physics"), ("math", "Mathematics"), ("energy", "Energy")]]},
        {"type": 3, "name": "school", "description": "Only this school", "autocomplete": True},
        {"type": 3, "name": "from", "description": "From this date (e.g., 1/4/27)"},
        {"type": 3, "name": "to", "description": "Through this date (e.g., 1/18/27)"},
        {"type": 3, "name": "by", "description": "People or schools", "choices": [{"name": "people", "value": "people"}, {"name": "schools", "value": "schools"}]}]},
    {"name": "scrim", "description": "Temporary voice channels for scrimmages", "options": [
        {"type": 1, "name": "create", "description": "Make a scrim (a popup asks for schools, people, and when)"},
        {"type": 1, "name": "add", "description": "Add schools or people to a scrim you're in", "options": [
            {"type": 4, "name": "id", "description": "The scrim's number", "required": True, "autocomplete": True}]},
        {"type": 1, "name": "cancel", "description": "Cancel a scrim you're in (before it opens)", "options": [
            {"type": 4, "name": "id", "description": "The scrim's number", "required": True, "autocomplete": True}]}]},
    {"name": "invite", "description": "Add someone to this packet's discussion channel", "options": [
        {"type": 6, "name": "user", "description": "Who", "required": True},
        {"type": 5, "name": "give_access", "description": "Captains can also give view access to the published packet"}]},
    {"name": "discuss", "description": "Open a published packet's discussion channel", "options": [
        {"type": 3, "name": "packet", "description": "Which packet", "required": True, "autocomplete": True}]},
    {"name": "destroy", "description": "Delete this channel at a set time (power only)", "default_member_permissions": str(MANAGE_CHANNELS), "options": [
        {"type": 3, "name": "time", "description": "e.g., 7pm, 1/5 7:30pm (Pacific), 30m, or 2h (rounded up to ten minutes)", "required": True}]},
    {"name": "token", "description": "Your website login token", "options": [
        {"type": 1, "name": "reset", "description": "Get a new login token (the old one stops working)"}]},
]


def register_commands(guild):
    app_id = os.environ["DISCORD_APP_ID"]
    return rest("PUT", f"/applications/{app_id}/guilds/{guild}/commands", COMMANDS)


def post_verify_message(db):
    c = cfg(db)
    ch = c["channels"]["verify"]
    body = {"embeds": [card(text("verify_message"))], "components": [row(button(text("verify_button"), "verify", 3))], "allowed_mentions": NO_PINGS}
    if c.get("verify_msg") and rest("PATCH", f"/channels/{ch}/messages/{c['verify_msg']}", body, ok404=True):   # edited in place
        return c["verify_msg"]
    m = rest("POST", f"/channels/{ch}/messages", body)
    c["verify_msg"] = m["id"]
    save_cfg(db, c)
    return m["id"]


SUBJECT_ROLES = [("biology", 0), ("chemistry", 0), ("ess", 0), ("math", 0), ("physics", 0), ("energy", 0)]   # no colors (below verified they never show); channels in SUBJECTS


def subjects_message(db, ch):
    """The roles message: a button per subject (energy on a line of its own); a click adds or removes that role (and so
    its channel).  Posted once, then edited."""
    c = cfg(db)
    btns = [{"type": 2, "style": 2, "label": n, "custom_id": f"role:{n}"} for n, _ in SUBJECT_ROLES]
    body = {"embeds": [card(text("roles_message"))], "components": [row(*btns[:5]), row(*btns[5:])], "allowed_mentions": NO_PINGS}
    if c.get("roles_msg") and rest("PATCH", f"/channels/{ch}/messages/{c['roles_msg']}", body, ok404=True):
        return
    c["roles_msg"] = rest("POST", f"/channels/{ch}/messages", body)["id"]
    save_cfg(db, c)


def toggle_subject(db, it, uid, name):
    c = cfg(db)
    rid = (c.get("roles") or {}).get(f"subject:{name}")
    if not rid:
        return reply("?")
    has = rid in ((it.get("member") or {}).get("roles") or [])
    rest("DELETE" if has else "PUT", f"/guilds/{c['guild']}/members/{uid}/roles/{rid}", reason="Subject role")
    return reply(text("role_removed" if has else "role_added", role=name))


def guild_channels(db):
    c = cfg(db)
    if not c.get("guild"):
        return []
    return [{"id": x["id"], "name": x["name"], "type": x["type"]} for x in rest("GET", f"/guilds/{c['guild']}/channels") if x["type"] in (0, 4)]
