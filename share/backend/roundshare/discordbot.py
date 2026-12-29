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


def ensure_role(db, c, key, name):
    """A role the bot manages (school, grade, verified, captain), made the first time it is needed."""
    roles = c.setdefault("roles", {})
    if roles.get(key):
        return roles[key]
    r = rest("POST", f"/guilds/{c['guild']}/roles", {"name": name.lower(), "mentionable": False, "hoist": False}, "Roundshare role")
    roles[key] = r["id"]
    save_cfg(db, c)
    return r["id"]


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
    managed = {v for k, v in (c.get("roles") or {}).items() if k not in ("admin", "power")}
    want = set()
    if not p["deleted_at"]:
        want.add(ensure_role(db, c, "verified", "verified"))
        if p["role"] == "captain" and p["school_id"]:
            want.add(ensure_role(db, c, "captain", "captain"))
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
            return scrim(db, it, uid, data)
        if name == "token":
            me = db.one("SELECT id FROM people WHERE discord_id = ? AND deleted_at IS NULL", uid)
            if not me:
                return reply(text("not_verified", verify=f"<#{cfg(db).get('channels', {}).get('verify', '')}>"))
            return reply(text("token_confirm"), components=[row(button(text("yes"), f"tk:{me['id']}:{_sign('tk', me['id'], uid)}", 4),
                                                              button(text("no"), "tkno", 2))])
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
                {"type": 4, "custom_id": "code", "label": text("verify_label"), "style": 1, "min_length": 10, "max_length": 10, "required": True})]}}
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
    if t == 5 and data.get("custom_id") == "verify_modal":
        code = ""
        for r in data.get("components") or []:
            for comp in r.get("components") or []:
                if comp.get("custom_id") == "code":
                    code = str(comp.get("value") or "").strip()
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
    # a captain's Discord name comes from their account (the PDF's "Report errors to ... on Discord")
    db.run("UPDATE people SET discord_id = ?" + (", discord = ?" if p["role"] == "captain" else "") + " WHERE id = ?",
           *([uid, discord_username, pid] if p["role"] == "captain" else [uid, pid]))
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
    label = {"week": "this week", "month": "this month", "season": "this season", "all": "all time", "dates": "dates"}.get(tf, tf)
    span = f"{us_date(a.astimezone(PT))}–{us_date((b - timedelta(days=1)).astimezone(PT))}" if a else None
    title = text("stats_title", timeframe=label if tf != "dates" else span) + (f" ({span})" if span and tf != "dates" else "") + \
        (f" · {o['category']}" if o.get("category") else "") + (f" · {o['school']}" if o.get("school") else "")
    if not rows:
        return reply(ephemeral=False, embeds=[card(text("stats_empty"), PURPLE, title)])
    lines = [f"**{i + 1}.** {r['username']}" + (f" ({r['school']})" if r["school"] else "") + f" · {r['n']}" for i, r in enumerate(rows)]
    e = card("\n".join(lines), PURPLE, title)
    e["footer"] = {"text": text("stats_footer")}
    return reply(ephemeral=False, embeds=[e])


# ------------------------------------------------------------------ /scrim: temporary voice channels
def scrim(db, it, uid, data):
    """A voice channel for a scrimmage: only the chosen schools and people (and whoever asked) can join; it opens at a
    time (now by default) and is deleted after some hours (48 by default; a reminder after 24)."""
    from .util import PT
    c = cfg(db)
    me = db.one("SELECT username FROM people WHERE discord_id = ? AND deleted_at IS NULL", uid)
    if not me:
        return reply(text("not_verified", verify=f"<#{(c.get('channels') or {}).get('verify', '')}>"))
    o = {x["name"]: x.get("value") for x in data.get("options") or []}
    schools = [str(o[k]) for k in ("school", "school2", "school3") if o.get(k)]
    users = [str(o[k]) for k in ("user", "user2", "user3", "user4", "user5") if o.get(k)]
    hours = max(1, min(168, int(o.get("hours") or 48)))
    try:
        opens = parse_when(o.get("opens")) if o.get("opens") else datetime.now(timezone.utc)
    except ValueError:
        return reply(text("bad_time"))
    roles = []
    for name in schools:
        sc = db.one("SELECT id, name FROM schools WHERE lower(name) = ? AND active = 1", name.lower())
        if not sc:
            return reply(text("bad_school", school=name))
        roles.append(ensure_role(db, c, f"school:{sc['id']}", sc["name"]))
        c = cfg(db)
    closes = opens + timedelta(hours=hours)
    sid = db.run("INSERT INTO scrims (created_by, name, roles, users, opens_at, closes_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                 uid, "scrim-" + "-".join([me["username"]] + [re.sub(r"[^a-z0-9]+", "-", x.lower()) for x in schools])[:90],
                 json.dumps(roles), json.dumps(sorted(set(users + [uid]))), iso(opens), iso(closes), iso()).rowid
    if opens <= datetime.now(timezone.utc) + timedelta(minutes=1):
        open_scrim(db, sid)
    who = " ".join([f"<@&{r}>" for r in roles] + [f"<@{u}>" for u in users])
    return reply(text("scrim_made", opens=ts(opens, "F"), closes=ts(closes, "F"), who=who or "–"), ephemeral=False,
                 mentions={"users": users, "roles": roles}, pings=who or None)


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


