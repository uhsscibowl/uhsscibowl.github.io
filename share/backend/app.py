"""Modal app for the roundshare backend.

    modal deploy share/backend/app.py          (CI does this on every push that touches the project)
    modal run share/backend/ci.py::selftest    (the tests, with a PDF compile, in the same image; CI runs it first)
"""
from pathlib import Path

import modal

HERE = Path(__file__).resolve().parent
DOCS = HERE.parent / "docs"
APP_NAME = "roundshare"

TEX = ["texlive-latex-base", "texlive-latex-recommended", "texlive-latex-extra", "texlive-fonts-recommended",
       "texlive-fonts-extra", "texlive-science", "texlive-pictures", "texlive-plain-generic", "latexmk", "qpdf",
       "lmodern", "cm-super"]

image = (
    # Debian trixie: TeX Live 2024 (ScienceBowl.cls needs expl3 from 2023 or later)
    modal.Image.from_registry("python:3.12-slim-trixie")
    .apt_install(*TEX)
    .pip_install("fastapi[standard]==0.115.*", "httpx==0.28.*", "pillow==11.*", "pytest==8.*")
    .env({"ROUNDSHARE_DATA": "/data", "PYTHONPATH": "/root"})
    .add_local_dir(HERE / "roundshare", "/root/roundshare", ignore=["__pycache__"])
    .add_local_dir(HERE / "tests", "/root/tests", ignore=["__pycache__"])
    .add_local_file(HERE / "ScienceBowl.py", "/root/ScienceBowl.py")
    .add_local_file(HERE / "ScienceBowl.cls", "/root/ScienceBowl.cls")
    .add_local_file(DOCS / "AIPrompts.md", "/root/docs/AIPrompts.md")
    .add_local_file(DOCS / "Subcategories.json", "/root/docs/Subcategories.json")
    .add_local_file(HERE / "app.py", "/root/app.py")   # so ci.py and manage.py can import it remotely
)

app = modal.App(APP_NAME, image=image)
volume = modal.Volume.from_name("roundshare-data", create_if_missing=True)
state = modal.Dict.from_name("roundshare-state", create_if_missing=True)
secret = modal.Secret.from_name("roundshare")
pepper = modal.Secret.from_name("roundshare-pepper")   # separate, so it can be rotated alone
COMMON = dict(volumes={"/data": volume}, secrets=[secret, pepper])


def boot():
    """Wire the Volume and the shared Dict into the backend modules."""
    from roundshare import shared, storage

    def reload():
        try:
            volume.reload()
        except Exception:
            pass

    storage.hooks["commit"] = volume.commit
    storage.hooks["reload"] = reload
    shared.store["dict"] = state


@app.function(**COMMON, cpu=0.25, memory=1024, timeout=600, scaledown_window=120)
@modal.concurrent(max_inputs=40)
@modal.asgi_app()
def web():
    boot()
    from roundshare import api
    api.jobs["check"] = lambda qid, pid, job: check_job.spawn(qid, pid, job)
    api.jobs["review"] = lambda rid, pid, vis: review_job.spawn(rid, pid, vis)
    api.jobs["precompile"] = lambda pid: precompile_job.spawn(pid)
    return api.app


@app.function(**COMMON, cpu=0.125, memory=512, timeout=600)
def check_job(qid: str, person_id: int, job: str):
    boot()
    from roundshare import ai
    ai.run_check(qid, person_id, job)


@app.function(**COMMON, cpu=0.125, memory=1024, timeout=900)
def review_job(review_id: int, packet_id: int, visible: list):
    boot()
    from roundshare import ai
    ai.run_review(review_id, packet_id, visible)


@app.function(**COMMON, cpu=0.5, memory=1024, timeout=600)
def precompile_job(packet_id: int):
    boot()
    from roundshare import api
    api.precompile(packet_id)


@app.function(**COMMON, cpu=0.25, memory=1024, timeout=1800,
              schedule=modal.Cron("15 3 * * *", timezone="America/Los_Angeles"))
def nightly():
    boot()
    from roundshare import maintenance
    from roundshare.db import get_db
    print(maintenance.nightly(get_db()))
