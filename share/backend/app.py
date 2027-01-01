"""Modal app for the roundshare backend.

    modal deploy share/backend/app.py          (CI does this on every push that touches the project)
    modal run share/backend/ci.py::selftest    (the tests, with PDF compiles, in the TeX image; CI runs it first)

Two images: a slim one (no TeX) for the web API and background jobs, so containers start in
a second or two, and a TeX Live image used only by `tex_compile`.
"""
from pathlib import Path

import modal

HERE = Path(__file__).resolve().parent
DOCS = HERE.parent / "docs"
APP_NAME = "roundshare"

PIP = ["fastapi[standard]==0.115.*", "httpx==0.28.*", "pillow==11.*", "pytest==8.*", "pynacl==1.5.*"]
TEX = ["texlive-latex-base", "texlive-latex-recommended", "texlive-latex-extra", "texlive-fonts-recommended",
       "texlive-fonts-extra", "texlive-science", "texlive-pictures", "texlive-plain-generic", "latexmk", "qpdf",
       "lmodern", "cm-super"]


def with_code(img):
    return (img.env({"ROUNDSHARE_DATA": "/data", "PYTHONPATH": "/root"})
            .add_local_dir(HERE / "roundshare", "/root/roundshare", ignore=["__pycache__"])
            .add_local_dir(HERE / "tests", "/root/tests", ignore=["__pycache__"])
            .add_local_file(HERE / "ScienceBowl.py", "/root/ScienceBowl.py")
            .add_local_file(HERE / "ScienceBowl.cls", "/root/ScienceBowl.cls")
            .add_local_file(DOCS / "Subcategories.json", "/root/docs/Subcategories.json")
            .add_local_file(DOCS / "Discord.md", "/root/docs/Discord.md")
            .add_local_file(HERE / "app.py", "/root/app.py"))   # so ci.py, manage.py and diag.py import it remotely


slim = with_code(modal.Image.debian_slim(python_version="3.12").pip_install(*PIP))
# Debian trixie: TeX Live 2024 (ScienceBowl.cls needs expl3 from 2023 or later)
tex = with_code(modal.Image.from_registry("python:3.12-slim-trixie").apt_install(*TEX).pip_install(*PIP))
image = tex   # the image the CI tests run in

app = modal.App(APP_NAME, image=slim)
volume = modal.Volume.from_name("roundshare-data", create_if_missing=True)
state = modal.Dict.from_name("roundshare-state", create_if_missing=True)
secret = modal.Secret.from_name("roundshare")
pepper = modal.Secret.from_name("roundshare-pepper")   # separate, so it can be rotated alone
discord = modal.Secret.from_name("roundshare-discord")   # the Discord bot: DISCORD_APP_ID, DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN
COMMON = dict(volumes={"/data": volume}, secrets=[secret, pepper, discord])
# The AI jobs start from a memory snapshot with the backend already imported (a faster cold start), and stay warm two
# minutes after each run, so a second check or import in a row starts at once.
JOB = dict(enable_memory_snapshot=True, scaledown_window=120)

with slim.imports():   # imported here, before the snapshot is taken
    import fastapi  # noqa: F401
    import httpx  # noqa: F401
    import roundshare.ai  # noqa: F401
    import roundshare.api  # noqa: F401


def boot():
    """Wire the Volume, the shared Dict and the TeX compiler into the backend modules."""
    from roundshare import exporter, shared, storage

    def reload():
        try:
            volume.reload()
        except Exception:
            pass

    storage.hooks["commit"] = volume.commit
    storage.hooks["reload"] = reload
    shared.store["dict"] = state
    exporter.hooks["compile"] = tex_compile.remote


# Containers stay warm for 20 minutes after the last request (billed at the small idle
# reservation below), so a session never waits for a cold start after the first request.
# the web API also starts from a memory snapshot (its first request after a quiet spell waits less)
@app.function(**COMMON, cpu=0.25, memory=512, timeout=600, scaledown_window=1200, enable_memory_snapshot=True)
@modal.concurrent(max_inputs=40)
@modal.asgi_app()
def web():
    boot()
    from roundshare import api
    api.jobs["check"] = lambda qid, pid, job, gemma=False: check_job.spawn(qid, pid, job, gemma)
    api.jobs["review"] = lambda rid, pid, settings: review_job.spawn(rid, pid, settings)
    api.jobs["precompile"] = lambda pid, person_id=None: precompile_job.spawn(pid, person_id)
    api.jobs["import"] = lambda token, pid, text, heavy: import_job.spawn(token, pid, text, heavy)
    return api.app