def open_scrim(db, sid):
    c = cfg(db)
    r = db.one("SELECT * FROM scrims WHERE id = ?", sid)
    CONNECT, SPEAK = 1 << 20, 1 << 21
    allow = str(VIEW | CONNECT | SPEAK | SEND | HISTORY)
    over = [{"id": c["guild"], "type": 0, "deny": str(VIEW)}, {"id": os.environ["DISCORD_APP_ID"], "type": 1, "allow": allow}]
    over += [{"id": x, "type": 0, "allow": allow} for x in json.loads(r["roles"])]
    over += [{"id": x, "type": 1, "allow": allow} for x in json.loads(r["users"])]
    body = {"name": r["name"], "type": 2, "permission_overwrites": over}
    if (c.get("categories") or {}).get("voice"):
        body["parent_id"] = c["categories"]["voice"]
    ch = rest("POST", f"/guilds/{c['guild']}/channels", body, "Scrim")
    db.run("UPDATE scrims SET channel_id = ? WHERE id = ?", ch["id"], sid)
    rest("POST", f"/channels/{ch['id']}/messages", {"embeds": [card(text("scrim_open", closes=ts(datetime.fromisoformat(r["closes_at"].replace("Z", "+00:00")), "F")))],
                                                    "allowed_mentions": NO_PINGS})


def scrim_tick(db):
    """Every 10 minutes: open scrims whose time has come, remind a day after opening, delete closed ones."""
    now = datetime.now(timezone.utc)
    when = lambda x: datetime.fromisoformat(x.replace("Z", "+00:00"))
    for r in db.all("SELECT * FROM scrims WHERE done = 0"):
        try:
            if not r["channel_id"]:
                if when(r["opens_at"]) <= now + timedelta(minutes=5):
                    open_scrim(db, r["id"])
                continue
            if when(r["closes_at"]) <= now:
                rest("DELETE", f"/channels/{r['channel_id']}", ok404=True)
                db.run("UPDATE scrims SET done = 1 WHERE id = ?", r["id"])
            elif not r["reminded"] and when(r["closes_at"]) - when(r["opens_at"]) > timedelta(hours=24) and now - when(r["opens_at"]) >= timedelta(hours=24):
                rest("POST", f"/channels/{r['channel_id']}/messages", {"embeds": [card(text("scrim_reminder", closes=ts(when(r["closes_at"]))))],
                                                                       "allowed_mentions": NO_PINGS})
                db.run("UPDATE scrims SET reminded = 1 WHERE id = ?", r["id"])
        except ApiError as e:
            print("scrim", r["id"], e.detail)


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


def channel_url(c, cid):
    return f"https://discord.com/channels/{c['guild']}/{cid}"


def discuss(db, perms, p, me):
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
        # hidden from everyone but the bot itself (it posts there and lets people in), captains and the packet's people
        over = [{"id": g, "type": 0, "deny": str(VIEW)}, {"id": os.environ["DISCORD_APP_ID"], "type": 1, "allow": str(VIEW | SEND | HISTORY)}]
        if (c.get("roles") or {}).get("captain"):
            over.append({"id": c["roles"]["captain"], "type": 0, "allow": str(VIEW | SEND | HISTORY)})
        # everyone who can edit it (linked to Discord), and the person asking
        ids = {r["discord_id"] for r in editors_linked(db, perms, p)} | {me.p["discord_id"]}
        over += [{"id": i, "type": 1, "allow": str(VIEW | SEND | HISTORY)} for i in ids if i]
        body = {"name": packet_slug(p)[:95], "type": 0, "permission_overwrites": over}
        if (c.get("categories") or {}).get("packets"):
            body["parent_id"] = c["categories"]["packets"]
        ch = rest("POST", f"/guilds/{g}/channels", body, "Packet discussion")
        cid = ch["id"]
        db.run("INSERT OR REPLACE INTO packet_channels (packet_id, channel_id, created_at) VALUES (?, ?, ?)", p["id"], cid, iso())
        rest("POST", f"/channels/{cid}/messages", {"embeds": [card(text("channel_welcome", packet=p["name"], school=p["school_name"],
                                                                                link=packet_link(p["id"])))], "allowed_mentions": NO_PINGS})
    else:
        rest("PUT", f"/channels/{cid}/permissions/{me.p['discord_id']}", {"type": 1, "allow": str(VIEW | SEND | HISTORY)}, "Joined discussion")
    cat = None
    if (c.get("categories") or {}).get("packets"):
        cat = (rest("GET", f"/channels/{c['categories']['packets']}", ok404=True) or {}).get("name")
    ch = rest("GET", f"/channels/{cid}", ok404=True) or {}
    return {"url": channel_url(c, cid), "channel": cid, "name": ch.get("name"), "category": cat, "created": not row_}


