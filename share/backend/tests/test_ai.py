"""The AI pipeline with fake providers: check (streaming, fallback, budget), classification mapping,
paste parsing and packet review."""
import json

import pytest

from roundshare import ai, shared
from roundshare.db import Local, set_db
from roundshare.migrations import migrate
from roundshare.util import iso


@pytest.fixture()
def db(tmp_path, monkeypatch):
    d = Local(str(tmp_path / "ai.sqlite"))
    set_db(d)
    migrate(d)
    monkeypatch.setenv("GEMINI_API_KEY", "fake")
    monkeypatch.setenv("GROQ_API_KEY", "fake")
    shared._local.clear()
    t = iso()
    d.run("INSERT INTO schools (name, slug, created_at) VALUES ('S', 's', ?)", t)
    d.run("INSERT INTO people (school_id, username, role, created_at) VALUES (1, 'cap', 'captain', ?)", t)
    d.run("INSERT INTO packets (school_id, name, level, created_at, updated_at) VALUES (1, 'P', 'HS', ?, ?)", t, t)
    d.run("INSERT INTO questions (id, packet_id, position, type, subject, kind, stem, answer, created_at, updated_at) "
          "VALUES ('q1aaaaaa', 1, 1024, 'TOSS-UP', 'Physics', 'SA', 'How long does a rock take to fall 20 meters?', '2', ?, ?)", t, t)
    return d


REPLY = json.dumps({"verdict": "Major Issues", "feedback": "The fall time is $\\sqrt{40/9.8}$ seconds.",
                    "answer": "$\\frac{10\\sqrt{2}}{7}$", "also_accept": []})


def test_check_streams_and_saves(db, monkeypatch):
    calls = []

    def fake_call(model, m, system, user, image=None, temperature=0.2, max_tokens=1500, on_text=None, on_thought=None, key=0):
        calls.append(model)
        if system.startswith("You check the answer key"):   # the second opinion: this one finds the key right
            return json.dumps({"key_correct": model.endswith("20b"), "answer": "2", "work": "t = sqrt(40/9.8)"}), 500, None
        if on_thought:
            on_thought("Fall time t = sqrt(2h/g).")
        if model == "openai/gpt-oss-120b":
            raise ai.ModelFailed("429")
        for i in range(0, len(REPLY), 7):
            if on_text:
                on_text(REPLY[:i + 7])
        return REPLY, 3400, None

    monkeypatch.setattr(ai, "call", fake_call)
    monkeypatch.setattr(ai, "classify", lambda db_, q, user: {"type": "BONUS", "subject": None, "subcategory": "Mechanics",
                                                              "difficulty": "Mid DE", "neg_bait": 0.15})
    st = ai.run_check("q1aaaaaa", 1, "job")
    assert st["done"] and not st["error"]
    assert calls[:2] == ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]
    row = db.one("SELECT * FROM questions WHERE id = 'q1aaaaaa'")
    assert row["check_verdict"] == "Major Issues" and json.loads(row["check_also_accept"]) == []
    assert row["check_model"] == "openai/gpt-oss-20b" and row["check_thoughts"].startswith("Fall time")
    assert json.loads(row["check_answer"]) == "$\\frac{10\\sqrt{2}}{7}$"
    assert row["check_type"] == "BONUS" and row["check_subcategory"] == "Mechanics" and row["check_neg_bait"] == 0.15
    # the key was called wrong, so two other models solved it: one agreed with the key (a dispute, the claim stands)
    dispute = json.loads(row["check_dispute"])
    assert [d["key_correct"] for d in dispute] == [False, True] or [d["key_correct"] for d in dispute] == [True, False]
    assert ai.person_usage(db, 1)["tokens"] == 3400 + 500 * len(dispute)
    assert shared.get(ai.check_state_key("q1aaaaaa"))["done"]


def test_bad_json_retries_once(db, monkeypatch):
    replies = iter(["not json at all", REPLY])
    monkeypatch.setattr(ai, "call", lambda *a, **k: (next(replies), 1000, None) if not a[2].startswith("You check") else ('{"key_correct": false}', 0, None))
    monkeypatch.setattr(ai, "classify", lambda *a: None)
    st = ai.run_check("q1aaaaaa", 1, "job")
    assert st["verdict"] == "Major Issues"
    assert ai.person_usage(db, 1)["tokens"] == 2000


