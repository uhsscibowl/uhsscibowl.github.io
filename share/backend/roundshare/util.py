"""Small shared helpers: time (America/Los_Angeles days and seasons), ids, settings."""
import hashlib
import json
import re
import secrets
import string
import unicodedata
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

PT = ZoneInfo("America/Los_Angeles")
ALNUM = string.ascii_letters + string.digits
SUBJECTS = ["Biology", "Chemistry", "Earth and Space", "Physics", "Mathematics", "Energy"]
SUBJECT_SHORT = {"Biology": "BIO", "Chemistry": "CHEM", "Earth and Space": "ESS", "Physics": "PHYS",
                 "Mathematics": "MATH", "Energy": "ENERGY"}


class ApiError(Exception):
    """An error shown to the person.  `code` is a short machine word the browser maps to an icon/pill."""

    def __init__(self, status, code, detail=None):
        super().__init__(code)
        self.status, self.code, self.detail = status, code, detail


def now():
    return datetime.now(timezone.utc)


def iso(dt=None):
    return (dt or now()).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def parse_iso(s):
    if not s:
        return None
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def pt_day(dt=None):
    return (dt or now()).astimezone(PT).strftime("%Y-%m-%d")


def season_of(dt):
    """'2026-27' for any moment from July 1 2026 to June 30 2027 (Pacific)."""
    d = dt.astimezone(PT)
    y = d.year if d.month >= 7 else d.year - 1
    return f"{y}-{str(y + 1)[-2:]}"


def season_end_year(dt):
    d = dt.astimezone(PT)
    return d.year + 1 if d.month >= 7 else d.year


def season_bounds(season):
    y = int(season[:4])
    start = datetime(y, 7, 1, tzinfo=PT)
    end = datetime(y + 1, 7, 1, tzinfo=PT)
    return start.astimezone(timezone.utc), end.astimezone(timezone.utc)


def window_bounds(window, at=None):
    """Leaderboard windows in Pacific time: week (Mon-Sun), month, year (season)."""
    d = (at or now()).astimezone(PT)
    if window == "week":
        start = datetime(d.year, d.month, d.day, tzinfo=PT) - timedelta(days=d.weekday())
        end = start + timedelta(days=7)
    elif window == "month":
        start = datetime(d.year, d.month, 1, tzinfo=PT)
        end = datetime(d.year + (d.month == 12), d.month % 12 + 1, 1, tzinfo=PT)
    else:
        return season_bounds(season_of(d))
    return start.astimezone(timezone.utc), end.astimezone(timezone.utc)


def new_code():
    return "".join(secrets.choice(ALNUM) for _ in range(10))


def new_qid():
    return "".join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(8))


def sha256(b):
    if isinstance(b, str):
        b = b.encode()
    return hashlib.sha256(b).hexdigest()


def canon(v):
    return json.dumps(v, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def slugify(s, n=60):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:n].strip("-") or "x"


USERNAME = re.compile(r"^[a-z]{3,10}$")
DISCORD = re.compile(r"^[a-z0-9_.]{2,32}$")


def check_username(u):
    if not USERNAME.match(u or ""):
        raise ApiError(400, "bad_username")
    return u


def check_initials(v):
    """One to three letters (accented Latin letters allowed: pdfLaTeX prints them), no periods; empty clears ("NA")."""
    import unicodedata
    v = unicodedata.normalize("NFC", str(v or "").strip().replace(".", ""))
    if not v:
        return None
    if not 1 <= len(v) <= 3 or not all(ch.isalpha() and (ch.isascii() or 0xC0 <= ord(ch) <= 0x17F) for ch in v):
        raise ApiError(400, "bad_initials")
    return v


def check_discord(d):
    d = (d or "").strip().lower()
    if not DISCORD.match(d) or ".." in d:
        raise ApiError(400, "bad_discord")
    return d


