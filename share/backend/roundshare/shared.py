"""A small key-value store shared by all containers (a modal.Dict on Modal, a dict locally),
used for per-minute AI tallies, check streams and cached usage numbers."""
import threading
import time

_local = {}
_lock = threading.Lock()
store = {"dict": None}   # app.py puts a modal.Dict here


def _d():
    return store["dict"] if store["dict"] is not None else _local


def get(key, default=None):
    try:
        v = _d().get(key)
    except Exception:
        return default
    if v is None:
        return default
    if isinstance(v, dict) and "_exp" in v:
        if v["_exp"] and v["_exp"] < time.time():
            return default
        return v["v"]
    return v


def put(key, value, ttl=None):
    try:
        _d()[key] = {"v": value, "_exp": time.time() + ttl if ttl else 0}
    except Exception:
        pass


def delete(key):
    try:
        d = _d()
        if hasattr(d, "pop"):
            d.pop(key, None) if d is _local else d.pop(key)
    except Exception:
        pass


_memo = {}


_refreshing = set()


def cached(key, ttl, fn):
    """A value computed at most once per `ttl` seconds across containers; kept in this process
    for up to a minute so hot paths never wait on the shared Dict.  Once a value exists, an expired one is
    still returned at once while a background thread computes the new one (usage meters call slow outside APIs,
    and a request should never wait for them); only the very first computation is inline."""
    hit = _memo.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    entry = get("stale:" + key)   # {"v": value, "t": when computed}, kept a day
    if entry is None:
        v = fn()
        put("stale:" + key, {"v": v, "t": time.time()}, max(ttl * 24, 86400))
    else:
        v = entry["v"]
        if time.time() - entry["t"] > ttl and key not in _refreshing:
            _refreshing.add(key)

            def refresh():
                try:
                    put("stale:" + key, {"v": fn(), "t": time.time()}, max(ttl * 24, 86400))
                finally:
                    _refreshing.discard(key)
                    _memo.pop(key, None)
            threading.Thread(target=refresh, daemon=True).start()
    _memo[key] = (time.time() + min(60, ttl), v)
    return v


def incr_window(key, amount, window=60):
    """Add to a rolling per-minute tally and return the total within the window (approximate)."""
    with _lock:
        now = time.time()
        entries = [e for e in (get(key) or []) if e[0] > now - window]
        if amount:
            entries.append([now, amount])
        put(key, entries, window + 5)
        return sum(e[1] for e in entries), len(entries)
