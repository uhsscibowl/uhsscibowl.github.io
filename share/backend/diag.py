"""Diagnostics inside Modal, with the real secrets (timings only; never prints keys):

    modal run share/backend/diag.py::ai        model availability, latency, streaming
    modal run share/backend/diag.py::db        Turso round-trip times
"""
import sys
from pathlib import Path as _P

import modal

sys.path.insert(0, str(_P(__file__).resolve().parent))
from app import pepper, secret, slim  # noqa: E402

app = modal.App("roundshare-diag", image=slim)
FN = dict(secrets=[secret, pepper], timeout=900)


@app.function(**FN)
def ai(models: str = ""):
    import json
    import os
    import time
    import httpx
    G = "https://generativelanguage.googleapis.com/v1beta"
    key = os.environ["GEMINI_API_KEY"]
    hdr = {"x-goog-api-key": key}
    user = json.dumps({"level": "HS", "type": "TOSS-UP", "subject": "Physics", "kind": "SA",
                       "stem": "A rock is dropped from the top of a 20 meter tall building. How long, in seconds, does it take to hit the ground?",
                       "options": [], "answer": "2", "accept": [], "reject": [], "notes": "", "parts": []})
    prompt = "Check this Science Bowl question for correctness in two sentences, then output JSON {\"verdict\": ...}.\n" + user

    # 1. which models exist for this key
    r = httpx.get(f"{G}/models?pageSize=200", headers=hdr, timeout=30)
    names = [m["name"].split("/")[-1] for m in r.json().get("models", [])]
    print("models listed:", len(names))
    print(" ", ", ".join(n for n in names if any(k in n for k in ("gemma", "gemini-4", "gemini-3", "gemini-2.5", "decision"))))

    def gen(model, cfg=None, stream=False):
        body = {"contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"maxOutputTokens": 800, "temperature": 0.2, **(cfg or {})}}
        t0 = time.time()
        if not stream:
            r = httpx.post(f"{G}/models/{model}:generateContent", json=body, headers=hdr, timeout=180)
            dt = time.time() - t0
            if r.status_code != 200:
                return f"{r.status_code} {r.text[:160]}"
            u = r.json().get("usageMetadata", {})
            return f"{dt:5.1f}s  out={u.get('candidatesTokenCount')} think={u.get('thoughtsTokenCount')}"
        first = None
        chunks = 0
        with httpx.stream("POST", f"{G}/models/{model}:streamGenerateContent?alt=sse", json=body, headers=hdr, timeout=180) as r:
            if r.status_code != 200:
                r.read()
                return f"{r.status_code} {r.text[:160]}"
            for line in r.iter_lines():
                if line.startswith("data:"):
                    d = json.loads(line[5:])
                    for c in d.get("candidates", [])[:1]:
                        for p in c.get("content", {}).get("parts", []):
                            if p.get("text") and not p.get("thought"):
                                chunks += 1
                                if first is None:
                                    first = time.time() - t0
        return f"{time.time() - t0:5.1f}s total, first visible text {first if first is None else round(first, 1)}s, {chunks} chunks"

    tests = [m for m in (models.split(",") if models else
             ["gemma-4-31b-it", "gemma-4-26b-it", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash",
              "gemini-3-flash", "gemini-3.8-flash", "gemini-4-hydrogen", "gemini-4-carbon"])]
    for m in tests:
        print(f"\n{m}")
        print("  plain           ", gen(m))
        if m.startswith("gemma"):
            print("  thinking low    ", gen(m, {"thinkingConfig": {"thinkingLevel": "low"}}))
            print("  thinking budget0", gen(m, {"thinkingConfig": {"thinkingBudget": 0}}))
            print("  stream          ", gen(m, stream=True))
            print("  stream low      ", gen(m, {"thinkingConfig": {"thinkingLevel": "low"}}, stream=True))

    # 2. Decisions API
    for i in range(2):
        t0 = time.time()
        r = httpx.post(f"{G}/decisions", headers=hdr, timeout=180, json={
            "model": "gemini-decision-1", "input": user,
            "questions": {"type": {"type": "choice", "instructions": "Toss-up or bonus?", "criteria": {"TOSS-UP": "", "BONUS": ""}},
                          "difficulty": {"type": "choice", "instructions": "Which round?", "criteria": {"RR": "", "Early DE": "", "Mid DE": "", "Late DE": ""}}}})
        print(f"\ndecisions #{i + 1}: {time.time() - t0:.1f}s  {r.status_code}  {r.text[:200]}")

    # 3. Groq
    gk = os.environ.get("GROQ_API_KEY")
    if gk:
        r = httpx.get("https://api.groq.com/openai/v1/models", headers={"Authorization": f"Bearer {gk}"}, timeout=30)
        ids = sorted(m["id"] for m in r.json().get("data", []))
        print("\ngroq models:", ", ".join(ids))
        for m in ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"]:
            t0 = time.time()
            body = {"model": m, "messages": [{"role": "user", "content": prompt}], "max_completion_tokens": 800, "temperature": 0.2}
            if "gpt-oss" in m:
                body.update(reasoning_effort="low", include_reasoning=False)
            r = httpx.post("https://api.groq.com/openai/v1/chat/completions", json=body,
                           headers={"Authorization": f"Bearer {gk}"}, timeout=120)
            lim = {k: v for k, v in r.headers.items() if k.startswith("x-ratelimit-limit")}
            print(f"  {m}: {time.time() - t0:.1f}s {r.status_code} {lim if r.status_code == 200 else r.text[:150]}")


@app.function(**FN)
def db():
    import time
    from roundshare.db import get_db
    d = get_db()
    for i in range(5):
        t0 = time.time()
        d.one("SELECT 1 AS x")
        print(f"query {i}: {1000 * (time.time() - t0):.0f} ms")
    t0 = time.time()
    with d.tx() as t:
        for _ in range(5):
            t.one("SELECT COUNT(*) AS n FROM people")
    print(f"tx with 5 statements: {1000 * (time.time() - t0):.0f} ms")
    from roundshare import shared
    import modal as m
    shared.store["dict"] = m.Dict.from_name("roundshare-state", create_if_missing=True)
    t0 = time.time()
    for _ in range(5):
        shared.get("x")
    print(f"5 Dict gets: {1000 * (time.time() - t0):.0f} ms")


@app.function(**FN)
def where():
    import os
    import time
    import httpx
    print({k: v for k, v in os.environ.items() if k.startswith("MODAL_") and ("REGION" in k or "CLOUD" in k)})
    url = os.environ["TURSO_DATABASE_URL"].replace("libsql://", "https://")
    print("db host:", url.split("//")[1])
    org, tok = os.environ.get("TURSO_ORG"), os.environ.get("TURSO_PLATFORM_TOKEN")
    r = httpx.get(f"https://api.turso.tech/v1/organizations/{org}/databases/{os.environ.get('TURSO_DATABASE_NAME', 'roundshare')}",
                  headers={"Authorization": f"Bearer {tok}"}, timeout=20).json()
    db = r.get("database", {})
    print("db regions:", db.get("regions"), "primary:", db.get("primaryRegion"), "group:", db.get("group"))
    g = httpx.get(f"https://api.turso.tech/v1/organizations/{org}/groups", headers={"Authorization": f"Bearer {tok}"}, timeout=20).json()
    print("groups:", [(x.get("name"), x.get("primary"), x.get("locations")) for x in g.get("groups", [])])
    c = httpx.Client(timeout=10)
    for host in [url, "https://api.turso.tech"]:
        ts = []
        for _ in range(4):
            t0 = time.time(); c.get(host + "/health" if host == url else host); ts.append(round(1000 * (time.time() - t0)))
        print(host, ts)
    print(httpx.get("https://ipinfo.io/json", timeout=10).json().get("region"))


@app.function(**FN)
def mktest():
    """A throwaway school + captain for timing (remove with rmtest)."""
    from roundshare import auth
    from roundshare.db import get_db
    from roundshare.util import iso
    db = get_db()
    db.run("INSERT OR IGNORE INTO schools (name, slug, created_at) VALUES ('zz timing', 'zz-timing', ?)", iso())
    sid = db.one("SELECT id FROM schools WHERE slug = 'zz-timing'")["id"]
    db.run("INSERT OR IGNORE INTO people (school_id, username, role, discord, created_at) VALUES (?, 'zztiming', 'captain', 'zz', ?)", sid, iso())
    pid = db.one("SELECT id FROM people WHERE username = 'zztiming'")["id"]
    print("CODE", auth.issue_code(db, pid))


@app.function(**FN)
def rmtest():
    from roundshare.db import get_db
    db = get_db()
    s = db.one("SELECT id FROM schools WHERE slug = 'zz-timing'")
    p = db.one("SELECT id FROM people WHERE username = 'zztiming'")
    if not s:
        return print("nothing to remove")
    pk = [r["id"] for r in db.all("SELECT id FROM packets WHERE school_id = ?", s["id"])]
    for x in pk:
        for t in ("questions", "packet_editors", "packet_audience", "packet_tags", "packet_reviews", "pdf_cache"):
            db.run(f"DELETE FROM {t} WHERE packet_id = ?", x)
    db.run("DELETE FROM packets WHERE school_id = ?", s["id"])
    if p:
        for t, c in (("ai_usage", "person_id"), ("contributors", "person_id"), ("compile_log", "person_id")):
            db.run(f"DELETE FROM {t} WHERE {c} = ?", p["id"])
        db.run("DELETE FROM deleted_questions WHERE deleted_by = ?", p["id"])
        db.run("DELETE FROM people WHERE id = ?", p["id"])
    db.run("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM packet_tags)")
    db.run("DELETE FROM schools WHERE id = ?", s["id"])
    print("removed")


@app.function(**FN)
def settings():
    """Which settings are stored (and so override the code's defaults)."""
    from roundshare.db import get_db
    for r in get_db().all("SELECT key FROM settings ORDER BY key"):
        print(r["key"])