def editors_linked(db, perms, p):
    eds = perms.lists(p["id"])["ed"]
    sids = [e["school_id"] for e in eds if e["school_id"]]
    pids = [e["person_id"] for e in eds if e["person_id"]]
    cond, args = [], []
    if sids:
        cond.append(f"school_id IN ({','.join('?' * len(sids))})")
        args += sids
    if pids:
        cond.append(f"id IN ({','.join('?' * len(pids))})")
        args += pids
    if not cond:
        return []
    return db.all(f"SELECT discord_id FROM people WHERE deleted_at IS NULL AND discord_id IS NOT NULL AND ({' OR '.join(cond)})", *args)


def invite(db, it, uid, data):
    from .access import Perms
    from .auth import Me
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
    person = db.one("SELECT p.*, s.name AS school_name FROM people p LEFT JOIN schools s ON s.id = p.school_id "
                    "WHERE p.discord_id = ? AND p.deleted_at IS NULL", target)
    if not person:
        return reply(text("invite_unlinked", user=mention))
    try:
        Perms(db, Me(dict(person))).packet(ch["packet_id"])
        sees = True
    except ApiError:
        sees = False
    gave = False
    if not sees:
        if inviter["role"] != "captain" or not opts.get("give_access"):
            return reply(text("invite_no_access", user=mention))
        db.run("INSERT INTO packet_audience (packet_id, school_id, person_id, group_id) VALUES (?, NULL, ?, NULL)", ch["packet_id"], person["id"])
        gave = True
    rest("PUT", f"/channels/{it['channel_id']}/permissions/{target}", {"type": 1, "allow": str(VIEW | SEND | HISTORY)}, "Invited")
    return reply(text("invite_done_access" if gave else "invite_done", user=mention), ephemeral=False, mentions={"users": [target]}, pings=mention)


# ------------------------------------------------------------------ reminders and housekeeping (the evening cron)
def schools_missing(db, d):
    rows = db.all("SELECT s.id, s.name, (SELECT COUNT(*) FROM packets p WHERE p.school_id = s.id AND p.official = 1 AND "
                  "p.published_at IS NOT NULL AND p.official_date = ?) AS n FROM schools s WHERE s.active = 1 ORDER BY s.name", d)
    return rows


def ping_text(db, d):
    from . import official
    miss = [r for r in schools_missing(db, d) if not r["n"]]
    if not miss:
        return None, []
    lines, users = [], []
    for s in miss:
        caps = db.all("SELECT discord_id FROM people WHERE school_id = ? AND role = 'captain' AND deleted_at IS NULL AND discord_id IS NOT NULL", s["id"])
        users += [c["discord_id"] for c in caps]
        lines.append(f"- **{s['name']}** " + " ".join(f"<@{c['discord_id']}>" for c in caps))
    due = datetime.fromisoformat(d + "T23:59:00-08:00")   # 11:59 PM Pacific (standard time all season)
    return text("ping", number=official.number(db, d), when=ts(due, "F"), list="\n".join(lines)), users


def ping_body(content, users):
    """The reminder: an embed, with the captains to ping in the message's own text (mentions in an embed never ping)."""
    return {"content": " ".join(f"<@{u}>" for u in users), "embeds": [card(content, GREEN)], "allowed_mentions": {"users": users[:100]}}


def post_ping(db, d):
    c = cfg(db)
    ch = (c.get("channels") or {}).get("roundshare")
    if not ch or (c.get("pings") or {}).get(d):
        return
    content, users = ping_text(db, d)
    if not content:
        return
    m = rest("POST", f"/channels/{ch}/messages", ping_body(content, users))
    c.setdefault("pings", {})[d] = m["id"]
    save_cfg(db, c)


def refresh_ping(db, d=None):
    """After a publish or a new school: the open reminder crosses schools off (and goes away when nobody is left)."""
    c = cfg(db)
    ch = (c.get("channels") or {}).get("roundshare")
    for date_, mid in list((c.get("pings") or {}).items()):
        if d and date_ != d:
            continue
        content, users = ping_text(db, date_)
        if content:
            rest("PATCH", f"/channels/{ch}/messages/{mid}", ping_body(content, users))
        else:
            rest("DELETE", f"/channels/{ch}/messages/{mid}", ok404=True)
            c["pings"].pop(date_, None)
            save_cfg(db, c)


