"""Database access: Turso over its HTTP API (Hrana v2 pipeline), or a local SQLite file for
development and tests.  Both expose the same small interface:

    db.all(sql, *args) -> [dict]      db.one(sql, *args) -> dict | None
    db.run(sql, *args) -> Result      with db.tx() as t: t.all(...) / t.run(...)
"""
import base64
import contextvars
import json
import os
import sqlite3
import threading
from contextlib import contextmanager

import httpx


TRIPS = contextvars.ContextVar("db_trips", default=None)   # per-request round-trip counter (Server-Timing)


class DBError(Exception):
    pass


class Result:
    def __init__(self, rows=None, rowid=None, changes=0, read=0, written=0):
        self.rows, self.rowid, self.changes = rows or [], rowid, changes
        self.read, self.written = read, written


# ---------------------------------------------------------------- Turso / Hrana
def _arg(v):
    if v is None:
        return {"type": "null"}
    if isinstance(v, bool):
        return {"type": "integer", "value": str(int(v))}
    if isinstance(v, int):
        return {"type": "integer", "value": str(v)}
    if isinstance(v, float):
        return {"type": "float", "value": v}
    if isinstance(v, (bytes, bytearray)):
        return {"type": "blob", "base64": base64.b64encode(v).decode()}
    return {"type": "text", "value": str(v)}


def _val(c):
    t = c.get("type")
    if t == "null":
        return None
    if t == "integer":
        return int(c["value"])
    if t == "float":
        return float(c["value"])
    if t == "blob":
        return base64.b64decode(c.get("base64", ""))
    return c.get("value")


class _Usage:
    """Rows read/written by this process, for the allowance guard between Platform API polls."""
    lock = threading.Lock()
    read = 0
    written = 0

    @classmethod
    def add(cls, r, w):
        with cls.lock:
            cls.read += r
            cls.written += w


class Turso:
    def __init__(self, url, token):
        self.url = url.replace("libsql://", "https://").rstrip("/")
        self.client = httpx.Client(timeout=30, headers={"Authorization": f"Bearer {token}"})

    def _pipeline(self, reqs, baton=None):
        c = TRIPS.get()
        if c is not None:
            c[0] += 1
        r = self.client.post(f"{self.url}/v2/pipeline", json={"baton": baton, "requests": reqs})
        if r.status_code != 200:
            raise DBError(f"Turso HTTP {r.status_code}: {r.text[:300]}")
        data = r.json()
        out = []
        for res in data["results"]:
            if res["type"] == "error":
                raise DBError(res["error"].get("message", "error"))
            out.append(res.get("response", {}))
        return data.get("baton"), out

    @staticmethod
    def _stmt(sql, args):
        return {"type": "execute", "stmt": {"sql": sql, "args": [_arg(a) for a in args]}}

    @staticmethod
    def _result(resp):
        res = resp.get("result", {})
        cols = [c["name"] for c in res.get("cols", [])]
        rows = [dict(zip(cols, (_val(v) for v in row))) for row in res.get("rows", [])]
        rid = res.get("last_insert_rowid")
        read, written = res.get("rows_read", 0) or 0, res.get("rows_written", 0) or 0
        _Usage.add(read, written)
        return Result(rows, int(rid) if rid is not None else None, res.get("affected_row_count", 0), read, written)

    def run(self, sql, *args):
        _, out = self._pipeline([self._stmt(sql, args), {"type": "close"}])
        return self._result(out[0])

    def all(self, sql, *args):
        return self.run(sql, *args).rows

    def one(self, sql, *args):
        rows = self.all(sql, *args)
        return rows[0] if rows else None

    def many(self, stmts):
        """Several independent statements in one HTTP round trip: [(sql, args), ...] -> [rows, ...]."""
        if not stmts:
            return []
        _, out = self._pipeline([self._stmt(sql, args) for sql, args in stmts] + [{"type": "close"}])
        return [self._result(o).rows for o in out[:len(stmts)]]

    def script(self, sql):
        """Run several ;-separated statements (migrations, restores) in one transaction."""
        stmts = [s.strip() for s in split_sql(sql) if s.strip()]
        stmts = [s for s in stmts if s.upper() not in ("BEGIN TRANSACTION", "COMMIT", "BEGIN")]
        t = _TursoTx(self)
        try:
            for i in range(0, len(stmts), 200):
                t._send([self._stmt(x, ()) for x in stmts[i:i + 200]])
            t.finish("COMMIT")
        except BaseException:
            t.finish("ROLLBACK", quiet=True)
            raise

    @contextmanager
    def tx(self):
        t = _TursoTx(self)
        try:
            yield t
            t.finish("COMMIT")
        except BaseException:
            t.finish("ROLLBACK", quiet=True)
            raise