def test_budget_blocks(db):
    db.run("INSERT INTO ai_usage (person_id, day, tokens, requests) VALUES (1, ?, ?, 17)", __import__("roundshare.util", fromlist=["pt_day"]).pt_day(), __import__("roundshare.util", fromlist=["DEFAULT_SETTINGS"]).DEFAULT_SETTINGS["ai_user_daily_tokens"])
    assert ai.budget_state(db, 1)["reason"] == "budget"


def test_minute_rule(db):
    ai.mark_check_started(db, 1)
    st = ai.budget_state(db, 1)
    assert st["reason"] == "minute" and 0 < st["wait"] <= 61


def test_classification_mapping(db, monkeypatch):
    class R:
        status_code = 200

        def raise_for_status(self):
            pass

        def json(self):
            return {"answers": {
                "type": {"probabilities": {"TOSS-UP": 0.2, "BONUS": 0.8}},
                "subcategory": {"probabilities": {"Chemistry: Kinetics": 0.6, "Physics: Mechanics": 0.4}},
                "difficulty": {"probabilities": {"RR": 0.1, "Early DE": 0.6, "Mid DE": 0.2, "Late DE": 0.1}},
                "neg_bait": {"probabilities": {
                    "0.0: No meaningful incentive to interrupt incorrectly.": 0.5,
                    "0.1-0.2: Minor temptation; experienced players generally wait.": 0.5}}},
                "usage": {"total_tokens": 1500}}

    sent = {}

    def fake_post(url, json=None, headers=None, timeout=None):
        sent.update(json)
        return R()

    monkeypatch.setattr(ai.httpx, "post", fake_post)
    q = {"type": "TOSS-UP", "kind": "SA", "subject": "Physics", "subcategory": "Mechanics"}
    out = ai.classify(db, q, "{}")
    assert sent["input"] == "{}" and "criteria" in sent["questions"]["subcategory"]
    assert "Energy: Computing" in sent["questions"]["subcategory"]["criteria"]
    assert out == {"type": "BONUS", "subject": "Chemistry", "subcategory": "Kinetics", "difficulty": "Early DE", "neg_bait": 0.1}


def test_paste_parse(db, monkeypatch):
    arr = [{"type": "TOSS-UP", "num": 1, "subject": "Physics", "kind": "SA", "stem": "What?", "options": [], "answer": "X",
            "accept": [], "reject": [], "notes": "", "parts": [], "flags": ["inserted list count"]}]
    monkeypatch.setattr(ai, "call", lambda *a, **k: ("```json\n" + json.dumps(arr) + "\n```", 500, None))
    out = ai.parse_text(db, 1, "TOSS-UP 1) PHYS What? ANSWER: X")
    assert out[0]["flags"] == ["inserted list count"]


def test_verbatim_import_flags_changed_text(db, monkeypatch):
    src = "TOSS-UP 1) PHYS - Short Answer  How long dose a rock take to fall 20 meters?\nANSWER: 2"
    arr = [{"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "How long dose a rock take to fall 20 meters?",
            "answer": "2", "options": [], "accept": [], "reject": [], "parts": []},
           {"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "How long does a rock take to fall 20 meters?",
            "answer": "2"}]
    monkeypatch.setattr(ai, "call", lambda *a, **k: (json.dumps(arr), 800, None))
    out = ai.import_text(db, 1, src)
    assert "altered" not in out[0].get("flags", []) and "altered" in out[1]["flags"]
    assert db.one("SELECT heavy FROM ai_usage WHERE person_id = 1")["heavy"] == 1


