"""Numbered migrations, recorded in the `migrations` table, each applied in one transaction.
Safe to run any number of times."""
import os
import re

from .db import DBError
from .util import iso

HERE = os.path.join(os.path.dirname(__file__), "migrations")

FTS_SQL = "CREATE VIRTUAL TABLE IF NOT EXISTS question_fts USING fts5(id UNINDEXED, body)"


def migrate(db):
    db.run("CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
    done = {r["id"] for r in db.all("SELECT id FROM migrations")}
    applied = []
    for name in sorted(os.listdir(HERE)):
        m = re.match(r"^(\d+)_.*\.sql$", name)
        if not m or int(m.group(1)) in done:
            continue
        with open(os.path.join(HERE, name), encoding="utf-8") as f:
            sql = f.read()
        sql += f";\nINSERT INTO migrations (id, applied_at) VALUES ({int(m.group(1))}, '{iso()}')"
        db.script(sql)
        applied.append(name)
    # Full-text search if this libSQL build has FTS5; otherwise search falls back to LIKE.
    if db.one("SELECT value FROM settings WHERE key = 'fts'") is None:
        try:
            db.run(FTS_SQL)
            ok = True
        except DBError:
            ok = False
        db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('fts', ?)", "true" if ok else "false")
        if ok:
            from .questions import reindex_all
            reindex_all(db)
    return applied
