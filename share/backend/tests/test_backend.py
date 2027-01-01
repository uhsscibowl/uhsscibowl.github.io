"""Backend tests.  `pytest share/backend/tests` locally; CI also runs them inside the Modal image
(`modal run share/backend/app.py::selftest`), where the PDF tests run too."""
import csv
import io
import os
import tempfile
import zipfile

import pytest

import ScienceBowl as SB
from roundshare import exporter, importer, prompts
from roundshare.db import Local, set_db
from roundshare.migrations import migrate
from roundshare.questions import clean, compose, convert_text, pairing_warnings

HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.environ.get("ROUNDSHARE_TEX") == "1"


# ------------------------------------------------------------ ScienceBowl.py round trip
def appendix_rows():
    return SB.read_csv(os.path.join(HERE, "appendix.csv"))


def test_csv_to_tex_matches_spec():
    rows = appendix_rows()
    with tempfile.TemporaryDirectory() as d:
        SB.csv2tex(rows, d, [], titles={"RR1": "Round Robin 1"})
        got = open(os.path.join(d, "RR1.tex"), encoding="utf-8").read().strip()
    want = open(os.path.join(HERE, "appendix.tex"), encoding="utf-8").read().strip()
    assert got == want


def test_tex_round_trip_lossless():
    rows = appendix_rows()
    tex = SB.packet_tex("RR1", rows)
    back = SB.tex_to_rows(tex)
    assert len(back) == len(rows)
    for a, b in zip(rows, back):
        for c in SB.COLUMNS:
            assert a[c] == b[c], (c, a[c], b[c])


# ------------------------------------------------------------ prompts
def test_prompts_assemble_and_fit():
    p = prompts.get()
    assert "=== FORMATTING RULES ===" in p.check and "=== VERDICT ===" in p.check
    assert "house style" not in (p.check + p.parse).lower() and "an incorrect interrupt" in p.check
    assert "=== FORMATTING RULES ===" in p.parse and p.parse.rstrip().endswith("(\\\\frac, \\\\ce).")
    assert "$\\frac{3}{16}$" in p.check and "$\\frac{5}{12}$" in p.check
    assert "Energy: Computing" in p.classify["questions"]["subcategory"]["choices"]
    assert "0.8-0.95" in p.classify["questions"]["neg_bait"]["instructions"]
    ok, total = p.check_fits()
    assert ok, total
    # the review prompt follows the captain's choices
    full = p.review({"caps": {k: "apply" for k in prompts.CAP_KEYS}, "instructions": "Keep it short."})
    light = p.review({"caps": {k: "off" for k in prompts.CAP_KEYS}})
    assert "Keep it short." in full and "SUBCATEGORIES" in full and "QUESTION ORDER" not in full
    assert "SUBCATEGORIES" not in light and "make no changes" in light and "giveaways" not in light.lower()
    assert p.review({}) == p.review({})


# ------------------------------------------------------------ question objects
SAMPLES = [
    dict(type="TOSS-UP", subject="Chemistry", kind="MC", stem="Which of the following species will have the largest radius?",
         options=["$\\ce{Mg^2+}$", "$\\ce{Na+}$", "$\\ce{F-}$", "$\\ce{O^2-}$"], answer="Z"),
    dict(type="BONUS", subject="Biology", kind="ORDER", stem="Order the following three phases of mitosis from earliest to latest.",
         options=["Telophase", "Prophase", "Anaphase"], answer="231"),
    dict(type="BONUS", subject="Chemistry", kind="IDENTIFY", stem="Identify all of the following three changes.",
         options=["Condensing the gas", "Increasing the temperature", "Decreasing the volume"], answer="2"),
    dict(type="TOSS-UP", subject="Mathematics", kind="SA", stem="What is $2 + 2$?", answer="4", accept=["FOUR"],
         notes="Read slowly and carefully."),
    dict(type="BONUS", subject="Energy", kind="VISUAL", stem="Answer the following two questions about the figure.", image=1,
         parts=[dict(kind="MC", stem="About how many times higher?", options=["$10^{5}$", "$10^{10}$", "$10^{20}$", "$10^{40}$"],
                     answer="X"),
                dict(kind="SA", stem="What is the name of the third panel?", answer="QUARK-GLUON PLASMA", reject=["PLASMA"]),
                dict(kind="ORDER", stem="Order the following three.", options=["A one", "B two", "C three"], answer="312")]),
]


@pytest.mark.parametrize("raw", SAMPLES)
def test_compose_import_round_trip(raw):
    q, _ = clean(raw)
    question, w, x, y, z, answer, accept, reject = compose(q)
    row = dict.fromkeys(SB.COLUMNS, "")
    row.update(type=q["type"], subject=q["subject"], format="Multiple Choice" if q["kind"] == "MC" else "Short Answer",
               question=question, w=w, x=x, y=y, z=z, answer=answer, accept=accept, reject=reject, notes=q["notes"],
               image="vb/r1vb1.png" if q["kind"] == "VISUAL" else "")
    back, flags = importer.row_to_question(row)
    back["image"] = q["image"]
    assert back == q, (back, q)
    # and through TeX too
    rows = SB.tex_to_rows(SB.question_tex({**row, "num": "1"}))
    back2, _ = importer.row_to_question(rows[0])
    back2["image"] = q["image"]
    assert back2 == q


def test_mc_answer_text():
    q, _ = clean(dict(type="TOSS-UP", subject="Biology", kind="MC", stem="Which?", options=["rRNA", "b", "c", "d"], answer="W"))
    assert compose(q)[5] == "W) RRNA"
    q["answer_text"] = "W) rRNA"
    assert compose(q)[5] == "W) rRNA"


def test_character_conversion():
    assert convert_text("“Hi” – 5×10 ≤ x°")[0] == '"Hi" - 5$\\times$10 $\\le$ x$^\\circ$'
    assert convert_text("$5×x$")[0] == "$5\\times x$"
    assert convert_text("a​b\U0001F600")[1] == 2
    assert convert_text("α decay")[0] == "$\\alpha$ decay"


def test_pairing_warnings():
    def q(t, s="Biology"):
        return dict(type=t, subject=s, stem="x", check=None)
    w = pairing_warnings([q("TOSS-UP"), q("TOSS-UP"), q("BONUS", "Physics")])
    codes = [x["code"] for x in w]
    assert codes.count("tu_tu") == 1 and "subject" in codes and "unchecked" in codes
    assert any(x["code"] == "b_b" for x in pairing_warnings([q("BONUS")]))


def test_local_paste_parser():
    text = ("TOSS-UP\n1) Physics – Multiple Choice  Which is a vector? W) Mass X) Speed Y) Velocity Z) Time\nANSWER: Y) VELOCITY\n\n"
            "BONUS\n1) Physics – Short Answer  How many sides does a hexagon have?\nANSWER: 6 (ACCEPT: SIX)\n\n"
            "editor note: ignore me\n\nTOSS-UP\n2) Chem – Short Answer  Order the following three by mass. 1) Proton 2) Electron 3) Neutron\n"
            "ANSWER: 2, 1, 3\n\nBONUS this is not parseable at all")
    rows = importer.parse_paste(text)
    assert len(rows) == 4
    a, b, c, d = (r["q"] for r in rows)
    assert a["kind"] == "MC" and a["answer"] == "Y" and a["options"][2] == "Velocity" and a["subject"] == "Physics"
    assert b["answer"] == "6" and b["accept"] == ["SIX"] and b["type"] == "BONUS"
    assert c["kind"] == "ORDER" and c["answer"] == "213" and c["subject"] == "Chemistry"
    assert rows[3]["needs_ai"] and "couldnt_parse" in rows[3]["flags"]


def test_units_money_chem():
    assert importer.fix_text("a car at 5 m/s costs $2 to rent") == "a car at 5 meters per second costs \\$2 to rent"
    assert "$\\ce{H2SO4}$" in importer.fix_text("Dilute H2SO4 slowly")
    assert importer.fix_text("Vitamin B12 and SN2") == "Vitamin B12 and SN2"


# ------------------------------------------------------------ API
@pytest.fixture()
def client(tmp_path):
    from fastapi.testclient import TestClient
    from roundshare import api, auth
    db = Local(str(tmp_path / "t.sqlite"))
    set_db(db)
    migrate(db)
    admin = auth.ensure_admin_code(db)
    api.jobs["precompile"] = lambda pid, person_id=None: None
    c = TestClient(api.app)
    c.admin = admin
    return c


def H(code):
    return {"Authorization": f"Bearer {code}"}


