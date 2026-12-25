"""Local development: the API on http://localhost:8787 with a SQLite file and a local data folder.

    pip install -r share/backend/requirements-dev.txt
    python share/backend/dev.py            (prints a dev admin code the first time)

Then serve the static site (e.g. `python -m http.server 8000` in the repository root) and open
http://localhost:8000/share/?api=http://localhost:8787  (the ?api= choice is remembered).
AI calls work if GEMINI_API_KEY / GROQ_API_KEY are set in the environment.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ROUNDSHARE_SQLITE", os.path.join(HERE, "dev.sqlite"))
os.environ.setdefault("ROUNDSHARE_DATA", os.path.join(HERE, "dev-data"))
os.environ.setdefault("ROUNDSHARE_PEPPER", "dev-pepper")
sys.path.insert(0, HERE)

from roundshare import auth, maintenance  # noqa: E402
from roundshare.db import get_db  # noqa: E402
from roundshare.migrations import migrate  # noqa: E402

def fake_ai():
    """ROUNDSHARE_FAKE_AI=1: canned, slowly streamed answers instead of real models (UI testing)."""
    import json
    import time
    from roundshare import ai
    os.environ.setdefault("GEMINI_API_KEY", "fake")
    reply = json.dumps({"verdict": "Minor Issues", "feedback": "The answer should be exact: $\\frac{10\\sqrt{2}}{7}$ seconds.\n\n"
                        "House style: write \"20-meter-tall\".", "answer": "$\\frac{10\\sqrt{2}}{7}$", "also_accept": []})
    thoughts = "The rock falls 20 meters from rest, so t = sqrt(2h/g) = sqrt(40/9.8), which is not 2 exactly. " * 3

    def review_reply(user):
        """A canned packet review: tidy the first question, suggest a rewording of the second, rate the packet."""
        qs = json.loads(user)["questions"]
        changes = []
        if qs:
            changes.append({"ref": qs[0]["ref"], "kinds": ["style"], "fields": {"stem": qs[0]["stem"].rstrip(" ?") + "?"},
                            "reason": "The question should end with a question mark."})
        if len(qs) > 1:
            changes.append({"ref": qs[1]["ref"], "kinds": ["clarity"], "fields": {"stem": "In one sentence: " + qs[1]["stem"]},
                            "reason": "The question is clearer when it says what is asked first."})
        return json.dumps({"changes": changes, "difficulty": {"packet": "Mid DE", "questions": []},
                           "cannot": [{"ref": None, "note": "Images were not checked."}], "summary": "Mostly clean."})

    def call(model, m, system, user, image=None, temperature=0.2, max_tokens=1500, on_text=None, on_thought=None, key=0):
        if system.startswith("You are the head editor"):
            return review_reply(user), 9000, None
        if system.startswith(("You split raw", "You convert raw", "Convert raw")):   # AI import: one short answer per paragraph
            paras = [x.strip() for x in user.split("\n\n") if x.strip() and not x.startswith("===")]
            return json.dumps([{"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": x[:300], "answer": "NEWTON"}
                               for x in paras[-5:]]), 2000, None
        for i in range(0, len(thoughts), 20):
            time.sleep(0.03)
            if on_thought:
                on_thought(thoughts[:i + 20])
        for i in range(0, len(reply), 12):
            time.sleep(0.05)
            if on_text:
                on_text(reply[:i + 12])
        return reply, 3000, None
    ai.call = call
    ai.classify = lambda db, q, user: {"type": None, "subject": "Physics" if q["subject"] != "Physics" else None,
                                       "subcategory": "Mechanics", "difficulty": "Early DE",
                                       "neg_bait": 0.15 if q["type"] == "TOSS-UP" else None}


if __name__ == "__main__":
    import uvicorn
    if os.environ.get("ROUNDSHARE_FAKE_AI"):
        fake_ai()
    db = get_db()
    migrate(db)
    maintenance.rollover(db)
    code = auth.ensure_admin_code(db)
    if code:
        print("\n  DEV ADMIN CODE:", code, "\n", flush=True)
    uvicorn.run("roundshare.api:app", host="127.0.0.1", port=int(os.environ.get("PORT", 8787)), reload=False)
