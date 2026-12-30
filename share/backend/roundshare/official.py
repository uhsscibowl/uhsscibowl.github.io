"""Official packets: each roundshare is due every two weeks (11:59 PM PT on its date), counted from a season's first date
(the first season starts 2026-12-21, roundshare #1). A season ends on its last date (by default the latest due date on or
before April 21) and the next season starts on its own first date (by default Labor Day). The admin can move a
season's last date and the next season's first date (stored in the setting `official_seasons`: {start: {end, next}}).

An official packet carries a due date (any valid one, past ones too), is named "School (detail) MM/DD/YYYY", is
published to every school's captains only, and can't be published with a blank question or any error (`problems`)."""
from datetime import date, datetime, timedelta, timezone

from .questions import has_content, unfinished
from .util import ApiError, get_setting, set_setting

FIRST = date(2026, 12, 21)
STEP = timedelta(days=14)


def _d(s):
    return s if isinstance(s, date) else date.fromisoformat(str(s)[:10])


def today_pt():
    return (datetime.now(timezone.utc) - timedelta(hours=8)).date()


def labor_day(year):
    d = date(year, 9, 1)
    return d + timedelta(days=(7 - d.weekday()) % 7)   # the first Monday of September


def default_end(start):
    year = start.year + (1 if start.month >= 7 else 0)
    limit = date(year, 4, 21)
    k = max(0, (limit - start).days // 14)
    return start + k * STEP


def seasons(db, upto=None):
    """Every season from the first through the one that holds `upto` (default today), each {start, end, next, dates}."""
    upto = upto or today_pt()
    stored = get_setting(db, "official_seasons") or {}
    out, start = [], FIRST
    while True:
        o = stored.get(start.isoformat(), {})
        end = _d(o["end"]) if o.get("end") else default_end(start)
        nxt = _d(o["next"]) if o.get("next") else labor_day(end.year)
        n = (end - start).days // 14 + 1
        out.append({"start": start, "end": end, "next": nxt, "dates": [start + i * STEP for i in range(n)]})
        if nxt > upto or len(out) > 40:
            return out
        start = nxt


def season_of(db, d):
    d = _d(d)
    for s in seasons(db, max(d, today_pt())):
        if s["start"] <= d < s["next"]:
            return s
    return None


def valid(db, d):
    s = season_of(db, d)
    return bool(s) and _d(d) in s["dates"]


def number(db, d):
    """The roundshare's number in its season (12/21/26 is #1)."""
    s = season_of(db, d)
    return s["dates"].index(_d(d)) + 1 if s and _d(d) in s["dates"] else None


def next_date(db, today=None):
    """The next due date (today counts): the default for a new official packet."""
    today = today or today_pt()
    for s in seasons(db, today + timedelta(days=400)):
        for d in s["dates"]:
            if d >= today:
                return d
    return seasons(db)[-1]["dates"][-1]


def label(d):
    d = _d(d)
    return f"{d.month}/{d.day}/{d.year}"   # no leading zeros: 1/4/2027


def name(school, detail, d):
    detail = " ".join(str(detail or "").replace("(", "").replace(")", "").split())[:40]
    return f"{school}{f' ({detail})' if detail else ''} {label(d)}", detail


def set_season(db, start, end=None, nxt=None):
    """The admin moves a season's last date (a due date of the season, at least its first) and the next season's first
    date (after the last date)."""
    s = next((x for x in seasons(db, today_pt() + timedelta(days=800)) if x["start"] == _d(start)), None)
    if not s:
        raise ApiError(404, "no_season")
    end = _d(end) if end else s["end"]
    nxt = _d(nxt) if nxt else s["next"]
    if end < s["start"] or (end - s["start"]).days % 14 or nxt <= end:
        raise ApiError(400, "bad_date")
    stored = dict(get_setting(db, "official_seasons") or {})
    stored[s["start"].isoformat()] = {"end": end.isoformat(), "next": nxt.isoformat()}
    set_setting(db, "official_seasons", stored)


def season_json(db):
    out = []
    for s in seasons(db):
        out.append({"start": s["start"].isoformat(), "end": s["end"].isoformat(), "next": s["next"].isoformat(),
                    "default_end": default_end(s["start"]).isoformat(), "default_next": labor_day(s["end"].year).isoformat(),
                    "dates": [d.isoformat() for d in s["dates"]]})
    return out


# ------------------------------------------------------------------ strict checks before publishing
def problems(qs):
    """What keeps an official packet from being published: every question written, finished and well formed, and
    toss-ups and bonuses in pairs of one subject.  `qs` in packet order; returns [{id, n, text}]."""
    out = []
    n = 0
    nums = []
    for q in qs:
        if q["type"] == "TOSS-UP":
            n += 1
        nums.append(max(n, 1))

    def put(i, text, to=None):
        q = qs[i]
        d = {"id": q["id"], "n": nums[i], "type": q["type"], "subject": q["subject"], "text": text}
        if to is not None:   # a packet-order problem: the next (or previous) question, or None for the end
            d["pair"] = {"n": nums[to], "type": qs[to]["type"], "subject": qs[to]["subject"]} if 0 <= to < len(qs) else None
            d["order"] = True
        out.append(d)

    def check_part(i, x, lead=""):
        opts = [o.strip() for o in x.get("options") or []]
        if x["kind"] == "MC":
            if len(opts) != 4 or not all(opts):
                put(i, lead + "Missing choices")
            elif len({o.lower() for o in opts}) < 4:
                put(i, lead + "Duplicate choices")
            if x["answer"] not in ("W", "X", "Y", "Z"):
                put(i, lead + "No answer")
        elif x["kind"] in ("IDENTIFY", "ORDER"):
            if len(opts) < 2 or not all(opts):
                put(i, lead + "Missing items")
            elif len({o.lower() for o in opts}) < len(opts):
                put(i, lead + "Duplicate items")
            a = str(x["answer"] or "")
            digits = [int(c) for c in a if c.isdigit()]
            if x["kind"] == "ORDER" and sorted(digits) != list(range(1, len(opts) + 1)):
                put(i, lead + "Invalid order")
            if x["kind"] == "IDENTIFY" and a not in ("ALL", "NONE") and (not digits or any(d < 1 or d > len(opts) for d in digits)):
                put(i, lead + "No answer")
        elif not str(x.get("answer") or "").strip():
            put(i, lead + "No answer")
        if not str(x.get("stem") or "").strip():
            put(i, lead + "No question")

    for i, q in enumerate(qs):
        if not has_content(q):
            put(i, "Blank question")
            continue
        if q["kind"] == "VISUAL":
            if not q.get("image"):
                put(i, "No image")
            parts = q.get("parts") or []
            if not parts:
                put(i, "No parts")
            single = len(parts) == 1 and parts[0].get("single")
            for p in parts:
                check_part(i, {**p, "stem": q["stem"]} if single else p, "" if single else f"{p.get('label', '?')}) ")
            continue
        check_part(i, q)
        if unfinished(q) and not any(o["id"] == q["id"] for o in out):
            put(i, "Unfinished")
    for i, q in enumerate(qs):
        nx, pv = (qs[i + 1] if i + 1 < len(qs) else None), (qs[i - 1] if i else None)
        if q["type"] == "TOSS-UP" and (not nx or nx["type"] == "TOSS-UP"):
            put(i, "Toss-up without bonus", i + 1)
        if q["type"] == "BONUS" and (not pv or pv["type"] == "BONUS"):
            put(i, "Bonus without toss-up", i - 1)
        if q["type"] == "BONUS" and pv and pv["type"] == "TOSS-UP" and pv["subject"] != q["subject"]:
            put(i, "Pair with two categories", i - 1)
    if not qs:
        out.append({"id": None, "n": 0, "type": "", "text": "No questions yet"})
    return out
