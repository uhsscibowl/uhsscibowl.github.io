"""CI and maintenance helpers that need TeX but no secrets (so they run before setup, too):

    modal run share/backend/ci.py::selftest     backend tests in the deploy image, incl. PDF compiles
    modal run share/backend/ci.py::previews     re-render the Settings font pills into share/img/fonts
"""
from pathlib import Path

import sys
from pathlib import Path as _P

import modal

sys.path.insert(0, str(_P(__file__).resolve().parent))
from app import image

HERE = Path(__file__).resolve().parent
ci = modal.App("roundshare-ci", image=image)


@ci.function(cpu=1.0, memory=2048, timeout=900)
def selftest():
    """The backend tests, including a one-packet PDF compile, inside the deployed image."""
    import subprocess
    import sys
    r = subprocess.run([sys.executable, "-m", "pytest", "-q", "/root/tests"], cwd="/root", capture_output=True,
                       text=True, env={"PYTHONPATH": "/root", "ROUNDSHARE_TEX": "1", "PATH": "/usr/bin:/bin:/usr/local/bin",
                                       "ROUNDSHARE_DATA": "/tmp/rsdata", "ROUNDSHARE_PEPPER": "test", "HOME": "/tmp"})
    print(r.stdout[-6000:], r.stderr[-3000:])
    if r.returncode != 0:
        raise SystemExit(f"tests failed ({r.returncode})")


@ci.function(cpu=1.0, memory=2048, timeout=900)
def font_previews():
    """Render "Aa" in each of the ten PDF fonts as SVG, for the Settings pills."""
    import os
    import subprocess
    import tempfile
    import shutil
    out = {}
    with tempfile.TemporaryDirectory() as d:
        shutil.copy("/root/ScienceBowl.cls", d)
        for fam in ("serif", "sans"):
            for n in range(1, 6):
                tex = ("\\documentclass[unbolded]{ScienceBowl}\n" f"\\FontFamily{{{fam}}}\\FontNumber{{{n}}}\\LoadFonts\n"
                       "\\pagestyle{empty}\n\\begin{document}\n\\fontsize{40}{48}\\selectfont Aa\\,$x^2$\n\\end{document}\n")
                # ScienceBowl.cls begins the document in \compile, so use a minimal wrapper instead
                tex = tex.replace("\\begin{document}", "\\makeatletter\\let\\compile\\relax\\makeatother\\begin{document}")
                name = f"{fam}{n}"
                with open(os.path.join(d, name + ".tex"), "w") as f:
                    f.write(tex)
                subprocess.run(["latex", "-interaction=nonstopmode", name + ".tex"], cwd=d, capture_output=True)
                subprocess.run(["dvisvgm", "--no-fonts", "--exact-bbox", "-o", name + ".svg", name + ".dvi"], cwd=d,
                               capture_output=True)
                p = os.path.join(d, name + ".svg")
                if os.path.exists(p):
                    out[name] = open(p, "rb").read()
                else:
                    log = open(os.path.join(d, name + ".log"), errors="replace").read() if os.path.exists(
                        os.path.join(d, name + ".log")) else ""
                    print(name, "failed", log[log.find("!"):][:600])
    return out


@ci.function(cpu=1.0, memory=2048, timeout=900)
def compile_tex_zip(data: bytes) -> bytes:
    """Compile a TeX export ZIP and return Main.pdf (used to check the class and fonts)."""
    import io
    import os
    import subprocess
    import tempfile
    import zipfile
    with tempfile.TemporaryDirectory() as d:
        zipfile.ZipFile(io.BytesIO(data)).extractall(d)
        r = subprocess.run(["latexmk", "-pdf", "-interaction=nonstopmode", "-halt-on-error", "Main.tex"], cwd=d,
                           capture_output=True, text=True)
        pdf = os.path.join(d, "Main.pdf")
        if not os.path.exists(pdf):
            log = open(os.path.join(d, "Main.log"), errors="replace").read()
            raise RuntimeError(log[log.find("\n!"):][:2000])
        return open(pdf, "rb").read()


@ci.local_entrypoint()
def previews(out: str = str(HERE.parent / "img" / "fonts")):
    import os
    os.makedirs(out, exist_ok=True)
    for name, data in font_previews.remote().items():
        with open(os.path.join(out, name + ".svg"), "wb") as f:
            f.write(data)
        print("wrote", name)


@ci.local_entrypoint()
def texcheck(fonts: str = "serif1,sans1,sans2,sans3,sans4"):
    """Compile the appendix packet in each font and print the first LaTeX error of any that fail."""
    import os
    import sys
    import tempfile
    sys.path.insert(0, str(HERE))
    os.environ.setdefault("ROUNDSHARE_PEPPER", "x")
    import ScienceBowl as SB
    from roundshare import exporter, importer
    from roundshare.db import Local, set_db
    from roundshare.migrations import migrate
    d = tempfile.mkdtemp()
    db = Local(os.path.join(d, "t.sqlite"))
    set_db(db)
    migrate(db)
    rows = SB.read_csv(str(HERE / "tests" / "appendix.csv"))
    pkt = {"id": 1, "name": "Fonts", "level": "HS", "school_name": "Example High", "school_slug": "example",
           "first_published_at": None, "published_at": None, "difficulty": None, "print_difficulty": 0,
           "contacts": ["a.b"], "questions": [importer.row_to_question(r)[0] for r in rows]}
    for f in fonts.split(","):
        z = exporter.tex_zip(db, [pkt], exporter.clean_settings({"font": f}))
        try:
            pdf = compile_tex_zip.remote(z)
            print(f, "OK", len(pdf), "bytes")
        except Exception as e:
            print(f, "FAILED:\n", str(e)[:1500])
