"""Command-line management (run from the repository root):

    modal run share/backend/manage.py::init                      migrate; create the admin code the first time
    modal run share/backend/manage.py::migrate                   migrate only
    modal run share/backend/manage.py::reset_admin_code          print a new admin code, change nothing else
    modal run share/backend/manage.py::backups                   list nightly backups
    modal run share/backend/manage.py::restore --name 2026-12-11.sql --confirm <database name>
    modal run share/backend/manage.py::reset_database --confirm <database name>

`init` is safe to run any number of times.  The destructive commands need the database
name (e.g. roundshare) typed after --confirm.
"""
import sys
from pathlib import Path as _P

import modal

sys.path.insert(0, str(_P(__file__).resolve().parent))
from app import pepper, secret, slim as image, volume

app = modal.App("roundshare-manage", image=image)
FN = dict(volumes={"/data": volume}, secrets=[secret, pepper], timeout=1800)


def _db():
    import os
    from roundshare import storage
    storage.hooks["commit"] = volume.commit
    from roundshare.db import get_db
    db = get_db()
    name = os.environ.get("TURSO_DATABASE_NAME") or os.environ["TURSO_DATABASE_URL"].split("//")[-1].split("-")[0]
    return db, name


@app.function(**FN)
def init():
    from roundshare import auth, maintenance
    from roundshare.migrations import migrate
    db, _ = _db()
    applied = migrate(db)
    maintenance.rollover(db)          # first run only records the current season
    code = auth.ensure_admin_code(db)
    print("migrations applied:", ", ".join(applied) or "none (already up to date)")
    if code:
        print("\n  ADMIN CODE:", code, "   (will not be shown again)\n")
    else:
        print("admin code already exists (unchanged)")


@app.function(**FN)
def migrate():
    """Apply pending migrations only (CI runs this after each deploy; never prints a code)."""
    from roundshare.migrations import migrate as run
    db, _ = _db()
    print("migrations applied:", ", ".join(run(db)) or "none")


@app.function(**FN)
def reset_admin_code():
    from roundshare import auth
    db, _ = _db()
    print("\n  NEW ADMIN CODE:", auth.rotate_admin_code(db), "\n")


@app.function(**FN)
def backups():
    import os
    folder = "/data/backups"
    volume.reload()
    for f in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        print(f, os.path.getsize(os.path.join(folder, f)), "bytes")


def _drop_all(db):
    tables = [r["name"] for r in db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' "
                                        "AND name NOT LIKE 'question_fts_%'")]
    for t in tables:
        db.run(f'DROP TABLE IF EXISTS "{t}"')


@app.function(**FN)
def restore(name: str, confirm: str = ""):
    from roundshare.migrations import migrate
    db, dbname = _db()
    if confirm != dbname:
        raise SystemExit(f"Type the database name to confirm: --confirm {dbname}")
    volume.reload()
    sql = open(f"/data/backups/{name}", encoding="utf-8").read()
    _drop_all(db)
    db.script(sql)
    db.run("DELETE FROM settings WHERE key = 'fts'")
    migrate(db)
    print("restored", name)


@app.function(**FN)
def reset_database(confirm: str = ""):
    from roundshare import auth
    from roundshare.migrations import migrate
    db, dbname = _db()
    if confirm != dbname:
        raise SystemExit(f"Type the database name to confirm: --confirm {dbname}")
    _drop_all(db)
    migrate(db)
    print("\n  ADMIN CODE:", auth.ensure_admin_code(db), "   (will not be shown again)\n")