# ---------------------------------------------------------------- settings
GROQ = dict(provider="groq", rpm=10, tpm=8000, rpd=100, tpd=200000)
DEFAULT_SETTINGS = {
    "ai_user_daily_tokens": 150000,   # raised for the beta (Groq is primary now)
    "ai_global_daily_tokens": 2000000,
    # Gemini 4 Hydrogen (packet reviews and AI imports): per captain, and site-wide (20 a day per Google key)
    "review_daily_person": 20,   # raised for testing (December 2026)
    # seconds between one person's question checks
    "check_gap_seconds": 15,
    "review_daily_site": 200,
    # who people contact about bugs and other technical problems (shown with errors and in the tutorial)
    "admin_discord": "timothyc.",
    # Pacific hours during which one web container stays up (app.py keep_warm); "" turns it off
    "warm_hours": "0-24",   # all day (the Discord bot must answer within 3 s), about $12 a month of the credit
    # Every model the site can call, with its free-tier limits (edit in the admin dashboard).
    "ai_models": {
        "gemma-4-31b-it": dict(provider="google", rpm=30, tpm=16000, rpd=14400, tpd=0, vision=True, reasoning=""),
        "gemma-4-26b-a4b-it": dict(provider="google", rpm=30, tpm=16000, rpd=14400, tpd=0, vision=True, reasoning=""),
        "openai/gpt-oss-120b": dict(GROQ, vision=False, reasoning="low"),
        "openai/gpt-oss-20b": dict(GROQ, vision=False, reasoning="low"),
        "qwen/qwen3.8-27b": dict(GROQ, vision=True, reasoning="none"),
        "gemini-decision-1": dict(provider="google", rpm=200, tpm=50000, rpd=10000, tpd=0, vision=False,
                                  reasoning=""),
        "gemini-4-hydrogen": dict(provider="google", rpm=5, tpm=250000, rpd=20, tpd=0, vision=True,
                                  reasoning="high"),
        # same free limits as Hydrogen (December 2026): reviews and imports use whichever is free
        "gemini-helium": dict(provider="google", rpm=5, tpm=250000, rpd=20, tpd=0, vision=True, reasoning="high"),
        "gemini-decision-2": dict(provider="google", rpm=200, tpm=50000, rpd=10000, tpd=0, vision=False,
                                  reasoning=""),
    },
    # Groq first: it answers in about a second and streams; Gemma on the Gemini API thinks
    # silently for about a minute before its first word (measured December 2026).
    "ai_order_check": ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "gemma-4-31b-it", "gemma-4-26b-a4b-it"],
    "ai_order_visual": ["qwen/qwen3.8-27b", "gemma-4-31b-it", "gemma-4-26b-a4b-it"],
    # Classification and packet review also try their models in order (older settings hold one name).
    "ai_model_classify": ["gemini-decision-1", "gemini-decision-2"],
    "ai_model_review": ["gemini-helium", "gemini-4-hydrogen"],   # Helium first (owner)
    "ai_model_import": ["gemini-4-hydrogen", "gemini-helium"],   # the other way around, so imports leave Helium to reviews
    # voice mode: Gemini Live models (free tier with no daily cap), the first that mints a session
    "voice_models": ["gemini-4-live", "gemini-3.8-live"],
    # Allowances (free tiers, checked December 2026) and the fraction at which each guard trips.
    "allowances": {
        "turso_storage_bytes": 5_000_000_000,
        "turso_rows_read": 500_000_000,
        "turso_rows_written": 10_000_000,
        "modal_credit_usd": 30.0,
        "volume_gib": 1000,
    },
    "guards": {
        "turso_storage_bytes": 0.95,
        "turso_rows_read": 0.95,
        "turso_rows_written": 0.95,
        "modal_credit_usd": 0.95,
        "ai": 0.95,
        "volume_banner": 0.80,
    },
}


_SETTINGS = {"at": 0.0, "db": None, "v": None}


def all_settings(db):
    """All settings (defaults overlaid with stored values), cached in this process for 30 s."""
    import time
    if _SETTINGS["v"] is None or _SETTINGS["db"] is not db or time.time() - _SETTINGS["at"] > 30:
        out = dict(DEFAULT_SETTINGS)
        for r in db.all("SELECT key, value FROM settings"):
            try:
                out[r["key"]] = json.loads(r["value"])
            except ValueError:
                out[r["key"]] = r["value"]
        _SETTINGS.update(at=time.time(), db=db, v=out)
    return _SETTINGS["v"]


def get_setting(db, key):
    return all_settings(db).get(key)


def set_setting(db, key, value):
    db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
           key, json.dumps(value))
    _SETTINGS["v"] = None
