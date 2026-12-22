"""Free-tier allowances (§1.2): usage meters, and refusing operations at the guard threshold."""
import os
from datetime import datetime, timezone

import httpx

from . import shared, storage
from .db import _Usage
from .util import ApiError, all_settings, now

GIB = 1024 ** 3


def turso_usage():
    def fetch():
        org, tok = os.environ.get("TURSO_ORG"), os.environ.get("TURSO_PLATFORM_TOKEN")
        if not org or not tok:
            return None
        try:
            r = httpx.get(f"https://api.turso.tech/v1/organizations/{org}/usage",
                          headers={"Authorization": f"Bearer {tok}"}, timeout=10)
            u = r.json().get("organization", {}).get("usage", {})
            return {"rows_read": int(u.get("rows_read", 0)), "rows_written": int(u.get("rows_written", 0)),
                    "storage_bytes": int(u.get("storage_bytes", 0)), "base_read": _Usage.read,
                    "base_written": _Usage.written}
        except Exception:
            return None
    u = shared.cached("usage:turso", 900, fetch)
    if not u:
        return None
    # add what this container has done since the last poll
    return {**u, "rows_read": u["rows_read"] + max(0, _Usage.read - u.get("base_read", 0)),
            "rows_written": u["rows_written"] + max(0, _Usage.written - u.get("base_written", 0))}


def modal_credit_used():
    """Dollars of Modal credit used this calendar month by the whole workspace, if Modal reports it."""
    def fetch():
        if not os.environ.get("MODAL_TASK_ID"):
            return None
        try:
            import modal
            start = datetime(now().year, now().month, 1, tzinfo=timezone.utc)
            rep = modal.Workspace.from_context().billing.report(start=start, end=now().astimezone(timezone.utc), resolution="d")
            # items are BillingReportItem objects (cost a Decimal, often 0) or, in older clients, dicts
            return float(sum(float((r.get("cost") if isinstance(r, dict) else getattr(r, "cost", 0)) or 0) for r in rep))
        except Exception:
            return None
    return shared.cached("usage:modal", 3600, fetch)


def volume_bytes():
    return shared.cached("usage:volume", 3600, lambda: {"images": storage.du("images"), "pdf": storage.du("pdf"),
                                                        "backups": storage.du("backups")})


def meters(db):
    s = all_settings(db)
    a = s["allowances"]
    t = turso_usage() or {}
    v = volume_bytes()
    return {
        "turso_storage_bytes": [t.get("storage_bytes"), a["turso_storage_bytes"]],
        "turso_rows_read": [t.get("rows_read"), a["turso_rows_read"]],
        "turso_rows_written": [t.get("rows_written"), a["turso_rows_written"]],
        "modal_credit_usd": [modal_credit_used(), a["modal_credit_usd"]],
        "volume_bytes": [sum(v.values()), a["volume_gib"] * GIB],
        "volume_detail": v,
    }


def _over(db, keys):
    s = all_settings(db)
    m = meters(db)
    for k in keys:
        used, limit = m[k]
        if used is not None and limit and used >= s["guards"].get(k, 0.95) * limit:
            return k
    return None


def require_writes(db):
    k = _over(db, ["turso_rows_written", "turso_storage_bytes"])
    if k:
        raise ApiError(503, "limit", k)


def require_reads(db):
    k = _over(db, ["turso_rows_read"])
    if k:
        raise ApiError(503, "limit", k)


def require_compute(db):
    k = _over(db, ["modal_credit_usd"])
    if k:
        raise ApiError(503, "limit", k)


def storage_full(db):
    used, limit = meters(db)["volume_bytes"]
    return used >= limit


def require_upload(db):
    require_writes(db)
    require_compute(db)
    if storage_full(db):
        raise ApiError(503, "limit", "volume_bytes")


def banner(db):
    s = all_settings(db)
    used, limit = meters(db)["volume_bytes"]
    return bool(limit and used >= s["guards"].get("volume_banner", 0.8) * limit)


def flags(db):
    """What is currently disabled, for the browser to show icons/tooltips."""
    out = {}
    for name, keys in (("writes", ["turso_rows_written", "turso_storage_bytes"]), ("reads", ["turso_rows_read"]),
                       ("compute", ["modal_credit_usd"])):
        k = _over(db, keys)
        if k:
            out[name] = k
    if storage_full(db):
        out["uploads"] = "volume_bytes"
    return out
