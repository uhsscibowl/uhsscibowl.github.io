"""The nightly job: database backup, image clean-up and the July 1 season rollover."""
import os
from datetime import timedelta

from . import storage
from .util import PT, get_setting, iso, now, parse_iso, season_of, set_setting


def sql_literal(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, (bytes, bytearray)):
        return "X'" + bytes(v).hex() + "'"
    return "'" + str(v).replace("'", "''") + "'"


def dump(db):
    """A SQL dump (schema + data) of every ordinary table."""
    out = ["PRAGMA foreign_keys=OFF;", "BEGIN TRANSACTION;"]
    tables = db.all("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL "
                    "AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'question_fts%' AND name NOT LIKE '_litestream%' "
                    "ORDER BY name")
    for t in tables:
        out.append(t["sql"].replace("CREATE TABLE ", "CREATE TABLE IF NOT EXISTS ", 1) + ";")
        rows = db.all(f'SELECT * FROM "{t["name"]}"')
        for r in rows:
            cols = ", ".join(f'"{c}"' for c in r)
            vals = ", ".join(sql_literal(v) for v in r.values())
            out.append(f'INSERT INTO "{t["name"]}" ({cols}) VALUES ({vals});')
    for i in db.all("SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL"):
        out.append(i["sql"].replace("CREATE INDEX ", "CREATE INDEX IF NOT EXISTS ", 1) + ";")
    out.append("COMMIT;")
    return "\n".join(out) + "\n"


def backup(db, keep=7):
    name = f"backups/{now().astimezone(PT).strftime('%Y-%m-%d')}.sql"
    storage.write(name, dump(db).encode("utf-8"))
    folder = storage.path("backups")
    files = sorted(f for f in os.listdir(folder) if f.endswith(".sql"))
    for f in files[:-keep]:
        storage.remove(f"backups/{f}")
    storage.hooks["commit"]()
    return name


def clean_images(db, days=7):
    """Delete images that no question or person has referenced for `days` days."""
    used = {r["i"] for r in db.all("SELECT image_id AS i FROM questions WHERE image_id IS NOT NULL "
                                   "UNION SELECT logo_image_id FROM people WHERE logo_image_id IS NOT NULL")}
    removed = 0
    for img in db.all("SELECT id, path, unreferenced_since FROM images"):
        if img["id"] in used:
            if img["unreferenced_since"]:
                db.run("UPDATE images SET unreferenced_since = NULL WHERE id = ?", img["id"])
        elif not img["unreferenced_since"]:
            db.run("UPDATE images SET unreferenced_since = ? WHERE id = ?", iso(), img["id"])
        elif parse_iso(img["unreferenced_since"]) < now() - timedelta(days=days):
            storage.remove(img["path"])
            db.run("DELETE FROM images WHERE id = ?", img["id"])
            removed += 1
    if removed:
        storage.hooks["commit"]()
    return removed


def rollover(db):
    """From July 1 (Pacific), add one to every grade once per season: 12 -> unc."""
    season = season_of(now())
    last = get_setting(db, "last_rollover_season")
    if last is None:
        set_setting(db, "last_rollover_season", season)   # first run: nothing to roll yet
        return False
    if last == season:
        return False
    db.run("UPDATE people SET grade = CASE grade WHEN '12' THEN 'unc' WHEN 'unc' THEN 'unc' "
           "ELSE CAST(CAST(grade AS INTEGER) + 1 AS TEXT) END WHERE grade IS NOT NULL")
    set_setting(db, "last_rollover_season", season)
    return True


def nightly(db):
    out = {}
    def gen_bank(db):   # Generate: the outside bank fetched again if it changed; generated PDFs dropped at a new season
        from . import gen, genapi
        return {"sync": gen.sync(), "season_cleanup": genapi.season_cleanup(db)}
    for name, fn in (("backup", backup), ("images", clean_images), ("gen", gen_bank)):
        try:
            out[name] = fn(db)
        except Exception as e:
            out[name] = "failed: " + repr(e)
    db.run("DELETE FROM signin_failures WHERE at < ?", iso(now() - timedelta(days=1)))
    return out