class _TursoTx:
    def __init__(self, db):
        self.db = db
        self.baton = None
        self.pending = [db._stmt("BEGIN IMMEDIATE", ())]   # sent with the first statement

    def _send(self, reqs):
        reqs = self.pending + reqs
        n = len(self.pending)
        self.pending = []
        self.baton, out = self.db._pipeline(reqs, self.baton)
        return out[n:]

    def run(self, sql, *args):
        return self.db._result(self._send([self.db._stmt(sql, args)])[0])

    def all(self, sql, *args):
        return self.run(sql, *args).rows

    def one(self, sql, *args):
        rows = self.all(sql, *args)
        return rows[0] if rows else None

    def many(self, stmts):
        """Several statements in one round trip inside the transaction -> [rows, ...]."""
        if not stmts:
            return []
        return [self.db._result(o).rows for o in self._send([self.db._stmt(sql, args) for sql, args in stmts])]

    def finish(self, word, quiet=False):
        if self.baton is None:
            self.pending = []
            return
        try:
            self.db._pipeline([self.db._stmt(word, ()), {"type": "close"}], self.baton)
        except Exception:
            if not quiet:
                raise
        self.baton = None


# ---------------------------------------------------------------- local SQLite
class Local:
    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.depth = 0

    def run(self, sql, *args):
        with self.lock:
            try:
                cur = self.conn.execute(sql, args)
            except sqlite3.Error as e:
                raise DBError(str(e)) from e
            rows = [dict(r) for r in cur.fetchall()] if cur.description else []
            return Result(rows, cur.lastrowid, cur.rowcount if cur.rowcount > 0 else 0)

    def all(self, sql, *args):
        return self.run(sql, *args).rows

    def one(self, sql, *args):
        rows = self.all(sql, *args)
        return rows[0] if rows else None

    def many(self, stmts):
        with self.lock:
            return [self.run(sql, *args).rows for sql, args in stmts]

    def script(self, sql):
        with self.lock:
            self.conn.execute("BEGIN")
            try:
                for s in split_sql(sql):
                    if s.strip() and s.strip().upper() not in ("BEGIN TRANSACTION", "COMMIT", "BEGIN"):
                        self.conn.execute(s)
                self.conn.execute("COMMIT")
            except sqlite3.Error as e:
                self.conn.execute("ROLLBACK")
                raise DBError(str(e)) from e

    @contextmanager
    def tx(self):
        with self.lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                yield self
                self.conn.execute("COMMIT")
            except BaseException:
                self.conn.execute("ROLLBACK")
                raise


def split_sql(sql):
    """Split a script at semicolons that end statements (ignores ; inside quotes, comments and BEGIN...END)."""
    out, cur, i, depth = [], [], 0, 0
    q = None
    while i < len(sql):
        c = sql[i]
        if q:
            cur.append(c)
            if c == q:
                q = None
        elif c in "'\"":
            q = c
            cur.append(c)
        elif sql.startswith("--", i):
            j = sql.find("\n", i)
            i = len(sql) if j < 0 else j
            continue
        elif c == ";" and depth == 0:
            out.append("".join(cur))
            cur = []
        else:
            cur.append(c)
            word = sql[i:i + 6].upper()
            if (word.startswith("BEGIN") and not sql[i + 5:i + 6].isalnum() and (i == 0 or not sql[i - 1].isalnum())
                    and "TRIGGER" in "".join(cur).upper()):
                depth += 1
            elif word.startswith("END") and not sql[i + 3:i + 4].isalnum() and not sql[i - 1].isalnum() and depth:
                depth -= 1
        i += 1
    if "".join(cur).strip():
        out.append("".join(cur))
    return out


_db = None


def get_db():
    global _db
    if _db is None:
        if os.environ.get("TURSO_DATABASE_URL"):
            _db = Turso(os.environ["TURSO_DATABASE_URL"], os.environ["TURSO_AUTH_TOKEN"])
        else:
            _db = Local(os.environ.get("ROUNDSHARE_SQLITE", "roundshare-dev.sqlite"))
    return _db


def set_db(db):
    global _db
    _db = db


def jload(s, default=None):
    if s is None or s == "":
        return default
    try:
        return json.loads(s)
    except (TypeError, ValueError):
        return default


def jdump(v):
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))