def test_api_flow(client):
    c = client
    assert c.post("/api/signin", json={"code": "wrongwrong"}).status_code == 401
    me = c.post("/api/signin", json={"code": c.admin}).json()
    assert me["admin"]
    sid = c.post("/api/admin/schools", json={"name": "Hunter High"}, headers=H(c.admin)).json()["id"]
    sid2 = c.post("/api/admin/schools", json={"name": "Other"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "kieran", "discord": "kieran.x"},
                 headers=H(c.admin)).json()["code"]
    cap2 = c.post("/api/admin/captains", json={"school_id": sid, "username": "anna", "discord": "anna_1"},
                  headers=H(c.admin)).json()["code"]
    other = c.post("/api/admin/captains", json={"school_id": sid2, "username": "zed", "discord": "zed"},
                   headers=H(c.admin)).json()["code"]
    me = c.get("/api/me", headers=H(cap)).json()
    assert me["person"]["role"] == "captain"
    studs = c.post("/api/school/people", json={"usernames": ["maxx", "camille"], "grade": "12"}, headers=H(cap)).json()["people"]
    stud = studs[0]["code"]
    assert c.post("/api/school/people", json={"usernames": ["maxx"]}, headers=H(cap)).status_code == 409
    roster = c.get("/api/school", headers=H(stud)).json()
    assert {p["username"] for p in roster["people"]} == {"kieran", "anna", "maxx", "camille"}
    assert "join_code" not in roster["school"]   # only captains see it
    # a school's join code makes a student account; resetting it voids the old one
    jc = c.get("/api/school", headers=H(cap)).json()["school"]["join_code"]
    assert jc.startswith("JOIN") and len(jc) == 10
    assert c.post("/api/join/check", json={"code": jc}).json()["school"] == "Hunter High"
    assert c.post("/api/join", json={"code": jc, "username": "noinit", "grade": "9"}).status_code == 400   # initials required
    joined = c.post("/api/join", json={"code": jc, "username": "newbie", "grade": "9", "initials": "NB"}).json()
    jm = c.post("/api/signin", json={"code": joined["code"]}).json()["person"]
    assert jm["role"] == "student" and jm["school_id"] == sid and jm["username"] == "newbie"
    assert c.post("/api/join", json={"code": jc, "username": "newbie"}).status_code == 409
    jc2 = c.post("/api/school/join-code", headers=H(cap)).json()["join_code"]
    assert jc2 != jc and c.post("/api/join/check", json={"code": jc}).status_code == 401
    assert any(s.get("join_code") == jc2 for s in c.get("/api/admin", headers=H(c.admin)).json()["schools"])
    # the admin can read the site's prompts too
    assert c.post("/api/prompt", json={"kind": "parse"}, headers=H(c.admin)).status_code == 200
    # packet with preload
    pid = c.post("/api/packets", json={"name": "Dec 3", "level": "HS", "preload": {"n": 3, "mode": "sequence",
                                                                                  "subjects": ["Biology", "Physics"]}},
                 headers=H(cap)).json()["id"]
    p = c.get(f"/api/packets/{pid}", headers=H(stud)).json()
    assert len(p["questions"]) == 6 and p["questions"][2]["subject"] == "Physics"
    assert c.post("/api/packets", json={"name": "Dec 3"}, headers=H(cap)).status_code == 409
    q = p["questions"][0]
    q.update(stem="What polymer strengthens fungal cell walls?", answer="CHITIN")
    r = c.post(f"/api/packets/{pid}/save", json={"questions": [q]}, headers=H(stud)).json()
    assert r["results"][q["id"]]["status"] == "ok"
    # stale save -> conflict naming the other person
    q2 = dict(q, stem="Changed by kieran")
    r = c.post(f"/api/packets/{pid}/save", json={"questions": [q2]}, headers=H(cap)).json()
    assert r["results"][q["id"]]["status"] == "conflict" and r["results"][q["id"]]["by"] == "maxx"
    q2["version"] = 2
    r = c.post(f"/api/packets/{pid}/save", json={"questions": [q2]}, headers=H(cap)).json()
    assert r["results"][q["id"]]["status"] == "ok"
    p = c.get(f"/api/packets/{pid}", headers=H(stud)).json()
    assert p["questions"][0]["author"]["name"] == "maxx" and p["questions"][0]["contributors"][0]["name"] == "kieran"
    # no-op save
    r = c.post(f"/api/packets/{pid}/save", json={"questions": [p["questions"][0]]}, headers=H(cap)).json()
    assert r["results"][q["id"]]["status"] == "noop"
    # restrict access: only anna; kieran (captain) and maxx lose it
    me_anna = c.get("/api/me", headers=H(cap2)).json()["person"]["id"]
    assert c.put(f"/api/packets/{pid}/access", json={"entries": [{"person_id": studs[1]["id"]}]},
                 headers=H(cap)).status_code == 409
    assert c.put(f"/api/packets/{pid}/access", json={"entries": [{"person_id": me_anna}]}, headers=H(cap)).status_code == 200
    assert c.get(f"/api/packets/{pid}", headers=H(stud)).status_code in (403, 404)
    assert c.get(f"/api/packets/{pid}", headers=H(cap)).status_code in (403, 404)
    assert c.get(f"/api/packets/{pid}", headers=H(cap2)).json()["can_manage"]
    c.put(f"/api/packets/{pid}/access", json={"entries": [{"school_id": sid}, {"school_id": sid2}]}, headers=H(cap2))
    assert c.get(f"/api/packets/{pid}", headers=H(other)).json()["can_edit"]
    assert not c.get(f"/api/packets/{pid}", headers=H(other)).json()["can_manage"]
    # tags, publish, search, export
    c.put(f"/api/packets/{pid}/tags", json={"tags": ["practice", "#fall"]}, headers=H(cap))
    assert c.get("/api/tags", headers=H(stud)).json()["tags"] == ["fall", "practice"]
    assert c.put(f"/api/packets/{pid}/publish", json={"audience": "everyone"}, headers=H(cap)).status_code == 200
    r = c.post(f"/api/packets/{pid}/save", json={"questions": [q2]}, headers=H(cap))
    assert r.status_code == 403
    res = c.post("/api/search", json={"q": 'kieran tag:practice -kind:mc'}, headers=H(other)).json()["results"]
    assert [x["id"] for x in res] == [q["id"]]
    assert c.post("/api/search", json={"q": "author:maxx check:none"}, headers=H(other)).json()["results"]
    csv_r = c.post("/api/export", json={"packet_ids": [pid], "format": "csv"}, headers=H(other))
    assert csv_r.status_code == 200
    rows = list(csv.DictReader(io.StringIO(csv_r.text)))
    assert rows[0]["round"] == "hunter-high-dec-3" and rows[0]["author"] == "maxx" and len(rows) == 1
    tz = c.post("/api/export", json={"packet_ids": [pid], "format": "tex"}, headers=H(other))
    names = zipfile.ZipFile(io.BytesIO(tz.content)).namelist()
    assert "Main.tex" in names and "Packets/hunter-high-dec-3.tex" in names and "ScienceBowl.cls" in names
    assert c.delete(f"/api/packets/{pid}", headers=H(cap)).status_code == 409   # published
    lb = c.get("/api/leaderboard?window=year", headers=H(stud)).json()
    assert lb["rows"][0]["username"] == "maxx"
    # people lifecycle
    c.delete(f"/api/people/{studs[0]['id']}", headers=H(cap))
    assert c.get("/api/me", headers=H(stud)).status_code == 401
    newcode = c.post(f"/api/people/{studs[0]['id']}/undelete", headers=H(cap)).json()["code"]
    assert c.get("/api/me", headers=H(newcode)).status_code == 200
    assert c.delete(f"/api/people/{me_anna}", headers=H(cap)).status_code == 403   # captains: admin only


