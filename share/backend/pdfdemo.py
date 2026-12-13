"""Renders the tutorial's PDF picture (share/img/tutorial/pdf.png) from a packet JSON file:

    modal run share/backend/pdfdemo.py --packet demo-packet.json
"""
import json
import os
import sys
from pathlib import Path

import modal

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from ci import ci, compile_tex_zip  # noqa: E402

app = ci


@app.local_entrypoint()
def main(packet: str, out: str = str(HERE.parent / "img" / "tutorial" / "pdf.png")):
    import tempfile
    os.environ.setdefault("ROUNDSHARE_PEPPER", "x")
    from roundshare import exporter
    from roundshare.db import Local, set_db
    from roundshare.migrations import migrate
    db = Local(os.path.join(tempfile.mkdtemp(), "p.sqlite"))
    set_db(db)
    migrate(db)
    p = json.load(open(packet, encoding="utf-8"))
    pkt = {"id": 1, "name": p["name"], "level": "HS", "school_name": "University", "school_slug": "university",
           "first_published_at": "2026-11-20T18:00:00Z", "published_at": None, "difficulty": p.get("difficulty"),
           "print_difficulty": 1, "contacts": ["timothyc."], "questions": [q for q in p["questions"] if q["stem"]]}
    z = exporter.tex_zip(db, [pkt], exporter.clean_settings({"date": True, "difficulty": True}))
    pdf = compile_tex_zip.remote(z)
    import pymupdf
    doc = pymupdf.open(stream=pdf, filetype="pdf")
    pix = doc[0].get_pixmap(dpi=150)
    pix.save(out)
    print("wrote", out, pix.width, "x", pix.height)