def test_keys_rotate_per_project(db, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY_1", "k1")
    monkeypatch.setenv("GEMINI_API_KEY_2", "k2")
    monkeypatch.delenv("GEMINI_API_KEY")
    assert ai.google_keys() == ["k1", "k2"]
    from roundshare.util import pt_day
    db.run("INSERT INTO ai_model_usage (provider, model, day, requests, tokens) VALUES ('google', 'gemini-4-hydrogen', ?, 20, 0)", pt_day())
    model, m, k = ai.pick(db, ["gemini-4-hydrogen"], 1000)
    assert model == "gemini-4-hydrogen" and k == 1 and ai.slot(model, k) == "gemini-4-hydrogen#2"


def add_q(d, qid, pos, typ, kind, stem, answer, options="[]"):
    t = iso()
    d.run("INSERT INTO questions (id, packet_id, position, type, subject, kind, stem, answer, options, created_at, updated_at) "
          "VALUES (?, 1, ?, ?, 'Biology', ?, ?, ?, ?, ?, ?)", qid, pos, typ, kind, stem, answer, options, t, t)


def test_review_applies_and_suggests(db, monkeypatch):
    add_q(db, "q2bbbbbb", 2048, "BONUS", "SA", "What hormone promotes leaf abscission and stomatal closure?", "ABSCISIC ACID")
    add_q(db, "q3cccccc", 3072, "TOSS-UP", "SA", "", "")
    reply = {"changes": [
        {"ref": "TU1", "kinds": ["style"], "fields": {"stem": "How long, in seconds, does a rock take to fall 20 meters?"},
         "reason": "Units missing."},
        {"ref": "B1", "kinds": ["giveaway"], "fields": {"stem": "What hormone promotes stomatal closure?"}, "reason": "Giveaway."},
        {"ref": "B1", "kinds": ["major"], "fields": {"answer": "X"}, "reason": "not allowed"},
        {"ref": "TU2", "kinds": ["style"], "fields": {"image": 5}, "reason": "images are not editable"}],
        "difficulty": {"packet": "Mid DE", "questions": []},
        "unusable": [{"ref": "TU2", "reason": "Unfinished."}], "cannot": [{"ref": "TU1", "note": "x"}], "summary": "S"}
    sent = {}

    def fake(model, m, system, user, *a, **k):
        sent["system"] = system
        return json.dumps(reply), 9000, None
    monkeypatch.setattr(ai, "call", fake)
    rid = db.run("INSERT INTO packet_reviews (packet_id, requested_by, day, status, content_hash, created_at) "
                 "VALUES (1, 1, 'd', 'running', 'h', ?)", iso()).rowid
    caps = {k: "suggest" for k in ai.prompts.CAP_KEYS}
    caps.update(style="apply", major="off", difficulty="apply", unusable="apply")
    ai.run_review(rid, 1, {"caps": caps, "unusable_to": "packet", "blanks": True, "instructions": "Be strict."})
    r = db.one("SELECT * FROM packet_reviews WHERE id = ?", rid)
    res = json.loads(r["result"])
    assert r["status"] == "done" and res["version"] == 2, r
    assert '"major"' not in sent["system"] and "Be strict." in sent["system"]
    assert db.one("SELECT stem FROM questions WHERE id = 'q1aaaaaa'")["stem"].startswith("How long, in seconds")
    assert res["originals"]["q1aaaaaa"]["stem"].startswith("How long does")
    assert [x["qid"] for x in res["suggestions"]] == ["q2bbbbbb"]
    assert db.one("SELECT difficulty FROM packets WHERE id = 1")["difficulty"] == "Mid DE"
    moved = db.one("SELECT packet_id FROM questions WHERE id = 'q3cccccc'")["packet_id"]
    assert moved != 1 and db.one("SELECT name FROM packets WHERE id = ?", moved)["name"] == "P leftovers"
    assert db.one("SELECT COUNT(*) AS n FROM questions WHERE packet_id = 1")["n"] == 3    # a blank stays behind
    assert ai.prompt_text(db, r["prompt"]).startswith("You are the head editor")
    # accepting the suggestion changes the question; a second decision is refused
    rv = db.one("SELECT * FROM packet_reviews WHERE id = ?", rid)
    ai.decide_suggestion(db, rv, res["suggestions"][0]["id"], True, 1)
    assert db.one("SELECT stem FROM questions WHERE id = 'q2bbbbbb'")["stem"] == "What hormone promotes stomatal closure?"
    with pytest.raises(Exception):
        ai.decide_suggestion(db, db.one("SELECT * FROM packet_reviews WHERE id = ?", rid), res["suggestions"][0]["id"], True, 1)


def test_review_permissions_and_flags(db, monkeypatch):
    """A subcategory change never carries a category change along; the reason doesn't mention what is its own change; choices
    and answer go together; what the AI can't fix is a major error on its question."""
    db.run("UPDATE questions SET subject = 'Chemistry' WHERE id = 'q1aaaaaa'")
    add_q(db, "q2bbbbbb", 2048, "BONUS", "MC", "Which is largest?", "W", '["One", "Two", "Three", "Four"]')
    add_q(db, "q3cccccc", 3072, "TOSS-UP", "SA", "What is it?", "IT")
    _, _, byref = ai.review_payload(db, db.one("SELECT * FROM packets WHERE id = 1"))
    raw = {"changes": [
        {"ref": "TU1", "kinds": ["subcategory"], "fields": {"subject": "Physics", "subcategory": "Mechanics"}, "reason": "r"},
        {"ref": "TU1", "kinds": ["subcategory", "accept"], "fields": {"subcategory": "Thermochemistry", "accept": ["1.4"]},
         "reason": "Set the missing subcategory to Thermochemistry and accept the exact decimal 1.4."},
        {"ref": "B1", "kinds": ["choice_order"], "fields": {"options": ["Two", "One", "Three", "Four"], "answer": "X"}, "reason": "r"}],
        "unusable": [{"ref": "TU2", "reason": "No fact is asked for."}],
        "not_ready": [{"ref": "B1", "reason": "Its subcategory is missing."}],
        "cannot": [{"ref": "TU2", "note": "TU2 is assigned to Energy despite being pure biology."}, {"ref": None, "note": "General."}],
        "summary": "Several questions have missing subcategories. Two answers repeat."}
    caps = {k: "suggest" for k in ai.prompts.CAP_KEYS}
    caps.update(subject="off", subcategory="apply")
    st = ai.prompts.clean_review_settings({"caps": caps})
    pkt = db.one("SELECT * FROM packets WHERE id = 1")
    res = ai.process_review(db, pkt, byref, raw, st, 1, "m", None)
    q1 = db.one("SELECT * FROM questions WHERE id = 'q1aaaaaa'")
    assert q1["subject"] == "Chemistry" and q1["subcategory"] == "Thermochemistry"
    acc = next(s for s in res["suggestions"] if "accept" in s["fields"])
    assert acc["reason"] == "Accept the exact decimal 1.4." and acc["kinds"] == ["accept"]
    assert res["flags"] == {"q3cccccc": {"level": "major", "reasons": ["No fact is asked for."]}} and not res["not_ready"]
    assert [x["note"] for x in res["cannot"]] == ["General."] and res["summary"] == "Two answers repeat." and not res["packet"]
    assert db.one("SELECT check_verdict AS v FROM questions WHERE id = 'q3cccccc'")["v"] == "Major Issues"
    # with the category allowed as a suggestion, it waits even when the subcategory is made at once
    got = ai.review_change(byref["TU1"], raw["changes"][0], {**caps, "subject": "suggest"})
    assert got == [({"subject": "Physics", "subcategory": "Mechanics"}, "suggest", ["subject", "subcategory"])]
    rid = db.run("INSERT INTO packet_reviews (packet_id, requested_by, day, status, content_hash, created_at, result) VALUES (1, 1, 'd', 'done', 'h', 't', ?)",
                 json.dumps({**res, "model": "m"})).rowid
    rv = lambda: db.one("SELECT * FROM packet_reviews WHERE id = ?", rid)
    order = next(s for s in res["suggestions"] if "options" in s["fields"])
    ai.decide_suggestion(db, rv(), order["id"], True, 1, ["options"], None, True)
    b1 = db.one("SELECT options, answer FROM questions WHERE id = 'q2bbbbbb'")
    assert json.loads(b1["options"])[0] == "Two" and b1["answer"] == "X"   # both, though only the choices were sent
    ai.undo_suggestion(db, rv(), order["id"], 1)
    b1 = db.one("SELECT options, answer, check_verdict FROM questions WHERE id = 'q2bbbbbb'")
    assert json.loads(b1["options"])[0] == "One" and b1["answer"] == "W" and not b1["check_verdict"]
    ai.ignore_flag(db, rv(), "q3cccccc", True, 1)
    assert not db.one("SELECT check_verdict AS v FROM questions WHERE id = 'q3cccccc'")["v"]
    ai.ignore_flag(db, rv(), "q3cccccc", False, 1)
    assert db.one("SELECT check_verdict AS v FROM questions WHERE id = 'q3cccccc'")["v"] == "Major Issues"


def test_chunking():
    text = "\n".join(f"TOSS-UP\n{i}) Physics - Short Answer {'x' * 900}\nANSWER: 1" for i in range(40))
    chunks = ai.chunk_text(text, 4000)
    assert all(len(c) <= 4000 * 3.5 for c in chunks) and "".join(chunks) == text


def test_over_budget_check_tries_only_gemma(db, monkeypatch):
    calls = []

    def fake_call(model, m, system, user, image=None, temperature=0.2, max_tokens=1500, on_text=None, on_thought=None, key=0):
        calls.append(model)
        return REPLY, 100, None

    monkeypatch.setattr(ai, "call", fake_call)
    monkeypatch.setattr(ai, "classify", lambda *a: None)
    st = ai.run_check("q1aaaaaa", 1, "job", gemma=True)
    assert st["done"] and calls and all(c.startswith("gemma") for c in calls)
    assert calls[0] == ai.GEMMA_TRY[0]