def test_import_and_move(client, monkeypatch):
    c = client
    sid = c.post("/api/admin/schools", json={"name": "S"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "cap", "discord": "cap"},
                 headers=H(c.admin)).json()["code"]
    a = c.post("/api/packets", json={"name": "A"}, headers=H(cap)).json()["id"]
    b = c.post("/api/packets", json={"name": "B"}, headers=H(cap)).json()["id"]
    csv_text = open(os.path.join(HERE, "appendix.csv"), encoding="utf-8").read()
    staged = c.post("/api/import/parse", data={"kind": "csv", "text": csv_text}, headers=H(cap)).json()["rows"]
    assert len(staged) == 14 and staged[2]["q"]["kind"] == "MC" and staged[13]["q"]["kind"] == "VISUAL"
    assert staged[1]["q"]["kind"] == "ORDER" and staged[11]["q"]["kind"] == "ORDER"
    assert c.post("/api/import/commit", json={"packet_id": a, "rows": staged}, headers=H(cap)).json()["created"] == 14
    # an AI chat's reply with LaTeX in single backslashes ($180^\circ$), and one object per line
    chat = ('[{"type": "TOSS-UP", "num": 1, "subject": "Mathematics", "kind": "IDENTIFY", "stem": "Identify all of the following '
            'three statements that are true about a cyclic quadrilateral.", "options": ["Opposite angles sum to $180^\\circ$", '
            '"B", "C"], "answer": "3", "accept": [], "reject": [], "notes": "", "parts": [], "flags": []}]')
    got = c.post("/api/import/parse", data={"text": chat}, headers=H(cap)).json()
    assert got["source"] == "json" and got["rows"][0]["q"]["options"][0].endswith("$180^\\circ$")
    jl = '{"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "A?", "answer": "X"}\n\n  {"type": "BONUS", "subject": "Physics", "kind": "SA", "stem": "B?", "answer": "Y"}'
    assert len(c.post("/api/import/parse", data={"text": jl}, headers=H(cap)).json()["rows"]) == 2
    # the customizable prompt's reply: suggestions and applied changes point at rows
    obj = ('{"questions": [{"ref": "Q1", "type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "What is 2+2?", "answer": "4"}], '
           '"changes": [{"ref": "Q1", "kinds": ["clarity"], "fields": {"stem": "What is two plus two?"}, "reason": "r"}], '
           '"applied": [{"ref": "Q1", "kinds": ["style"], "before": {"stem": "what is 2+2"}, "reason": "s"}], "cannot": []}')
    got = c.post("/api/import/parse", data={"text": obj}, headers=H(cap)).json()
    assert got["changes"][0]["row"] == 0 and got["applied"][0]["kinds"] == ["style"]
    pr = c.post("/api/prompt", json={"kind": "parse", "settings": {"caps": {"style": "apply", "answer": "suggest"}}}, headers=H(cap)).json()
    assert "=== IMPROVEMENTS ===" in pr["text"] and pr["counts"]["apply"] >= 1
    # every error carries a short code (also in the logs)
    assert len(c.post("/api/packets/999999/negbait", headers=H(cap)).json()["ref"]) == 6
    # plain TeX download of a whole packet
    r = c.post("/api/export", json={"packet_ids": [a], "format": "plaintex"}, headers=H(cap))
    assert r.status_code == 200 and b"\\begin{document}" in r.content
    # batch neg-bait (Decisions API) and clearing AI output
    from roundshare import api as apimod
    monkeypatch.setattr(apimod.ai, "classify", lambda db, q, user, only=None: {"neg_bait": 0.45} if only == {"neg_bait"} else None)
    rated = c.post(f"/api/packets/{a}/negbait", headers=H(cap)).json()["rated"]
    assert rated and set(rated.values()) == {0.45}
    qa = c.get(f"/api/packets/{a}", headers=H(cap)).json()["questions"]
    some = next(q for q in qa if q["id"] in rated)
    assert some["check"]["neg_bait"] == 0.45 and some["check"]["verdict"] is None
    assert c.post(f"/api/questions/{some['id']}/clear-ai", headers=H(cap)).json()["check"] is None   # closed for everyone
    # deleted questions wait in the school's Deleted packet (captains only), and can come back or go for good
    zp = c.post("/api/import/commit", json={"new_packet": {"name": "Z"}, "rows": [{"q": {"type": "TOSS-UP", "subject": "Physics",
                "kind": "SA", "stem": "Gone?", "answer": "A"}}]}, headers=H(cap)).json()["packets"][0]
    a_keep, a = a, zp
    gone_q = c.get(f"/api/packets/{zp}", headers=H(cap)).json()["questions"][0]["id"]
    c.post("/api/questions/delete", json={"ids": [gone_q]}, headers=H(cap))
    binp = next(p for p in c.get("/api/packets", headers=H(cap)).json()["packets"] if p.get("kind") == "deleted")
    inbin = c.get(f"/api/packets/{binp['id']}", headers=H(cap)).json()["questions"]
    assert [q["id"] for q in inbin] == [gone_q] and inbin[0]["deleted_at"]
    c.post("/api/questions/move", json={"ids": [gone_q], "packet_id": a}, headers=H(cap))
    assert any(q["id"] == gone_q and not q["deleted_at"] for q in c.get(f"/api/packets/{a}", headers=H(cap)).json()["questions"])
    c.post("/api/questions/delete", json={"ids": [gone_q]}, headers=H(cap))
    c.post("/api/questions/delete", json={"ids": [gone_q]}, headers=H(cap))   # from the Deleted packet: for good
    assert not c.get(f"/api/packets/{binp['id']}", headers=H(cap)).json()["questions"]
    # closing a packet review erases it for everyone who can edit
    db = __import__("roundshare.db", fromlist=["get_db"]).get_db()
    me_id = c.get("/api/me", headers=H(cap)).json()["person"]["id"]
    rid = db.run("INSERT INTO packet_reviews (packet_id, requested_by, status, day, content_hash, created_at) VALUES (?, ?, 'done', '2026-12-18', '', ?)",
                 a, me_id, "2026-12-18T00:00:00Z").rowid
    assert c.delete(f"/api/reviews/{rid}", headers=H(cap)).json()["ok"] and not db.one("SELECT 1 FROM packet_reviews WHERE id = ?", rid)
    a = a_keep
    # ignored packet-order warnings
    assert c.put(f"/api/packets/{a}/ignored", json={"ignored": ["subject", "no_bonus:x"]}, headers=H(cap)).json()["ignored"] == ["no_bonus:x", "subject"]
    assert c.get(f"/api/packets/{a}", headers=H(cap)).json()["ignored"] == ["no_bonus:x", "subject"]
    # transfer to another school on the edit list: its captains manage, the old school stays an editor
    sid2 = c.post("/api/admin/schools", json={"name": "T"}, headers=H(c.admin)).json()["id"]
    cap2 = c.post("/api/admin/captains", json={"school_id": sid2, "username": "captwo", "discord": "c2"}, headers=H(c.admin)).json()["code"]
    assert c.post(f"/api/packets/{b}/transfer", json={"school_id": sid2}, headers=H(cap)).status_code == 409   # not shared yet
    c.put(f"/api/packets/{b}/access", json={"entries": [{"school_id": sid}, {"school_id": sid2}]}, headers=H(cap))
    assert c.post(f"/api/packets/{b}/transfer", json={"school_id": sid2}, headers=H(cap)).json()["ok"]
    pb = c.get(f"/api/packets/{b}", headers=H(cap2)).json()
    assert pb["can_manage"] and pb["school_name"] == "T"
    pb1 = c.get(f"/api/packets/{b}", headers=H(cap)).json()
    assert pb1["can_edit"] and not pb1["can_manage"]
    p = c.get(f"/api/packets/{a}", headers=H(cap)).json()
    ids = [q["id"] for q in p["questions"][:2]]
    c.post("/api/questions/move", json={"ids": ids, "packet_id": b}, headers=H(cap))
    assert len(c.get(f"/api/packets/{b}", headers=H(cap)).json()["questions"]) == 2
    c.post("/api/questions/delete", json={"ids": [ids[0]]}, headers=H(cap))
    stale = dict(p["questions"][0])
    r = c.post(f"/api/packets/{b}/save", json={"questions": [stale]}, headers=H(cap)).json()
    assert r["results"][ids[0]]["status"] == "deleted" and r["results"][ids[0]]["by"] == "cap"
    t = c.post(f"/api/packets/{a}/template", json={"name": "A copy"}, headers=H(cap)).json()["id"]
    tq = c.get(f"/api/packets/{t}", headers=H(cap)).json()["questions"]
    assert len(tq) == 12 and all(not q["stem"] for q in tq)
    w = c.post("/api/export/check", json={"packet_ids": [a]}, headers=H(cap)).json()["warnings"]
    assert w and w[0]["warnings"]
    # prompts for outside AI chats, and their JSON output pasted back in
    txt = c.post("/api/prompt", json={"kind": "check", "packet_ids": [a]}, headers=H(cap)).json()["text"]
    assert "=== QUESTIONS ===" in txt and txt.count('{"level": ') == 12
    one = c.post("/api/prompt", json={"kind": "check", "question": p["questions"][2]}, headers=H(cap)).json()["text"]
    assert "=== QUESTION ===" in one
    assert "=== RAW TEXT ===" in c.post("/api/prompt", json={"kind": "parse"}, headers=H(cap)).json()["text"]
    pasted = '```json\n[{"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "What is 2+2?", "answer": "4"}]\n```'
    rows = c.post("/api/import/parse", data={"text": pasted}, headers=H(cap)).json()
    assert rows["source"] == "json" and rows["rows"][0]["q"]["answer"] == "4"
    # a deleted person can be erased for good by the admin
    gone = c.post("/api/school/people", json={"usernames": ["tmpx"]}, headers=H(cap)).json()["people"][0]["id"]
    assert c.delete(f"/api/admin/people/{gone}", headers=H(c.admin)).status_code == 409
    c.delete(f"/api/people/{gone}", headers=H(cap))
    assert c.delete(f"/api/admin/people/{gone}", headers=H(c.admin)).status_code == 200
    assert all(p["id"] != gone for p in c.get("/api/admin", headers=H(c.admin)).json()["deleted"])
    # ... and a captain can erase a deleted student of their school
    gone = c.post("/api/school/people", json={"usernames": ["tmpy"]}, headers=H(cap)).json()["people"][0]["id"]
    assert c.post(f"/api/people/{gone}/erase", headers=H(cap)).status_code == 409
    c.delete(f"/api/people/{gone}", headers=H(cap))
    assert c.post(f"/api/people/{gone}/erase", headers=H(cap)).status_code == 200
    assert c.post(f"/api/people/{gone}/undelete", headers=H(cap)).status_code == 404
    # AI import: the request waits for the job, or hands back a token to poll
    from roundshare import api as apimod
    monkeypatch.setattr(apimod.ai, "parse_text", lambda db, pid, text: [])
    monkeypatch.setattr(apimod, "IMPORT_WAIT", 0)
    tok = c.post("/api/import/ai", json={"text": "1) What is 2+2? ANSWER: 4"}, headers=H(cap)).json()
    assert tok.get("job") or "rows" in tok
    if tok.get("job"):
        import time as _t
        for _ in range(50):
            r = c.get(f"/api/import/ai/{tok['job']}", headers=H(cap)).json()
            if "rows" in r:
                break
            _t.sleep(0.05)
        assert r["rows"] == []
        assert c.get(f"/api/import/ai/{tok['job']}", headers=H(cap)).status_code == 404
    # own grade; model orders must name known models
    assert c.put("/api/me/grade", json={"grade": "11"}, headers=H(cap)).json()["grade"] == "11"
    assert c.put("/api/admin/settings", json={"ai_order_check": ["junk"]}, headers=H(c.admin)).status_code == 400
    assert c.put("/api/admin/settings", json={"ai_model_review": ["gemini-4-hydrogen"]}, headers=H(c.admin)).status_code == 200