def refresh_soon(db, d=None):
    if enabled():
        threading.Thread(target=_quiet, args=(refresh_ping, db, d), daemon=True).start()


def post_summary(db, d):
    from . import official
    c = cfg(db)
    ch = (c.get("channels") or {}).get("roundshare")
    if not ch:
        return
    lines = [("✅" if r["n"] else "❌") + f" **{r['name']}**" + (f" ({r['n']})" if r["n"] else "") for r in schools_missing(db, d)]
    y, m, dd = d.split("-")
    rest("POST", f"/channels/{ch}/messages", {"embeds": [{
        "title": text("summary_title", number=official.number(db, d), date=f"{int(m)}/{int(dd)}/{y[2:]}"), "description": "\n".join(lines) or "–",
        "color": 0x2E7D4F, "footer": {"text": text("summary_footer", link=SITE + "#/packets")}, "url": SITE + "#/packets"}],
        "allowed_mentions": NO_PINGS})


def evening(db, today=None):
    """6 PM Pacific, every day: the reminder two days before a due date, the summary the day after, and tidying the
    packet channels (a month quiet: a warning; another month quiet: deleted; a season's end: all deleted a month on)."""
    from . import official
    c = cfg(db)
    if not c.get("guild"):
        return "no server"
    today = today or official.today_pt()
    done = []
    nxt = official.next_date(db, today)
    if (nxt - today).days == 2:
        post_ping(db, nxt.isoformat())
        done.append("ping")
    if official.valid(db, today - timedelta(days=1)):
        post_summary(db, (today - timedelta(days=1)).isoformat())
        c = cfg(db)
        c.get("pings", {}).pop((today - timedelta(days=1)).isoformat(), None)   # past due: the reminder stays as it was
        save_cfg(db, c)
        done.append("summary")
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
                                                                              [("This week", "week"), ("This month", "month"), ("This season", "season"), ("All time", "all")]]},
        {"type": 4, "name": "count", "description": "How many people (1-25)", "min_value": 1, "max_value": 25},
        {"type": 3, "name": "category", "description": "Only this category", "choices": [{"name": s, "value": s} for s in
                                                                                         ["Biology", "Chemistry", "Earth and Space", "Physics", "Mathematics", "Energy"]]},
        {"type": 3, "name": "school", "description": "Only this school", "autocomplete": True},
        {"type": 3, "name": "from", "description": "From this date (e.g., 1/4/27)"},
        {"type": 3, "name": "to", "description": "Through this date (e.g., 1/18/27)"}]},
    {"name": "scrim", "description": "A temporary voice channel for a scrimmage", "options": [
        {"type": 3, "name": "school", "description": "A school that can join", "autocomplete": True},
        {"type": 3, "name": "school2", "description": "Another school", "autocomplete": True},
        {"type": 3, "name": "school3", "description": "Another school", "autocomplete": True},
        {"type": 6, "name": "user", "description": "Someone who can join"},
        {"type": 6, "name": "user2", "description": "Someone else"},
        {"type": 6, "name": "user3", "description": "Someone else"},
        {"type": 6, "name": "user4", "description": "Someone else"},
        {"type": 6, "name": "user5", "description": "Someone else"},
        {"type": 3, "name": "opens", "description": "When it opens, Pacific (e.g., 7pm or 1/5 7:30pm); default now"},
        {"type": 4, "name": "hours", "description": "How long before it is deleted (default 48)", "min_value": 1, "max_value": 168}]},
    {"name": "invite", "description": "Add someone to this packet's discussion channel", "options": [
        {"type": 6, "name": "user", "description": "Who", "required": True},
        {"type": 5, "name": "give_access", "description": "Captains can also give view access to the published packet"}]},
    {"name": "token", "description": "Your Roundshare login code", "options": [
        {"type": 1, "name": "reset", "description": "Get a new login code (the old one stops working)"}]},
]


def register_commands(guild):
    app_id = os.environ["DISCORD_APP_ID"]
    return rest("PUT", f"/applications/{app_id}/guilds/{guild}/commands", COMMANDS)


def post_verify_message(db):
    c = cfg(db)
    m = rest("POST", f"/channels/{c['channels']['verify']}/messages", {"embeds": [card(text("verify_message"))],
                                                                      "components": [row(button(text("verify_button"), "verify", 3))],
                                                                      "allowed_mentions": NO_PINGS})
    c["verify_msg"] = m["id"]
    save_cfg(db, c)
    return m["id"]


def guild_channels(db):
    c = cfg(db)
    if not c.get("guild"):
        return []
    return [{"id": x["id"], "name": x["name"], "type": x["type"]} for x in rest("GET", f"/guilds/{c['guild']}/channels") if x["type"] in (0, 4)]