@app.function(image=tex, cpu=1.0, memory=2048, timeout=600, scaledown_window=300)
def tex_compile(files: dict, mains: list) -> dict:
    """Compile a TeX project ({path: bytes}); returns {main: pdf bytes}."""
    from roundshare import exporter
    return exporter.compile_files(files, mains)


@app.function(**COMMON, **JOB, cpu=0.125, memory=512, timeout=600)
def check_job(qid: str, person_id: int, job: str, gemma: bool = False):
    boot()
    from roundshare import ai
    ai.run_check(qid, person_id, job, gemma)


@app.function(**COMMON, cpu=0.125, memory=1024, timeout=1800)
def review_job(review_id: int, packet_id: int, settings: dict):
    boot()
    from roundshare import ai
    ai.run_review(review_id, packet_id, settings)


@app.function(**COMMON, **JOB, cpu=0.125, memory=512, timeout=1800)
def import_job(token: str, person_id: int, text: str, heavy: bool):
    boot()
    from roundshare import api
    api.run_import(token, person_id, text, heavy)


@app.function(**COMMON, cpu=0.25, memory=512, timeout=600)
def precompile_job(packet_id: int, person_id: int | None = None):
    boot()
    from roundshare import api
    api.precompile(packet_id, person_id)


@app.function(**COMMON, cpu=0.25, memory=1024, timeout=1800,
              schedule=modal.Cron("15 3 * * *", timezone="America/Los_Angeles"))
def nightly():
    boot()
    from roundshare import maintenance
    from roundshare.db import get_db
    print(maintenance.nightly(get_db()))


# 6 PM Pacific every day: Discord reminders (two days before a roundshare is due), the summary (the day after), and
# tidying packet discussion channels.
@app.function(**COMMON, cpu=0.125, memory=256, timeout=900, schedule=modal.Cron("0 18 * * *", timezone="America/Los_Angeles"))
def evening():
    boot()
    from roundshare import discordbot
    from roundshare.db import get_db
    if discordbot.enabled():
        print(discordbot.evening(get_db()))


# Every 10 minutes: scrim voice channels open, get their reminder, and are deleted on time; /destroy.
@app.function(**COMMON, cpu=0.125, memory=256, timeout=300, schedule=modal.Cron("*/10 * * * *", timezone="America/Los_Angeles"))
def ticks():
    boot()
    from roundshare import discordbot
    from roundshare.db import get_db
    if discordbot.enabled():
        db = get_db()
        if db.one("SELECT 1 FROM scrims WHERE done = 0 LIMIT 1"):
            discordbot.scrim_tick(db)
        discordbot.destroy_tick(db)


# During the hours schools use the site (admin setting "warm_hours", Pacific time, e.g. "15-1"; empty turns it off),
# one web container stays up, so the first visit of the day doesn't wait for a container to start (about 2 seconds).
# A container kept up costs about 1.6 cents an hour of the Modal credit: 15-1 (3 PM to 1 AM) is about $5 a month.
@app.function(**COMMON, cpu=0.125, memory=256, timeout=120, schedule=modal.Cron("2 * * * *", timezone="America/Los_Angeles"))
def keep_warm():
    boot()
    from datetime import datetime
    from zoneinfo import ZoneInfo
    from roundshare.db import get_db
    from roundshare.util import all_settings
    hours = str(all_settings(get_db()).get("warm_hours") or "").strip()
    warm = False
    if "-" in hours:
        a, b = (int(x) for x in hours.split("-", 1))
        h = datetime.now(ZoneInfo("America/Los_Angeles")).hour
        warm = a <= h < b if a <= b else (h >= a or h < b)
    modal.Function.from_name(APP_NAME, "web").autoscaler.update(min_containers=1 if warm else 0)
    print("keep_warm:", hours or "off", "->", warm)