def test_dump_override_snippets_admin(client, monkeypatch):
    from roundshare import api, storage
    c = client
    sid = c.post("/api/admin/schools", json={"name": "S"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "cap", "discord": "cap"},
                 headers=H(c.admin)).json()["code"]
    a = c.post("/api/packets", json={"name": "A", "preload": {"n": 2, "subjects": ["Biology"]}}, headers=H(cap)).json()["id"]
    assert c.post("/api/packets", json={"name": "dump"}, headers=H(cap)).status_code == 409
    pk = c.get("/api/packets", headers=H(cap)).json()["packets"]
    dump = next(p for p in pk if p["kind"] == "dump")
    assert dump["name"] == "Dump" and len([p for p in pk if p["kind"] == "dump"]) == 1
    assert c.patch(f"/api/packets/{dump['id']}", json={"name": "X"}, headers=H(cap)).status_code == 409
    assert c.delete(f"/api/packets/{dump['id']}", headers=H(cap)).status_code == 409
    assert c.put(f"/api/packets/{dump['id']}/publish", json={}, headers=H(cap)).status_code == 409
    qs = c.get(f"/api/packets/{a}", headers=H(cap)).json()["questions"]
    assert c.post("/api/questions/dump", json={"ids": [qs[0]["id"]]}, headers=H(cap)).status_code == 200
    assert [q["id"] for q in c.get(f"/api/packets/{dump['id']}", headers=H(cap)).json()["questions"]] == [qs[0]["id"]]
    # dismissed suggestions are saved with the question
    q = dict(qs[1], stem="What is x?", answer="Y", dismissed=[{"k": "Bare variable@stem", "s": "What is x?"}])
    c.post(f"/api/packets/{a}/save", json={"questions": [q]}, headers=H(cap))
    back = c.get(f"/api/packets/{a}", headers=H(cap)).json()["questions"][0]
    assert back["dismissed"] == [{"k": "Bare variable@stem", "s": "What is x?"}]
    # override needs a current check
    assert c.post(f"/api/questions/{q['id']}/override", headers=H(cap)).status_code == 409
    from roundshare.db import get_db
    from roundshare.questions import check_hash, from_row
    db = get_db()
    row = db.one("SELECT * FROM questions WHERE id = ?", q["id"])
    db.run("UPDATE questions SET checked_at = 'x', check_verdict = 'Major Issues', check_hash = ? WHERE id = ?",
           check_hash(from_row(row)), q["id"])
    assert c.post(f"/api/questions/{q['id']}/override", headers=H(cap)).status_code == 200
    chk = c.get(f"/api/packets/{a}", headers=H(cap)).json()["questions"][0]["check"]
    assert chk["override"] and not chk["stale"]
    # plain and fancy TeX
    sn = c.post("/api/questions/snippet", json={"question": back, "num": 4}, headers=H(cap)).json()
    assert sn["plain"].startswith("{\\centering\\textbf{BONUS}\\par}") and "4) Biology --- \\textit{Short Answer}" in sn["plain"]
    assert sn["tex"].startswith("\\Bonus") and "{4}" in sn["tex"]
    # the admin sees every packet
    ids = {p["id"] for p in c.get("/api/packets", headers=H(c.admin)).json()["packets"]}
    assert a in ids and dump["id"] in ids
    assert c.get(f"/api/packets/{a}", headers=H(c.admin)).json()["can_edit"] is False
    # published packets download their snapshot
    storage.write(f"pdf/{a}/snapshot.pdf", b"%PDF-snapshot")
    c.put(f"/api/packets/{a}/publish", json={"audience": "everyone"}, headers=H(cap))
    db.run("UPDATE packets SET snapshot = ? WHERE id = ?", f"pdf/{a}/snapshot.pdf", a)
    r = c.post("/api/export", json={"packet_ids": [a], "format": "pdf"}, headers=H(cap))
    assert r.status_code == 200 and r.content == b"%PDF-snapshot"
    # import after a given question, into a new packet
    rows = [{"q": {"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "New?", "answer": "A"}}]
    b = c.post("/api/packets", json={"name": "B", "preload": {"n": 2, "subjects": ["Biology"]}}, headers=H(cap)).json()["id"]
    bq = c.get(f"/api/packets/{b}", headers=H(cap)).json()["questions"]
    c.post("/api/import/commit", json={"packet_id": b, "rows": rows, "after": bq[0]["id"]}, headers=H(cap))
    assert c.get(f"/api/packets/{b}", headers=H(cap)).json()["questions"][1]["stem"] == "New?"
    c.post("/api/import/commit", json={"packet_id": b, "rows": rows, "after": ""}, headers=H(cap))
    assert c.get(f"/api/packets/{b}", headers=H(cap)).json()["questions"][0]["stem"] == "New?"
    made = c.post("/api/import/commit", json={"new_packet": {"name": "Fresh", "difficulty": "RR"}, "rows": rows},
                  headers=H(cap)).json()["packets"][0]
    assert c.get(f"/api/packets/{made}", headers=H(cap)).json()["difficulty"] == "RR"


# ------------------------------------------------------------ PDF (inside the Modal image)
@pytest.mark.skipif(not TEX, reason="needs TeX Live (runs in the Modal image)")
def test_pdf_compile_one_packet(tmp_path):
    db = Local(str(tmp_path / "p.sqlite"))
    set_db(db)
    migrate(db)
    rows = appendix_rows()
    pkt = {"id": 1, "name": "Example Tournament 2027", "level": "HS", "school_name": "Example High", "school_slug": "example",
           "first_published_at": None, "published_at": None, "difficulty": "Mid DE", "print_difficulty": 1,
           "contacts": ["kieran.x", "anna_1"], "questions": [importer.row_to_question(r)[0] for r in rows]}
    out = exporter.compile_pdfs(db, [pkt], exporter.clean_settings({"difficulty": True}))
    assert out[1][:4] == b"%PDF"
    # without answers, with the packet's tags, and with the PDF's document properties
    tagged = {**pkt, "tags": ["practice", "invitational"], "created_at": "2026-12-01T10:00:00.000000Z",
              "updated_at": "2026-12-12T10:00:00.000000Z"}
    bare = exporter.compile_pdfs(db, [tagged], exporter.clean_settings({"answers": False, "tags": True}))[1]
    assert bare[:4] == b"%PDF" and len(bare) < len(out[1])
    assert "pdfcreationdate={D:20261201100000Z}" in exporter.main_tex(exporter.clean_settings({}), ["x"], [tagged])
    # authors (initials, accents included) and subcategories in the title line, next to the IDs
    named = {**pkt, "questions": [{**q, "subcategory": "Mechanics", "author_name": "ctimothy", "author_initials": "TÉC"}
                                  for q in pkt["questions"]]}
    assert exporter.compile_pdfs(db, [named], exporter.clean_settings({"authors": "initials", "ids": True}))[1][:4] == b"%PDF"
    # the answer key at the end of the packet
    assert exporter.compile_pdfs(db, [pkt], exporter.clean_settings({"answers": "end"}))[1][:4] == b"%PDF"
    # an official packet: the green badge with its roundshare number (also in greyscale)
    off = {**pkt, "official": 1, "official_date": "2027-01-04", "published_at": "2026-12-22T10:00:00.000000Z",
           "first_published_at": "2026-12-22T10:00:00.000000Z"}   # published: the "(discuss on Discord)" link too
    assert exporter.compile_pdfs(db, [off], exporter.clean_settings({"date": True}))[1][:4] == b"%PDF"
    assert exporter.compile_pdfs(db, [off], exporter.clean_settings({"greyscale": True}))[1][:4] == b"%PDF"


@pytest.mark.skipif(not TEX, reason="needs TeX Live (runs in the Modal image)")
@pytest.mark.parametrize("font", exporter.FONTS)
def test_every_font_compiles(tmp_path, font):
    db = Local(str(tmp_path / "f.sqlite"))
    set_db(db)
    migrate(db)
    rows = appendix_rows()[:6]
    pkt = {"id": 1, "name": "Fonts", "level": "HS", "school_name": "Example High", "school_slug": "example",
           "first_published_at": None, "published_at": None, "difficulty": None, "print_difficulty": 0,
           "contacts": [], "questions": [importer.row_to_question(r)[0] for r in rows]}
    s = exporter.clean_settings({"font": font, "size": 12, "paper": "cream", "greyscale": True, "ids": True,
                                 "date": True, "color1": "B42318", "color2": "2E7D4F", "toptext": "For practice only & fun"})
    out = exporter.compile_pdfs(db, [pkt], s)
    assert out[1][:4] == b"%PDF"


def test_student_packets_and_untag(client):
    c = client
    sid = c.post("/api/admin/schools", json={"name": "Stu"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "stucap", "discord": "sc"}, headers=H(c.admin)).json()["code"]
    s1, s2 = [p["code"] for p in c.post("/api/school/people", json={"usernames": ["onee", "twoo"]}, headers=H(cap)).json()["people"]]
    # a student's packet: theirs and the captains', not the whole school's
    pid = c.post("/api/packets", json={"name": "Mine", "preload": {"n": 1, "subjects": ["Physics"]}}, headers=H(s1)).json()["id"]
    assert c.get(f"/api/packets/{pid}", headers=H(s1)).json()["can_edit"]
    assert c.get(f"/api/packets/{pid}", headers=H(cap)).json()["can_manage"]
    assert c.get(f"/api/packets/{pid}", headers=H(s2)).status_code in (403, 404)
    # tags off several packets at once
    c.post("/api/packets/bulk", json={"ids": [pid], "action": "tag", "tag": "wk1"}, headers=H(cap))
    assert c.get(f"/api/packets/{pid}", headers=H(cap)).json()["tags"] == ["wk1"]
    c.post("/api/packets/bulk", json={"ids": [pid], "action": "untag", "tag": "wk1"}, headers=H(cap))
    assert c.get(f"/api/packets/{pid}", headers=H(cap)).json()["tags"] == []
    # a blank question isn't kept when deleted
    blank = c.get(f"/api/packets/{pid}", headers=H(cap)).json()["questions"][0]["id"]
    c.post("/api/questions/delete", json={"ids": [blank]}, headers=H(cap))
    bins = [p for p in c.get("/api/packets", headers=H(cap)).json()["packets"] if p.get("kind") == "deleted"]
    assert not bins or not c.get(f"/api/packets/{bins[0]['id']}", headers=H(cap)).json()["questions"]
    # imported authors: a captain names an existing person; unknown names are looked up first
    found = c.post("/api/people/lookup", json={"usernames": ["onee", "nobody"]}, headers=H(cap)).json()["found"]
    assert list(found) == ["onee"]
    rows = [{"q": {"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "By onee?", "answer": "A"}, "author_id": found["onee"]}]
    c.post("/api/import/commit", json={"packet_id": pid, "rows": rows}, headers=H(cap))
    q = next(x for x in c.get(f"/api/packets/{pid}", headers=H(cap)).json()["questions"] if x["stem"] == "By onee?")
    assert q["author"]["name"] == "onee"


def test_round16(client, tmp_path):
    c = client
    sid = c.post("/api/admin/schools", json={"name": "Six"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "sixcap", "discord": "sx"}, headers=H(c.admin)).json()["code"]
    st = c.post("/api/school/people", json={"usernames": ["sixa"]}, headers=H(cap)).json()["people"][0]
    me = c.get("/api/me", headers=H(cap)).json()
    # initials: captains set them for anyone in the school (themselves too); 1-3 letters, accents allowed, periods dropped
    assert c.patch(f"/api/people/{st['id']}", json={"initials": "A.É."}, headers=H(cap)).status_code == 200
    assert c.patch(f"/api/people/{me['person']['id']}", json={"initials": "TC"}, headers=H(cap)).status_code == 200
    assert c.patch(f"/api/people/{st['id']}", json={"initials": "ABCD"}, headers=H(cap)).json()["error"] == "bad_initials"
    assert c.patch(f"/api/people/{st['id']}", json={"initials": "A1"}, headers=H(cap)).status_code == 400
    assert c.patch(f"/api/people/{me['person']['id']}", json={"initials": "X"}, headers=H(st["code"])).status_code == 403
    people = {p["username"]: p for p in c.get("/api/school", headers=H(cap)).json()["people"]}
    assert people["sixa"]["initials"] == "AÉ" and people["sixcap"]["initials"] == "TC"
    assert me["reviews_daily"] == 20
    # Move to: before or after a question of another packet
    a = c.post("/api/packets", json={"name": "A", "preload": {"n": 2, "subjects": ["Physics"]}}, headers=H(cap)).json()["id"]
    b = c.post("/api/packets", json={"name": "B", "preload": {"n": 2, "subjects": ["Physics"]}}, headers=H(cap)).json()["id"]
    qa = [q["id"] for q in c.get(f"/api/packets/{a}", headers=H(cap)).json()["questions"]]
    qb = [q["id"] for q in c.get(f"/api/packets/{b}", headers=H(cap)).json()["questions"]]
    assert c.post("/api/questions/move", json={"ids": qa[:2], "packet_id": b, "after": qb[0]}, headers=H(cap)).status_code == 200
    assert [q["id"] for q in c.get(f"/api/packets/{b}", headers=H(cap)).json()["questions"]] == [qb[0], *qa[:2], *qb[1:]]
    c.post("/api/questions/move", json={"ids": [qa[2]], "packet_id": b, "before": qb[0]}, headers=H(cap))
    assert [q["id"] for q in c.get(f"/api/packets/{b}", headers=H(cap)).json()["questions"]][0] == qa[2]
    # several questions copied at once
    qs = [{"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": f"What is {i}?", "answer": str(i)} for i in (1, 2)]
    r = c.post("/api/questions/snippet", json={"questions": [{"question": q, "num": i} for i, q in enumerate(qs, 1)]}, headers=H(cap)).json()
    assert r["csv"].count("\n") == 1 and "What is 2?" in r["tex"]
    txt = c.post("/api/prompt", json={"kind": "check", "questions": qs, "level": "HS"}, headers=H(cap)).json()["text"]
    assert "What is 1?" in txt and "What is 2?" in txt and "JSON array" in txt
    # an unfinished question is never checked (the AI writes no content)
    blank = c.get(f"/api/packets/{b}", headers=H(cap)).json()["questions"]
    if True:
        q = {**blank[0], "kind": "MC", "stem": "Which?", "options": ["One", "", "Three", "Four"], "answer": "W"}
        saved = c.post(f"/api/packets/{b}/save", json={"questions": [q], "order": [x["id"] for x in blank]}, headers=H(cap))
        assert saved.status_code == 200, saved.json()
        assert c.post(f"/api/questions/{q['id']}/check", headers=H(cap)).json().get("error") == "unfinished"


def test_pdf_settings_authors_subcategories(tmp_path):
    db = Local(str(tmp_path / "w.sqlite"))
    set_db(db)
    migrate(db)
    rows = appendix_rows()
    qs = [{**importer.row_to_question(r)[0], "subcategory": "Mechanics", "author_name": "ctimothy", "author_initials": ""} for r in rows]
    pkt = {"id": 1, "name": "T", "level": "HS", "school_name": "X", "school_slug": "x", "first_published_at": None,
           "published_at": None, "contacts": [], "questions": qs}
    def tex(settings):
        d = tmp_path / str(len(list(tmp_path.iterdir())))
        exporter.write_project(db, str(d), [pkt], exporter.clean_settings(settings))
        return "".join(f.read_text(encoding="utf-8") for f in (d / "Packets").glob("*.tex"))
    plain = tex({"subcategories": True, "authors": "none"})
    assert "subcategory={Mechanics}" in plain and "author=" not in plain
    assert "subcategory=" not in tex({"subcategories": False})
    assert "author={ctimothy}" in tex({"authors": "usernames"}) and "author={NA}" in tex({"authors": "initials"})
    assert exporter.clean_settings({"authors": "junk"})["authors"] == "none"
    # the answer key at the end: no answers under the questions, a numbered key after them
    key = tex({"answers": "end"})
    assert "ANSWER KEY" in key and exporter.main_tex(exporter.clean_settings({"answers": "end"})).count("noanswers") == 1
    back = SB.tex_to_rows(plain)
    assert back[0]["subcategory"] == "Mechanics"


def test_round17(client):
    from roundshare import lenient
    from roundshare.util import all_settings
    c = client
    sid = c.post("/api/admin/schools", json={"name": "Sev"}, headers=H(c.admin)).json()["id"]
    sid2 = c.post("/api/admin/schools", json={"name": "Other"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "sevcap", "discord": "sv"}, headers=H(c.admin)).json()["code"]
    cap2 = c.post("/api/admin/captains", json={"school_id": sid2, "username": "othcap", "discord": "ot"}, headers=H(c.admin)).json()["code"]
    st = c.post("/api/school/people", json={"usernames": ["sevstu"]}, headers=H(cap)).json()["people"][0]
    # groups: made by name, like tags; on an edit list they give their members access
    g = c.post(f"/api/people/{st['id']}/groups", json={"name": "Varsity"}, headers=H(cap)).json()["group_id"]
    groups = c.get("/api/school/groups", headers=H(cap)).json()["groups"]
    assert {x["name"] for x in groups} == {"Captains", "Varsity"} and next(x for x in groups if x["name"] == "Varsity")["members"] == [st["id"]]
    pid = c.post("/api/packets", json={"name": "Grp", "preload": {"n": 1, "subjects": ["Physics"]}}, headers=H(cap)).json()["id"]
    assert c.put(f"/api/packets/{pid}/access", json={"entries": [{"school_id": sid}, {"group_id": g}]}, headers=H(cap)).status_code == 200
    eds = c.get(f"/api/packets/{pid}", headers=H(cap)).json()["editors"]
    assert {"group_id": g, "name": "Varsity (Sev)"} in eds
    dirx = c.get("/api/directory", headers=H(cap2)).json()
    assert not any(x["name"] == "Varsity" for x in dirx["groups"]) and sum(x["kind"] == "captains" for x in dirx["groups"]) == 2
    # published to "captains": every school's captains see it, and the school's own students; other students don't
    c.put(f"/api/packets/{pid}/publish", json={"audience": "captains"}, headers=H(cap))
    assert c.get(f"/api/packets/{pid}", headers=H(cap2)).status_code == 200
    assert c.get(f"/api/packets/{pid}", headers=H(st["code"])).status_code == 200
    st2 = c.post("/api/school/people", json={"usernames": ["othstu"]}, headers=H(cap2)).json()["people"][0]
    assert c.get(f"/api/packets/{pid}", headers=H(st2["code"])).status_code in (403, 404)
    # the new school year: grades up, graduates removed, a new join code
    c.patch(f"/api/people/{st['id']}", json={"grade": "12"}, headers=H(cap))
    old = c.get("/api/school", headers=H(cap)).json()["school"]["join_code"]
    r = c.post("/api/school/new-year", json={"grades": True, "unc": "remove", "join_code": True}, headers=H(cap)).json()
    assert r["removed"] == 1 and r["join_code"] != old
    assert all(p["username"] != "sevstu" for p in c.get("/api/school", headers=H(cap)).json()["people"])
    assert c.get("/api/me", headers=H(cap)).json()["new_year_due"] is False
    # joining with initials
    jc = c.get("/api/school", headers=H(cap)).json()["school"]["join_code"]
    c.post("/api/join", json={"code": jc, "username": "joiner", "initials": "JÖ"})
    assert next(p for p in c.get("/api/school", headers=H(cap)).json()["people"] if p["username"] == "joiner")["initials"] == "JÖ"
    # settings come from the code: only the admin's Discord is stored from the dashboard
    c.put("/api/admin/settings", json={"warm_hours": "1-2", "admin_discord": "someone"}, headers=H(c.admin))
    s = all_settings(__import__("roundshare.db", fromlist=["get_db"]).get_db())
    assert s["admin_discord"] in ("someone", "timothyc.") and s["ai_model_review"] == ["gemini-helium", "gemini-4-hydrogen"]
    # lenient JSON: AI slips read anyway; what still fails says where
    assert lenient.loads('[{"stem": "a", "answer": "B",},]') == [{"stem": "a", "answer": "B"}]
    assert lenient.loads('[{"stem": "one"}, {"stem": "tw') == [{"stem": "one"}]
    assert lenient.explain('[{"stem": "a" : }]')["line"] == 1
    # order problems count every slot: a written toss-up before an empty bonus is a pair
    w = pairing_warnings([dict(type="TOSS-UP", subject="Physics", stem="x", check=None), dict(type="BONUS", subject="Physics", stem="", check=None)])
    assert not any(x["code"] in ("tu_tu", "b_b") for x in w) and any(x["code"] == "empty" for x in w)


def test_round18(client):
    from roundshare import lenient
    from roundshare.db import get_db, jdump, jload
    c = client
    sid = c.post("/api/admin/schools", json={"name": "Eight"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "eightcap", "discord": "ec"}, headers=H(c.admin)).json()["code"]
    # a pasted piece of an AI reply whose start was cut off: the complete questions in it are read, and it says where it broke
    frag = ('ct": [], "notes": "", "parts": [], "flags": [] }, { "type": "TOSSUP", "num": 2, "subject": "Chemistry", "kind": "MC", '
            '"stem": "Which metal forms the most stable nitrides?", "options": ["Lithium", "Sodium", "Potassium", "Rubidium"], "answer": "W" }, '
            '{ "type": "BONUS", "num": 2, "subject": "Biology", "kind": "SA", "stem": "What enzyme extends telomeres?", "answer": "TELOMERASE" }, '
            '{ "type": "TOSSUP", "stem": "Cut off he')
    got = c.post("/api/import/parse", data={"text": frag}, headers=H(cap)).json()
    assert got["source"] == "json" and len(got["rows"]) == 2 and got["json_error"]["why"] == "Cut off"
    assert len(lenient.salvage(frag)) == 2
    # a review reply cut off before its closing brace is still read
    from roundshare import ai
    assert ai.extract_json('{"changes": [{"ref": "TU1", "kinds": ["style"], "fields": {"stem": "A?"}, "reason": "r"}], "summ')["changes"][0]["ref"] == "TU1"
    # a packet review's suggestion: made by hand on save it goes; accepted in part, only those fields change
    pid = c.post("/api/packets", json={"name": "Rev", "preload": {"n": 1, "subjects": ["Physics"]}}, headers=H(cap)).json()["id"]
    q1, q2 = c.get(f"/api/packets/{pid}", headers=H(cap)).json()["questions"]
    for q, stem in ((q1, "Wht is speed?"), (q2, "What is mass")):
        q.update(stem=stem, answer="x")
    c.post(f"/api/packets/{pid}/save", json={"questions": [q1, q2]}, headers=H(cap))
    q1, q2 = c.get(f"/api/packets/{pid}", headers=H(cap)).json()["questions"]
    db = get_db()
    res = {"version": 2, "not_ready": [], "applied": [], "packet": [], "cannot": [], "summary": "", "refs": {}, "originals": {},
           "suggestions": [{"id": 1, "qid": q1["id"], "ref": "TU1", "kinds": ["style"], "fields": {"stem": "What is speed?"},
                            "before": {"stem": "Wht is speed?"}, "reason": "r", "status": "pending"},
                           {"id": 2, "qid": q2["id"], "ref": "B1", "kinds": ["style", "answer"], "fields": {"stem": "What is mass?", "answer": "Y"},
                            "before": {"stem": "What is mass", "answer": "x"}, "reason": "r", "status": "pending"}]}
    rid = db.run("INSERT INTO packet_reviews (packet_id, requested_by, day, status, content_hash, created_at, result) VALUES (?, 1, 'd', 'done', 'h', 't', ?)",
                 pid, jdump(res)).rowid
    q1["stem"] = "What is speed?"
    c.post(f"/api/packets/{pid}/save", json={"questions": [q1]}, headers=H(cap))
    left = jload(db.one("SELECT result FROM packet_reviews WHERE id = ?", rid)["result"])["suggestions"]
    assert [s["id"] for s in left] == [2]
    r = c.post(f"/api/reviews/{rid}/suggestions/2", json={"accept": True, "fields": ["answer"], "seen": {"answer": "x"}}, headers=H(cap)).json()
    got = next(q for q in c.get(f"/api/packets/{pid}", headers=H(cap)).json()["questions"] if q["id"] == q2["id"])
    assert got["answer"] == "Y" and got["stem"] == "What is mass" and r["result"]["suggestions"][0]["rejected_fields"] == {"stem": "What is mass?"}
    # Ctrl+Z takes the decision back: the question and the whole suggestion as before; once more and there is nothing left
    back = c.post(f"/api/reviews/{rid}/suggestions/2/undo", headers=H(cap)).json()["result"]["suggestions"][0]
    assert back["status"] == "pending" and set(back["fields"]) == {"stem", "answer"} and "rejected_fields" not in back
    assert next(q for q in c.get(f"/api/packets/{pid}", headers=H(cap)).json()["questions"] if q["id"] == q2["id"])["answer"] == "x"
    assert c.post(f"/api/reviews/{rid}/suggestions/2/undo", headers=H(cap)).status_code == 409
    c.post(f"/api/reviews/{rid}/suggestions/2", json={"accept": False}, headers=H(cap))
    assert c.post(f"/api/reviews/{rid}/suggestions/2/undo", headers=H(cap)).json()["result"]["suggestions"][0]["status"] == "pending"
    # closing a review doesn't bring an older failed one back
    db.run("UPDATE packet_reviews SET id = id + 1000 WHERE id = ?", rid)
    db.run("INSERT INTO packet_reviews (id, packet_id, requested_by, day, status, content_hash, created_at, result) VALUES (900, ?, 1, 'd', 'failed', 'h', 't', '{}')", pid)
    c.delete(f"/api/reviews/{rid + 1000}", headers=H(cap))
    assert "review" not in c.get(f"/api/packets/{pid}", headers=H(cap)).json()
    # the new school year can erase the Deleted packet's questions for good
    c.post("/api/questions/delete", json={"ids": [got["id"]]}, headers=H(cap))
    assert c.post("/api/school/new-year", json={"purge_deleted": True}, headers=H(cap)).json()["purge_deleted"] == 1
    assert not db.one("SELECT 1 FROM questions WHERE id = ?", got["id"])
    # the admin edits a captain's initials and Discord in one go
    cid = next(p for p in c.get("/api/admin", headers=H(c.admin)).json()["captains"] if p["username"] == "eightcap")["id"]
    assert c.patch(f"/api/people/{cid}", json={"initials": "EC", "discord": "newname"}, headers=H(c.admin)).status_code == 200
    p = next(p for p in c.get("/api/admin", headers=H(c.admin)).json()["captains"] if p["id"] == cid)
    assert p["initials"] == "EC" and p["discord"] is None   # a Discord name shows only once they verified in the server


def test_voice_session(client, monkeypatch):
    """Voice mode: an ephemeral Live token minted with the whole setup locked in, tried key by key; logs go to stdout."""
    from roundshare import api as apimod
    c = client
    sid = c.post("/api/admin/schools", json={"name": "Voc"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "voccap", "discord": "vc"}, headers=H(c.admin)).json()["code"]
    monkeypatch.setattr(apimod.ai, "keys_for", lambda p: ["k1", "k2"])
    sent = []

    class R:
        def __init__(self, code, body): self.status_code, self._b, self.text = code, body, str(body)
        def json(self): return self._b

    def post(url, headers=None, json=None, timeout=None):
        sent.append((headers["x-goog-api-key"], json))
        return R(429, {}) if len(sent) == 1 else R(200, {"name": "auth_tokens/abc"})
    monkeypatch.setattr(apimod.httpx, "post", post)
    r = c.post("/api/voice/session", json={}, headers=H(cap)).json()
    assert r["url"].endswith("access_token=auth_tokens/abc") and r["model"] == "gemini-4-live"
    setup = sent[-1][1]["bidiGenerateContentSetup"]
    assert setup["tools"][0]["functionDeclarations"][0]["name"] == "update_question" and "SUBCATEGORIES" in setup["systemInstruction"]["parts"][0]["text"]
    assert len(sent) == 2 and sent[0][0] != sent[1][0]   # the next key when one refuses
    r = c.post("/api/voice/session", json={"handle": "h1"}, headers=H(cap)).json()
    assert sent[-1][1]["bidiGenerateContentSetup"]["sessionResumption"] == {"handle": "h1"}
    assert c.post("/api/voice/log", json={"lines": ["heard hello"]}, headers=H(cap)).json()["ok"]


def test_presets_releases_tags(client):
    """School and tag PDF presets, tag renames (merging), publishing with PDF settings, and releases to one's own school."""
    from roundshare.db import get_db
    c = client
    s1 = c.post("/api/admin/schools", json={"name": "PubA"}, headers=H(c.admin)).json()["id"]
    s2 = c.post("/api/admin/schools", json={"name": "PubB"}, headers=H(c.admin)).json()["id"]
    a = c.post("/api/admin/captains", json={"school_id": s1, "username": "pubacap", "discord": "pa"}, headers=H(c.admin)).json()["code"]
    b = c.post("/api/admin/captains", json={"school_id": s2, "username": "pubbcap", "discord": "pb"}, headers=H(c.admin)).json()["code"]
    bs = c.post("/api/school/people", json={"usernames": ["pubbstu", "pubbtwo"]}, headers=H(b)).json()["people"]
    assert c.put("/api/presets", json={"tag": "", "settings": {"font": "sans1"}}, headers=H(a)).json()["settings"]["font"] == "sans1"
    c.put("/api/presets", json={"tag": "Practice", "settings": {"answers": "end"}}, headers=H(a))
    pr = c.get("/api/presets", headers=H(a)).json()["presets"]
    assert pr[""]["font"] == "sans1" and pr["practice"]["answers"] == "end"
    pid = c.post("/api/packets", json={"name": "Pub", "preload": {"n": 1, "subjects": ["Physics"]}}, headers=H(a)).json()["id"]
    c.put(f"/api/packets/{pid}/tags", json={"tags": ["Practice", "Old"]}, headers=H(a))
    # renaming into an existing name merges; the preset follows the name
    assert c.put("/api/tags/rename", json={"old": "Practice", "new": "Drill"}, headers=H(a)).json()["merged"] is False
    assert c.get("/api/presets", headers=H(a)).json()["presets"]["drill"]["answers"] == "end"
    assert c.put("/api/tags/rename", json={"old": "Old", "new": "drill"}, headers=H(a)).json()["merged"] is True
    assert c.get(f"/api/packets/{pid}", headers=H(a)).json()["tags"] == ["drill"]
    # published with its own PDF settings (kept on the packet)
    c.put(f"/api/packets/{pid}/publish", json={"audience": "captains", "pdf_settings": {"ids": True}}, headers=H(a))
    assert c.get(f"/api/packets/{pid}", headers=H(a)).json()["pdf_settings"]["ids"] is True
    # another school's captain releases it to one student of their own school
    assert c.get(f"/api/packets/{pid}", headers=H(bs[0]["code"])).status_code in (403, 404)
    assert c.put(f"/api/packets/{pid}/release", json={"entries": [{"person_id": bs[0]["id"]}]}, headers=H(b)).status_code == 200
    assert c.get(f"/api/packets/{pid}", headers=H(bs[0]["code"])).status_code == 200
    assert c.get(f"/api/packets/{pid}", headers=H(bs[1]["code"])).status_code in (403, 404)
    assert c.get(f"/api/packets/{pid}", headers=H(b)).json()["released"][0]["person_id"] == bs[0]["id"]
    c.put(f"/api/packets/{pid}/release", json={"entries": [{"school_id": s2}]}, headers=H(b))
    assert c.get(f"/api/packets/{pid}", headers=H(bs[1]["code"])).status_code == 200
    assert c.put(f"/api/packets/{pid}/release", json={"entries": []}, headers=H(a)).status_code == 409   # not for its own school


def test_generate(client, monkeypatch, tmp_path):
    """Generate: a small stand-in bank, a generated packet (pairs from one round), read lists, deleting with unread."""
    from roundshare import gen, storage
    monkeypatch.setattr(storage, "ROOT", str(tmp_path / "data"))
    head = "id,set,year,level,round,num,type,subject,format,question,w,x,y,z,answer,accept,reject,notes,subcategory\n"
    rows = []
    for rnd in ("RR1", "RR2", "DE1"):
        for n in range(1, 5):
            for t in ("TOSS-UP", "BONUS"):
                subj = "Physics" if n % 2 else "Biology"
                rows.append(f"{rnd}{n}{t[0]},Test Open 2025,2025,HS,{rnd},{n},{t},{subj},Short Answer,Question {rnd} {n} {t}?,,,,,ANSWER {n},,,,Mechanics")
    files = {"questions.csv": head + "\n".join(rows) + "\n", "doe-questions.csv": head, "practice-questions.csv": head,
             "visual-bonuses.csv": head.strip() + ",image\n", "difficulty.csv": "id,d\nRR11T,3.5\n"}

    class R:
        def __init__(self, text): self.text, self.headers, self.status_code = text, {"etag": str(len(text))}, 200

    class C:
        def __init__(self, **k): pass
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def head(self, url): return R(files[url.rsplit("/", 1)[1]])
        def get(self, url): return R(files[url.rsplit("/", 1)[1]])
    monkeypatch.setattr(gen.httpx, "Client", C)
    gen._conn.clear()
    c = client
    sid = c.post("/api/admin/schools", json={"name": "Gen"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "gencap", "discord": "gc"}, headers=H(c.admin)).json()["code"]
    m = c.get("/api/gen/meta", headers=H(cap)).json()
    assert m["count"] == 24 and m["sets"][0]["rounds"][0]["round"] == "RR1" and m["sets"][0]["rounds"][-1]["stage"] == "early"
    r = c.post("/api/gen/packets", json={"name": "P", "params": {"count": 3, "types": {"tu": True, "b": True}, "subjects": ["Physics", "Biology"],
                                                                   "stages": ["rr"]}}, headers=H(cap)).json()
    assert r["count"] == 6
    p = c.get(f"/api/gen/packets/{r['id']}", headers=H(cap)).json()
    qs = p["questions"]
    assert [q["type"] for q in qs] == ["TOSS-UP", "BONUS"] * 3 and qs[0]["round"] == qs[1]["round"] and qs[0]["num"] == qs[1]["num"]
    assert all(q["round"] in ("RR1", "RR2") for q in qs)
    reads = c.get("/api/gen/reads", headers=H(cap)).json()
    assert reads["count"] == 6 and reads["batches"][0]["source"].startswith("packet:")
    # the rest given back (web version's Return rest): off the read list again
    assert c.post(f"/api/gen/packets/{r['id']}/unread", json={"qids": [q["id"] for q in qs[4:]] + ["nope"]}, headers=H(cap)).json()["count"] == 2
    assert c.get("/api/gen/reads", headers=H(cap)).json()["count"] == 4
    assert len(c.get(f"/api/gen/packets/{r['id']}", headers=H(cap)).json()["questions"]) == 4   # they leave the packet
    assert [x["count"] for x in c.get("/api/gen/packets", headers=H(cap)).json()["packets"] if x["id"] == r["id"]] == [4]
    # unread only: a second packet never repeats them; a whole round on the read list counts too
    c.post("/api/gen/reads", json={"rounds": [{"set": "Test Open 2025", "round": "RR2"}]}, headers=H(cap))
    r2 = c.post("/api/gen/packets", json={"params": {"count": 10, "types": {"tu": True}, "stages": ["rr"]}}, headers=H(cap))
    ids2 = [q["id"] for q in c.get(f"/api/gen/packets/{r2.json()['id']}", headers=H(cap)).json()["questions"]] if r2.status_code == 200 else []
    assert not set(ids2) & {q["id"] for q in qs[:4]} and all(not i.startswith("RR2") for i in ids2)
    # deleting with unread takes its questions off the read list
    before = c.get("/api/gen/reads", headers=H(cap)).json()["count"]
    c.delete(f"/api/gen/packets/{r['id']}?unread=1", headers=H(cap))
    not_rr2 = sum(1 for q in qs[:4] if not q["id"].startswith("RR2"))   # those in RR2 stay read (the whole round is on the list)
    assert c.get("/api/gen/reads", headers=H(cap)).json()["count"] == before - not_rr2


def test_unicode_identify_texsafe():
    from roundshare import gen
    from roundshare.importer import row_to_question
    assert convert_text("H₂O at 25℃, ½ ≤ x")[0] == "H$_{2}$O at 25$^\\circ\\text{C}$, $\\frac{1}{2}$ $\\le$ x"
    assert convert_text("10⁻³")[0] == "10$^{-3}$" and convert_text("αβ")[0] == "$\\alpha\\beta$"
    row = {"type": "Bonus", "subject": "Physics", "format": "Short Answer", "answer": "1 and 3 only",
           "question": "Identify all of the following three forces that stay constant:\n1) Gravity\n2) Air Resistance\n3) Normal Force"}
    q, _ = row_to_question(row)
    assert q["kind"] == "IDENTIFY" and q["answer"] == "13" and q["options"] == ["Gravity", "Air Resistance", "Normal Force"]
    q, _ = row_to_question({**row, "answer": "3, 2, 1", "question": "Order these by size:\n1) A\n2) B\n3) C"})
    assert q["kind"] == "ORDER" and q["answer"] == "321"
    assert gen.texsafe("$\\frac{1}{2}$ and $\\ket{0}$ and 5% of $x") == "$\\frac{1}{2}$ and \\ket{0} and 5% of \\$x"
    assert gen.texsafe("$\\frac{1}{2$") == "\\frac{1}{2" and gen.texsafe("$x^2$", plain=True) == "x^2"


def test_similar_packets(client):
    c = client
    from roundshare import similar
    assert similar.score("a train is accelerating on a train track identify all", "A train is accelerating on a train track. Identify all of these") > 0.8
    assert similar.score("the mitochondria is the powerhouse of the cell", "which planet has the highest density") < 0.3


def test_move_replaces_blanks(client):
    c = client
    sid = c.post("/api/admin/schools", json={"name": "Blank High"}, headers=H(c.admin)).json()["id"]
    cap = c.post("/api/admin/captains", json={"school_id": sid, "username": "blanky", "discord": "blanky.x"}, headers=H(c.admin)).json()["code"]
    tgt = c.post("/api/packets", json={"name": "T", "preload": {"n": 2, "subjects": ["Biology", "Physics"]}}, headers=H(cap)).json()["id"]
    src = c.post("/api/import/commit", json={"new_packet": {"name": "S"}, "rows": [
        {"q": {"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "P?", "answer": "A"}},
        {"q": {"type": "TOSS-UP", "subject": "Biology", "kind": "SA", "stem": "B?", "answer": "A"}}]}, headers=H(cap)).json()["packets"][0]
    before = c.get(f"/api/packets/{tgt}", headers=H(cap)).json()["questions"]
    ids = [q["id"] for q in c.get(f"/api/packets/{src}", headers=H(cap)).json()["questions"]]
    assert c.post("/api/questions/move", json={"ids": ids, "packet_id": tgt}, headers=H(cap)).status_code == 200
    after = c.get(f"/api/packets/{tgt}", headers=H(cap)).json()["questions"]
    assert len(after) == len(before)   # each took a blank of its type and subject
    order = [(q["type"], q["subject"], q["stem"]) for q in after]
    assert ("TOSS-UP", "Biology", "B?") in order and ("TOSS-UP", "Physics", "P?") in order
    # off: they go to the end, blanks kept
    src2 = c.post("/api/import/commit", json={"new_packet": {"name": "S2"}, "rows": [
        {"q": {"type": "BONUS", "subject": "Physics", "kind": "SA", "stem": "Q?", "answer": "A"}}]}, headers=H(cap)).json()["packets"][0]
    q2 = c.get(f"/api/packets/{src2}", headers=H(cap)).json()["questions"][0]["id"]
    c.post("/api/questions/move", json={"ids": [q2], "packet_id": tgt, "replace_blanks": False}, headers=H(cap))
    last = c.get(f"/api/packets/{tgt}", headers=H(cap)).json()["questions"]
    assert len(last) == len(after) + 1 and last[-1]["stem"] == "Q?"


def test_official(client):
    c = client
    sa = c.post("/api/admin/schools", json={"name": "Alpha"}, headers=H(c.admin)).json()["id"]
    sb = c.post("/api/admin/schools", json={"name": "Beta"}, headers=H(c.admin)).json()["id"]
    ca = c.post("/api/admin/captains", json={"school_id": sa, "username": "alphacap", "discord": "alpha.cap"}, headers=H(c.admin)).json()["code"]
    cb = c.post("/api/admin/captains", json={"school_id": sb, "username": "betacap", "discord": "beta.cap"}, headers=H(c.admin)).json()["code"]
    rows = [{"q": {"type": "TOSS-UP", "subject": "Physics", "kind": "SA", "stem": "What?", "answer": "A"}},
            {"q": {"type": "BONUS", "subject": "Physics", "kind": "MC", "stem": "Which?", "options": ["x", "y", "z", "w"], "answer": "W"}}]
    pid = c.post("/api/import/commit", json={"new_packet": {"name": "Round"}, "rows": rows}, headers=H(ca)).json()["packets"][0]
    assert c.put(f"/api/packets/{pid}/official", json={"date": "2026-12-22"}, headers=H(ca)).status_code == 400   # not a due date
    r = c.put(f"/api/packets/{pid}/official", json={"date": "2027-01-04", "detail": "A:1"}, headers=H(ca)).json()
    assert r["name"] == "Alpha (A:1) 1/4/2027" and r["number"] == 2
    assert c.patch(f"/api/packets/{pid}", json={"name": "Other"}, headers=H(ca)).status_code == 409
    # strict: a duplicate choice or a blank question keeps it from being published
    bad = c.post("/api/import/commit", json={"new_packet": {"name": "Bad"}, "rows": rows[:1] + [{"q": {**rows[1]["q"], "options": ["x", "x", "z", "w"]}}]},
                 headers=H(ca)).json()["packets"][0]
    c.put(f"/api/packets/{bad}/official", json={"date": "2026-12-21"}, headers=H(ca))
    e = c.put(f"/api/packets/{bad}/publish", json={"audience": "everyone"}, headers=H(ca))
    assert e.status_code == 400 and any(x["text"] == "Duplicate choices" for x in e.json()["detail"]["problems"])
    assert c.put(f"/api/packets/{pid}/publish", json={"audience": "everyone"}, headers=H(ca)).status_code == 200
    me_p = next(p for p in c.get("/api/packets", headers=H(ca)).json()["packets"] if p["id"] == pid)
    assert me_p["official"] and me_p["audience"] == "captains" and me_p["official_number"] == 2
    o = c.get("/api/official", headers=H(cb)).json()
    item = next(x for s in o["seasons"] for d in s["dates"] if d["date"] == "2027-01-04" for x in d["packets"])
    assert item["label"] == "Alpha (A:1)" and item["count"] == 2 and not item["released"] and item["can_open"]
    c.put(f"/api/packets/{pid}/release", json={"entries": [{"school_id": sb}]}, headers=H(cb))
    o = c.get("/api/official", headers=H(cb)).json()
    assert next(x for s in o["seasons"] for d in s["dates"] for x in d["packets"] if x["id"] == pid)["released"]
    mine = next(x for s in c.get("/api/official", headers=H(ca)).json()["seasons"] for d in s["dates"] for x in d["packets"] if x["id"] == pid)
    assert [s["released"] for s in mine["releases"]].count(True) == 1 and mine["releases"][0]["released"]   # which schools released it
    # the admin moves the season's last date (a due date) and the next season's start
    s0 = c.get("/api/admin/official", headers=H(c.admin)).json()["seasons"][0]
    assert s0["start"] == "2026-12-21" and s0["end"] == "2027-04-12" and s0["next"] == "2027-09-06"
    assert c.put("/api/admin/official", json={"start": "2026-12-21", "end": "2027-04-13"}, headers=H(c.admin)).status_code == 400
    s0 = c.put("/api/admin/official", json={"start": "2026-12-21", "end": "2027-05-10"}, headers=H(c.admin)).json()["seasons"][0]
    assert s0["end"] == "2027-05-10" and s0["dates"][-1] == "2027-05-10"


def test_discord_bot(client, monkeypatch):
    import json as _json
    from nacl.signing import SigningKey
    from roundshare import discordbot
    c = client
    sk = SigningKey.generate()
    monkeypatch.setenv("DISCORD_PUBLIC_KEY", sk.verify_key.encode().hex())
    monkeypatch.setenv("DISCORD_BOT_TOKEN", "x")
    monkeypatch.setenv("DISCORD_APP_ID", "1")
    calls = []
    monkeypatch.setattr(discordbot, "rest", lambda m, path, body=None, reason=None, ok404=False: calls.append((m, path, body)) or
                        ({"id": "555", "roles": []} if m in ("GET", "POST") else None))

    def send(obj):
        raw = _json.dumps(obj).encode()
        stamp = "1700000000"
        sig = sk.sign(stamp.encode() + raw).signature.hex()
        return c.post("/api/discord/interactions", content=raw, headers={"x-signature-ed25519": sig, "x-signature-timestamp": stamp,
                                                                         "content-type": "application/json"})
    assert c.post("/api/discord/interactions", content=b"{}", headers={"x-signature-ed25519": "00", "x-signature-timestamp": "1"}).status_code == 401
    assert send({"type": 1}).json() == {"type": 1}
    sid = c.post("/api/admin/schools", json={"name": "Disco"}, headers=H(c.admin)).json()["id"]
    code = c.post("/api/admin/captains", json={"school_id": sid, "username": "disco"}, headers=H(c.admin)).json()["code"]   # no Discord name needed
    from roundshare.db import get_db
    discordbot.save_cfg(get_db(), {"guild": "1", "channels": {"verify": "2", "roundshare": "3"}, "roles": {}})
    user = {"member": {"user": {"id": "777", "username": "disco_dc"}}}
    # the Verify button opens the popup; a join code and a wrong code are refused; a good one asks to confirm
    assert send({"type": 3, **user, "data": {"custom_id": "verify"}}).json()["type"] == 9
    modal = lambda v: {"type": 5, **user, "data": {"custom_id": "verify_modal", "components": [{"type": 1, "components": [{"custom_id": "code", "value": v}]}]}}
    say = lambda r: r.json()["data"]["embeds"][0]["description"]   # every reply is an embed
    assert "join code" in say(send(modal("JOINABCDEF")))
    assert "not recognized" in say(send(modal("wrongwrong")))
    r = send(modal(code)).json()["data"]
    assert "disco (Disco)" in r["embeds"][0]["description"]
    yes = r["components"][0]["components"][0]["custom_id"]
    assert "Welcome" not in say(send({"type": 3, "member": {"user": {"id": "888"}}, "data": {"custom_id": yes}}))   # someone else's button
    done = send({"type": 3, **user, "data": {"custom_id": yes}}).json()
    assert done["type"] == 7 and "Welcome" in done["data"]["embeds"][0]["description"]
    assert "already verified" in say(send({"type": 3, **user, "data": {"custom_id": "verify"}}))   # no second time
    me = c.get("/api/me", headers=H(code)).json()
    assert me["discord_linked"] and get_db().one("SELECT discord FROM people WHERE username = 'disco'")["discord"] == "disco_dc"
    assert any(m == "PATCH" and "/members/777" in p and b.get("nick") == "disco" for m, p, b in calls)
    # /stats answers for everyone; the reminder lists schools without an official packet, pinging their captains
    st = send({"type": 2, **user, "data": {"name": "stats", "options": [{"name": "timeframe", "value": "all"}]}}).json()
    assert st["type"] == 4 and "flags" not in st["data"]
    st = send({"type": 2, **user, "data": {"name": "stats", "options": [{"name": "from", "value": "12/1/26"}, {"name": "to", "value": "12/31/26"}]}}).json()
    assert "12/1/26–12/31/26" in st["data"]["embeds"][0]["title"]
    assert discordbot.parse_when("1/5/27 7:30pm").isoformat().startswith("2027-01-06T03:30")
    # the tracker lists every school (❌ until it publishes); the reminder pings each missing school's captains role
    body = discordbot.summary_body(get_db(), "2027-01-04")
    assert "❌ Disco" in body["embeds"][0]["description"]
    capt = discordbot.cfg(get_db())["roles"].get(f"capt:{sid}")
    assert capt and discordbot.ping_body(get_db(), "2027-01-04", "999")["content"] == f"<@&{capt}>"
    # /scrim create opens a popup; its submission makes scrim-1
    m = send({"type": 2, **user, "data": {"name": "scrim", "options": [{"type": 1, "name": "create"}]}}).json()
    assert m["type"] == 9 and m["data"]["custom_id"] == "scrim_new"
    r = send({"type": 5, **user, "data": {"custom_id": "scrim_new", "components": [
        {"type": 18, "component": {"custom_id": "schools", "values": [str(sid)]}}, {"type": 18, "component": {"custom_id": "users", "values": ["123"]}},
        {"type": 18, "component": {"custom_id": "opens", "value": "1/5/27 7pm"}}, {"type": 18, "component": {"custom_id": "hours", "value": "2"}},
        {"type": 18, "component": {"custom_id": "access", "values": ["open"]}}]}}).json()
    assert "scrim-1" in r["data"]["embeds"][0]["description"]
    row_ = get_db().one("SELECT * FROM scrims WHERE id = 1")
    assert row_["access"] == "open" and "123" in row_["users"] and row_["opens_at"].startswith("2027-01-06T03:00")
    # /discuss: the published packets this person can see, by name; then the channel, made the first time
    pid = c.post("/api/packets", json={"name": "Talk about me"}, headers=H(code)).json()["id"]
    ask = lambda v, t=4: send({"type": t, "token": "tok", **user, "data": {"name": "discuss", "options": [{"name": "packet", "value": v, "focused": t == 4}]}}).json()
    assert ask("talk")["data"]["choices"] == []   # not published yet
    get_db().run("UPDATE packets SET published_at = '2027-01-01T00:00:00Z', audience = 'everyone' WHERE id = ?", pid)
    assert ask("talk")["data"]["choices"] == [{"name": "Talk about me (Disco)", "value": str(pid)}]
    me_ = discordbot.as_me(get_db(), "777")
    assert me_.captain and me_.p["groups"]
    for want, says in ((str(pid), "Created"), ("talk", "you're in"), ("999999", "No published packet")):
        calls.clear()
        discordbot.discuss_answer(get_db(), "tok", me_, want)
        m, path, body = calls[-1]
        assert m == "PATCH" and path.endswith("/tok/messages/@original") and says in body["embeds"][0]["description"]
        if says == "Created":   # only the bot, the school's captains (by role) and the person asking see it
            made = next(b for m, pa, b in calls if m == "POST" and pa.endswith("/channels") and b["type"] == 0)
            assert made["parent_id"] == "555" and made["topic"].endswith(f"#/read/{pid}") and made["topic"].startswith("Talk about me (Disco) · ")
            over = made["permission_overwrites"]
            roles = discordbot.cfg(get_db())["roles"]
            assert [o["id"] for o in over if "allow" in o][1:] == [roles[f"capt:{sid}"], "777"]
            first = next(b for m, pa, b in calls if m == "POST" and pa.endswith("/messages"))
            assert first["flags"] == discordbot.SILENT
            hi = first["embeds"][0]
            assert hi["title"] == "Discussion of Talk about me (Disco)" and f"[bowl.uhsscienceclub.org/share/#/read/{pid}](https://" in hi["description"]
    assert ask(str(pid), 2)["type"] == 5
    # a school's own channel: only its role
    calls.clear()
    discordbot.school_channel(get_db(), sid, "Disco")
    made = next(b for m, pa, b in calls if m == "POST" and pa.endswith("/channels") and b["type"] == 0)
    assert made["name"] == "disco" and discordbot.cfg(get_db())["school_channels"] == {str(sid): "555"}
    assert [o["id"] for o in made["permission_overwrites"] if "allow" in o][1:] == [discordbot.cfg(get_db())["roles"][f"school:{sid}"]]
    # /destroy: power only, never the bot's own channels, rounded up to ten minutes, Cancel takes it back, the cron deletes
    cf = discordbot.cfg(get_db())
    cf["roles"]["power"] = "42"
    discordbot.save_cfg(get_db(), cf)
    boss = {"member": {**user["member"], "roles": ["42"]}}
    kill = lambda who, v, ch="900": send({"type": 2, **who, "channel_id": ch, "data": {"name": "destroy", "options": [{"name": "time", "value": v}]}}).json()["data"]
    told = lambda d: d["embeds"][0]["description"]
    assert "power" in told(kill(user, "2h")) and "needs this channel" in told(kill(boss, "2h", "2")) and "couldn't read" in told(kill(boss, "soon"))
    r = kill(boss, "25m")
    ends = get_db().one("SELECT ends_at FROM channel_ends WHERE channel_id = '900'")["ends_at"]
    assert "will be deleted" in told(r) and "flags" not in r and ends[14:16] in ("00", "10", "20", "30", "40", "50") and ends[17:19] == "00"
    assert "already set" in told(kill(boss, "3h"))
    press = lambda who: send({"type": 3, **who, "channel_id": "900", "data": {"custom_id": "destroy_cancel"}}).json()
    assert "power" in told(press(user)["data"]) and get_db().one("SELECT 1 FROM channel_ends")
    assert press(boss)["type"] == 7 and not get_db().one("SELECT 1 FROM channel_ends")
    kill(boss, "1h")
    calls.clear()
    discordbot.destroy_tick(get_db())
    assert not calls   # not yet
    get_db().run("UPDATE channel_ends SET ends_at = '2026-01-01T00:00:00Z'")
    discordbot.destroy_tick(get_db())
    assert calls == [("DELETE", "/channels/900", None)] and not get_db().one("SELECT 1 FROM channel_ends")
