"""AI: the question check (streamed), classification (Decisions API), paste parsing and
packet review, with the budgets and model fallbacks of spec §9.4."""
import base64
import json
import os
import re
import threading
import time

import httpx

from . import prompts, shared, storage
from .db import get_db, jdump, jload
from .questions import check_hash, from_row, numbers
from .util import ApiError, all_settings, iso, now, parse_iso, pt_day

GOOGLE = "https://generativelanguage.googleapis.com/v1beta"
GROQ = "https://api.groq.com/openai/v1/chat/completions"


class Exhausted(Exception):
    """Every model in the order is rate-limited or over its allowance."""


class ModelFailed(Exception):
    pass


# ------------------------------------------------------------ budgets
def person_usage(db, person_id):
    return db.one("SELECT * FROM ai_usage WHERE person_id = ? AND day = ?", person_id, pt_day()) or {
        "tokens": 0, "requests": 0, "last_check_at": None}


def global_tokens(db):
    r = db.one("SELECT COALESCE(SUM(tokens), 0) AS t FROM ai_usage WHERE day = ?", pt_day())
    return r["t"]


def status(db, person_id, captain=False):
    """The ✨ button's state and the packet-review state, in one round trip:
    {"budget": {left, reason, wait, visual}, "review": None | "mine" | "site"}."""
    st = all_settings(db)
    day = pt_day()
    mine, total, models, rv_mine, rv_site = db.many([
        ("SELECT tokens, last_check_at FROM ai_usage WHERE person_id = ? AND day = ?", (person_id, day)),
        ("SELECT COALESCE(SUM(tokens), 0) AS t FROM ai_usage WHERE day = ?", (day,)),
        ("SELECT model, requests, tokens FROM ai_model_usage WHERE day = ?", (day,)),
        ("SELECT COUNT(*) AS n FROM packet_reviews WHERE requested_by = ? AND day = ? AND status != 'failed'", (person_id, day)),
        ("SELECT COUNT(*) AS n FROM packet_reviews WHERE day = ? AND status != 'failed'", (day,)),
    ])
    u = mine[0] if mine else {"tokens": 0, "last_check_at": None}
    usage = {r["model"]: r for r in models}
    pace = pace_state()
    free = lambda order: any(model_free(st, m, 0, pace, usage)[0] or model_free(st, m, 0, pace, usage)[1] for m in order)
    limit = st["ai_user_daily_tokens"]
    b = {"left": round(max(0.0, 1 - u["tokens"] / limit), 3) if limit else 0.0, "reason": None, "wait": 0}
    last = parse_iso(u["last_check_at"])
    if u["tokens"] >= limit or total[0]["t"] >= st["ai_global_daily_tokens"]:
        b["reason"] = "budget"
    elif last and (now() - last).total_seconds() < 60:
        b["reason"] = "minute"
        b["wait"] = int(60 - (now() - last).total_seconds()) + 1
    elif not free(st["ai_order_check"]):
        b["reason"] = "budget"
    b["visual"] = free(st["ai_order_visual"])
    review = None
    if captain:
        if rv_site[0]["n"] >= st["review_daily_site"] or not free(as_order(st["ai_model_review"])):
            review = "site"
        elif rv_mine[0]["n"] >= 1:
            review = "mine"
    return {"budget": b, "review": review}


def as_order(v):
    """A model-order setting as a list (older settings stored one model name)."""
    return [v] if isinstance(v, str) else list(v or [])


def budget_state(db, person_id, visual=False):
    return status(db, person_id)["budget"]


def charge(db, person_id, tokens, check=False):
    db.run("INSERT INTO ai_usage (person_id, day, tokens, requests, last_check_at) VALUES (?, ?, ?, 1, ?) "
           "ON CONFLICT(person_id, day) DO UPDATE SET tokens = tokens + excluded.tokens, requests = requests + 1"
           + (", last_check_at = excluded.last_check_at" if check else ""),
           person_id, pt_day(), int(tokens), iso() if check else None)


def mark_check_started(db, person_id):
    db.run("INSERT INTO ai_usage (person_id, day, tokens, requests, last_check_at) VALUES (?, ?, 0, 0, ?) "
           "ON CONFLICT(person_id, day) DO UPDATE SET last_check_at = excluded.last_check_at",
           person_id, pt_day(), iso())


# ------------------------------------------------------------ per-model pacing
# Per-minute tallies and cool-downs for every model live in one shared-Dict entry, so a status
# check is one Dict read; it is written only when a request starts, finishes or is refused.
_PACE_LOCK = threading.Lock()


def pace_state():
    return shared.get("ai:pace") or {}


def pace_add(model, tokens=0, start=False, cool=0):
    with _PACE_LOCK:
        st = pace_state()
        e = st.setdefault(model, {"ev": [], "cool": 0})
        t = time.time()
        e["ev"] = [x for x in e["ev"] if x[0] > t - 60]
        if start or tokens:
            e["ev"].append([t, int(tokens), 1 if start else 0])
        if cool:
            e["cool"] = t + cool
        shared.put("ai:pace", st, 3600)


def day_usage(db):
    return {r["model"]: r for r in db.all("SELECT model, requests, tokens FROM ai_model_usage WHERE day = ?", pt_day())}


def record_model(db, model, tokens, limits=None):
    s = all_settings(db)
    prov = s["ai_models"].get(model, {}).get("provider", "?")
    db.run("INSERT INTO ai_model_usage (provider, model, day, requests, tokens, last_limits) VALUES (?, ?, ?, 1, ?, ?) "
           "ON CONFLICT(provider, model, day) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens, "
           "last_limits = COALESCE(excluded.last_limits, last_limits)", prov, model, pt_day(), int(tokens),
           jdump(limits) if limits else None)
    pace_add(model, tokens=tokens)


def model_free(s, model, est, pace, usage):
    """(usable now, seconds to wait for the minute window) for one model."""
    m = s["ai_models"].get(model)
    if not m or not key_for(m["provider"]):
        return False, 0
    e = pace.get(model) or {"ev": [], "cool": 0}
    t = time.time()
    if e.get("cool", 0) > t:
        return False, 0
    g = s["guards"].get("ai", 0.95)
    d = usage.get(model) or {"requests": 0, "tokens": 0}
    if (m.get("rpd") and d["requests"] >= g * m["rpd"]) or (m.get("tpd") and d["tokens"] + est > g * m["tpd"]):
        return False, 0
    recent = [x for x in e["ev"] if x[0] > t - 60]
    toks, starts = sum(x[1] for x in recent), sum(x[2] for x in recent)
    if (m.get("tpm") and toks + est > g * m["tpm"]) or (m.get("rpm") and starts >= g * m["rpm"]):
        return False, 10
    return True, 0


def minute_tally(model):
    e = pace_state().get(model) or {"ev": []}
    recent = [x for x in e["ev"] if x[0] > time.time() - 60]
    return sum(x[1] for x in recent), sum(x[2] for x in recent)


def key_for(provider):
    return os.environ.get("GEMINI_API_KEY" if provider == "google" else "GROQ_API_KEY")


def pick(db, order, est, wait_first=10):
    """First usable model in `order`.  Before falling back from the first model, wait up to
    `wait_first` seconds for its minute window to clear."""
    s = all_settings(db)
    usage = day_usage(db)
    for i, model in enumerate(order):
        ok, wait = model_free(s, model, est, pace_state(), usage)
        if not ok and wait and i == 0:
            deadline = time.time() + wait_first
            while time.time() < deadline and not ok:
                time.sleep(1)
                ok, _ = model_free(s, model, est, pace_state(), usage)
        if ok:
            pace_add(model, start=True)
            return model, s["ai_models"][model]
    raise Exhausted()


# ------------------------------------------------------------ provider calls
_QUIRKS = {}


def _flags(model):
    if model not in _QUIRKS:
        _QUIRKS[model] = shared.get(f"quirks:{model}") or {}
    return _QUIRKS[model]


def _set_flag(model, k):
    f = dict(_flags(model))
    f[k] = True
    _QUIRKS[model] = f
    shared.put(f"quirks:{model}", f, 7 * 86400)


def _google_body(model, m, system, user, image, temperature, max_tokens):
    q = _flags(model)
    parts = [{"text": user if not q.get("no_system") else system + "\n\n=== USER MESSAGE ===\n" + user}]
    for img in ([image] if isinstance(image, str) else image or []):
        mime, data = img.split(";base64,", 1)
        parts.append({"inlineData": {"mimeType": mime[5:], "data": data}})
    body = {"contents": [{"role": "user", "parts": parts}],
            "generationConfig": {"temperature": temperature, "maxOutputTokens": max_tokens}}
    if not q.get("no_system"):
        body["systemInstruction"] = {"parts": [{"text": system}]}
    if m.get("reasoning") and not q.get("no_thinking"):
        body["generationConfig"]["thinkingConfig"] = {"thinkingLevel": m["reasoning"], "includeThoughts": True}
    return body


def _google_usage(u):
    u = u or {}
    total = (u.get("promptTokenCount", 0) + u.get("candidatesTokenCount", 0) + u.get("thoughtsTokenCount", 0)
             - u.get("cachedContentTokenCount", 0))
    return max(0, total)


def _adapt(model, status, text):
    """Learn a model's quirks from a 400 (no system instruction, no thinking config); True to retry."""
    low = text.lower()
    q = _flags(model)
    if status == 400 and ("system" in low or "developer instruction" in low) and not q.get("no_system"):
        _set_flag(model, "no_system")
        return True
    if status == 400 and "think" in low and not q.get("no_thinking"):
        _set_flag(model, "no_thinking")
        return True
    return False


def _raise_for(model, r):
    if r.status_code == 429:
        ra = r.headers.get("retry-after")
        pace_add(model, cool=min(int(float(ra)) if ra and ra.replace(".", "").isdigit() else 30, 3600))
        raise ModelFailed("429")
    if r.status_code >= 400:
        raise ModelFailed(f"{r.status_code}: {r.text[:300]}")


def _groq_body(model, m, system, user, image, temperature, max_tokens, stream):
    content = user
    if image:
        content = [{"type": "text", "text": user}] + [{"type": "image_url", "image_url": {"url": i}}
                                                       for i in ([image] if isinstance(image, str) else image)]
    body = {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}],
            "temperature": temperature, "max_completion_tokens": max_tokens, "stream": stream}
    r = m.get("reasoning")
    if r and "gpt-oss" in model:
        body["reasoning_effort"] = r
        body["include_reasoning"] = True     # streamed separately (shown on request), never mixed into the answer
    elif r == "none":
        body["reasoning_effort"] = "none"
    elif r:
        body["reasoning_effort"] = r
    if stream:
        body["stream_options"] = {"include_usage": True}
    return body


def _groq_usage(u):
    u = u or {}
    cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens", 0) or 0
    return max(0, u.get("prompt_tokens", 0) + u.get("completion_tokens", 0) - cached)


def _strip_think(s):
    return re.sub(r"<think>.*?(</think>|$)", "", s, flags=re.S)


def _think_of(s):
    return "\n".join(m.strip() for m in re.findall(r"<think>(.*?)(?:</think>|$)", s, flags=re.S))


def call(model, m, system, user, image=None, temperature=0.2, max_tokens=1500, on_text=None, on_thought=None):
    """One request.  Streams through `on_text(full_text_so_far)` (and the model's reasoning through
    `on_thought(full_reasoning_so_far)`) if given.  Returns (text, tokens, limits)."""
    on_thought = on_thought or (lambda t: None)
    for _ in range(3):
        try:
            if m["provider"] == "google":
                return _call_google(model, m, system, user, image, temperature, max_tokens, on_text, on_thought)
            return _call_groq(model, m, system, user, image, temperature, max_tokens, on_text, on_thought)
        except _Retry:
            continue
    raise ModelFailed("adapt")


class _Retry(Exception):
    pass


def _call_google(model, m, system, user, image, temperature, max_tokens, on_text, on_thought):
    body = _google_body(model, m, system, user, image, temperature, max_tokens)
    hdr = {"x-goog-api-key": key_for("google")}
    with httpx.Client(timeout=httpx.Timeout(300, connect=15)) as c:
        if on_text is None:
            r = c.post(f"{GOOGLE}/models/{model}:generateContent", json=body, headers=hdr)
            if r.status_code == 400 and _adapt(model, 400, r.text):
                raise _Retry()
            _raise_for(model, r)
            d = r.json()
            text = "".join(p.get("text", "") for cand in d.get("candidates", [])[:1]
                           for p in cand.get("content", {}).get("parts", []) if not p.get("thought"))
            return text, _google_usage(d.get("usageMetadata")), None
        text, thoughts, usage = "", "", {}
        with c.stream("POST", f"{GOOGLE}/models/{model}:streamGenerateContent?alt=sse", json=body, headers=hdr) as r:
            if r.status_code >= 400:
                r.read()
                if r.status_code == 400 and _adapt(model, 400, r.text):
                    raise _Retry()
                _raise_for(model, r)
            for line in r.iter_lines():
                if not line.startswith("data:"):
                    continue
                try:
                    d = json.loads(line[5:].strip())
                except ValueError:
                    continue
                for cand in d.get("candidates", [])[:1]:
                    for p in cand.get("content", {}).get("parts", []):
                        if p.get("thought") and p.get("text"):
                            thoughts += p["text"]
                            on_thought(thoughts)
                        elif p.get("text"):
                            text += p["text"]
                            on_text(text)
                usage = d.get("usageMetadata") or usage
        return text, _google_usage(usage), None


def _call_groq(model, m, system, user, image, temperature, max_tokens, on_text, on_thought):
    body = _groq_body(model, m, system, user, image, temperature, max_tokens, on_text is not None)
    hdr = {"Authorization": f"Bearer {key_for('groq')}"}
    with httpx.Client(timeout=httpx.Timeout(300, connect=15)) as c:
        if on_text is None:
            r = c.post(GROQ, json=body, headers=hdr)
            _raise_for(model, r)
            d = r.json()
            limits = {k: v for k, v in r.headers.items() if k.startswith("x-ratelimit")}
            return _strip_think(d["choices"][0]["message"].get("content") or ""), _groq_usage(d.get("usage")), limits
        text, reasoning, usage, limits = "", "", {}, None
        with c.stream("POST", GROQ, json=body, headers=hdr) as r:
            if r.status_code >= 400:
                r.read()
                _raise_for(model, r)
            limits = {k: v for k, v in r.headers.items() if k.startswith("x-ratelimit")}
            for line in r.iter_lines():
                if not line.startswith("data:") or line.strip() == "data: [DONE]":
                    continue
                try:
                    d = json.loads(line[5:].strip())
                except ValueError:
                    continue
                for ch in d.get("choices", [])[:1]:
                    delta = ch.get("delta") or {}
                    if delta.get("reasoning"):
                        reasoning += delta["reasoning"]
                        on_thought(reasoning)
                    piece = delta.get("content")
                    if piece:
                        text += piece
                        on_text(_strip_think(text))
                        if "<think>" in text:
                            on_thought(_think_of(text))
                usage = d.get("usage") or (d.get("x_groq") or {}).get("usage") or usage
        return _strip_think(text), _groq_usage(usage), limits


def run_with_fallback(db, order, system, user, image=None, temperature=0.2, max_tokens=1500, on_text=None,
                      small_max=None, on_thought=None):
    """Try each model in order until one answers.  Returns (text, tokens, model)."""
    est = prompts.get().estimate(system + user) + (2048 if image else 0) + max_tokens
    tried = set()
    while True:
        model, m = pick(db, [o for o in order if o not in tried], est)
        tried.add(model)
        mt = small_max if (small_max and m["provider"] == "groq" and "qwen" in model) else max_tokens
        try:
            if on_text:
                on_text("", model)
            text, tokens, limits = call(model, m, system, user, image, temperature, mt,
                                        on_text and (lambda t: on_text(t, model)), on_thought)
        except (ModelFailed, httpx.HTTPError):
            if len(tried) >= len(order):
                raise Exhausted()
            continue
        record_model(db, model, tokens, limits)
        return text, tokens, model


def extract_json(text, opener="{"):
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    closer = "}" if opener == "{" else "]"
    i, j = t.find(opener), t.rfind(closer)
    if i < 0 or j < i:
        raise ValueError("no json")
    return json.loads(t[i:j + 1])


# ------------------------------------------------------------ the question check
def suggested_answer(q, ans):
    """The check's "answer" (the key it would write) when it differs from the current one:
    a string, or for a visual bonus {part label: answer}.  None if it agrees or is missing."""
    norm = lambda a: re.sub(r"\s+", " ", str(a or "")).strip()
    if q["kind"] == "VISUAL":
        if not isinstance(ans, dict):
            return None
        cur = {p["label"]: p["answer"] for p in q["parts"]}
        out = {k: norm(v) for k, v in ans.items() if k in cur and norm(v) and norm(v) != norm(cur[k])}
        return out or None
    if not isinstance(ans, str) or not norm(ans) or norm(ans) == norm(q["answer"]):
        return None
    return norm(ans)


def check_payload(q, level):
    d = {"level": level, "type": q["type"], "subject": q["subject"], "subcategory": q["subcategory"],
         "kind": q["kind"], "stem": q["stem"], "options": q["options"], "answer": q["answer"],
         "accept": q["accept"], "reject": q["reject"], "notes": q["notes"],
         "parts": [{k: p[k] for k in ("label", "kind", "stem", "options", "answer", "accept", "reject")} for p in q["parts"]]}
    if q["kind"] == "MC" and q.get("answer_text"):
        d["answer_text"] = q["answer_text"]
    return json.dumps(d, ensure_ascii=False)


def check_state_key(qid):
    return f"check:{qid}"


def run_check(qid, person_id, job):
    """Runs in its own Modal function (or a thread locally); independent of the browser."""
    db = get_db()
    key = check_state_key(qid)
    state = {"job": job, "text": "", "done": False, "error": None, "class": None, "verdict": None}
    last_put = [0.0]

    def put(force=False):
        if force or time.time() - last_put[0] > 0.35:
            shared.put(key, state, 900)
            last_put[0] = time.time()

    try:
        r = db.one("SELECT q.*, p.level FROM questions q JOIN packets p ON p.id = q.packet_id WHERE q.id = ?", qid)
        if not r:
            raise ModelFailed("gone")
        q = from_row(r)
        h = check_hash(q)
        user = check_payload(q, r["level"])
        P = prompts.get()
        s = all_settings(db)
        image = storage.image_for_ai(db, q["image"]) if q["kind"] == "VISUAL" and q.get("image") else None
        cls = {}

        def run_classify():   # its pills appear as soon as it answers, before the feedback
            cls.update(classify(db, q, user) or {})
            if cls:
                state["class"] = cls
                put(True)
        t = threading.Thread(target=run_classify, daemon=True)
        t.start()
        order = s["ai_order_visual"] if q["kind"] == "VISUAL" else s["ai_order_check"]

        def on_text(txt, model):
            if state.get("model") != model:
                state.update(model=model, thoughts="")
            state["text"] = txt
            put()

        def on_thought(txt):
            state["thoughts"] = txt
            put()

        result, spent = None, 0
        try:
            text, tokens, model = run_with_fallback(db, order, P.check, user, image, P.check_settings["temperature"],
                                                    P.check_settings["max_tokens"], on_text, on_thought=on_thought)
            spent += tokens
            try:
                result = extract_json(text)
            except ValueError:
                text, tokens, model = run_with_fallback(db, order, P.check, user, image,
                                                        P.check_settings["temperature"], P.check_settings["max_tokens"])
                spent += tokens
                result = extract_json(text)
        except Exhausted:
            state["error"] = "exhausted"
        except (ValueError, ModelFailed, httpx.HTTPError):
            state["error"] = "failed"
        finally:
            if spent:
                charge(db, person_id, spent)
        t.join(timeout=20)
        if cls:
            state["class"] = cls
        if result is not None:
            verdict = result.get("verdict")
            if verdict not in ("Verified", "Minor Issues", "Major Issues"):
                verdict = "Minor Issues"
            fb = result.get("feedback") or ""
            also = [a for a in (result.get("also_accept") or []) if isinstance(a, str)]
            sug = suggested_answer(q, result.get("answer"))
            state.update(verdict=verdict, feedback=fb, also_accept=also, suggested=sug, model=model)
            sets = ["check_hash = ?", "check_verdict = ?", "check_feedback = ?", "check_also_accept = ?",
                    "checked_at = ?", "checked_by = ?", "check_model = ?", "check_thoughts = ?", "check_answer = ?"]
            args = [h, verdict, fb, jdump(also), iso(), person_id, model, (state.get("thoughts") or "")[:20000],
                    jdump(sug) if sug else None]
            if cls:
                sets += ["check_type = ?", "check_subject = ?", "check_subcategory = ?", "check_neg_bait = ?",
                         "check_difficulty = ?"]
                args += [cls.get("type"), cls.get("subject"), cls.get("subcategory"), cls.get("neg_bait"),
                         cls.get("difficulty")]
            db.run(f"UPDATE questions SET {', '.join(sets)} WHERE id = ?", *args, qid)
        elif cls:
            db.run("UPDATE questions SET check_type = ?, check_subject = ?, check_subcategory = ?, check_neg_bait = ?, "
                   "check_difficulty = ? WHERE id = ?", cls.get("type"), cls.get("subject"), cls.get("subcategory"),
                   cls.get("neg_bait"), cls.get("difficulty"), qid)
    except Exception as e:   # never leave the browser spinning
        state["error"] = state["error"] or "failed"
        print("check failed:", repr(e))
    state["done"] = True
    put(True)
    try:
        db.run("UPDATE questions SET check_started_at = NULL WHERE id = ?", qid)
    except Exception:
        pass
    return state


# ------------------------------------------------------------ classification
NEG_VALUES = [0.0, 0.15, 0.45, 0.9, 1.0]


def classify(db, q, user):
    """Decisions API (AIPrompts.md §3).  Returns the suggestion fields, or None on failure."""
    s = all_settings(db)
    usage, pace = day_usage(db), pace_state()
    model = next((x for x in as_order(s["ai_model_classify"])
                  if s["ai_models"].get(x, {}).get("provider") == "google" and model_free(s, x, 1500, pace, usage)[0]), None)
    if not model or not key_for("google"):
        return None
    tpl = prompts.get().classify
    keymap = {}
    questions = {}
    for name, qq in tpl["questions"].items():
        if name == "neg_bait" and q["type"] != "TOSS-UP":
            continue
        crit = {}
        for c in qq.get("choices", []):
            k = c[:128].strip()
            keymap[(name, k)] = c
            crit[k] = ""
        questions[name] = {"type": qq.get("type", "choice"), "instructions": qq["instructions"], "criteria": crit}
    body = {"model": tpl.get("model", model), "input": user, "questions": questions}
    try:
        r = httpx.post(f"{GOOGLE}/decisions", json=body, headers={"x-goog-api-key": key_for("google")}, timeout=30)
        if r.status_code == 429:
            pace_add(model, cool=60)
            return None
        r.raise_for_status()
        d = r.json()
    except (httpx.HTTPError, ValueError):
        return None
    record_model(db, model, (d.get("usage") or {}).get("total_tokens", 1500))
    ans = d.get("answers", {})

    def probs(name):
        p = (ans.get(name) or {}).get("probabilities") or {}
        return {keymap.get((name, k), k): float(v) for k, v in p.items()}

    out = {"type": None, "subject": None, "subcategory": None, "difficulty": None, "neg_bait": None}
    tp = probs("type")
    if tp and q["kind"] != "VISUAL":
        top = max(tp, key=tp.get)
        if top != q["type"] and tp[top] >= 0.7:
            out["type"] = top
    sp = probs("subcategory")
    if sp:
        top = max(sp, key=sp.get)
        subj, _, sub = top.partition(": ")
        if sp[top] >= 0.5 and (subj != q["subject"] or sub != q["subcategory"] or not q["subcategory"]):
            out["subject"] = subj if subj != q["subject"] else None
            out["subcategory"] = sub if (sub != q["subcategory"] or not q["subcategory"] or out["subject"]) else None
    dp = probs("difficulty")
    if dp:
        out["difficulty"] = max(dp, key=dp.get)
    if q["type"] == "TOSS-UP":
        npb = probs("neg_bait")
        choices = tpl["questions"].get("neg_bait", {}).get("choices", [])
        if npb and choices:
            tot = sum(npb.get(c, 0) * NEG_VALUES[min(i, 4)] for i, c in enumerate(choices))
            out["neg_bait"] = round(int(tot / 0.05 + 0.5 + 1e-9) * 0.05, 2)
    return out


# ------------------------------------------------------------ paste parsing
def parse_text(db, person_id, text):
    """Send raw text to the paste-parsing prompt in chunks; returns a list of question dicts with flags."""
    P = prompts.get()
    s = all_settings(db)
    u = person_usage(db, person_id)
    if u["tokens"] >= s["ai_user_daily_tokens"] or global_tokens(db) >= s["ai_global_daily_tokens"]:
        raise ApiError(429, "budget")
    out = []
    for chunk in chunk_text(text, 4000):
        est = P.estimate(chunk)
        max_tokens = min(2 * est + 200, P.parse_settings["cap"])
        try:
            reply, tokens, model = run_with_fallback(db, s["ai_order_check"], P.parse, chunk,
                                                     temperature=P.parse_settings["temperature"], max_tokens=max_tokens,
                                                     small_max=min(2 * est + 200, P.parse_settings["cap_small"]))
        except Exhausted:
            raise ApiError(429, "exhausted")
        charge(db, person_id, tokens)
        try:
            arr = extract_json(reply, "[")
        except ValueError:
            arr = None
        if not isinstance(arr, list):
            out.append({"raw": chunk, "flags": ["couldnt_parse"]})
            continue
        out += [a for a in arr if isinstance(a, dict)]
    return out


MARK = re.compile(r"(?im)^\s*(?:\*\*|#+\s*)?(?:visual\s+bonus|toss-?up|bonus|tu)\b")


def chunk_text(text, max_tokens):
    """Split at question markers into chunks of at most ~max_tokens (3.5 chars per token)."""
    limit = int(max_tokens * 3.5)
    starts = [m.start() for m in MARK.finditer(text)] or [0]
    if starts[0] != 0:
        starts = [0] + starts
    pieces = [text[a:b] for a, b in zip(starts, starts[1:] + [len(text)])]
    chunks, cur = [], ""
    for p in pieces:
        if cur and len(cur) + len(p) > limit:
            chunks.append(cur)
            cur = ""
        while len(p) > limit:
            chunks.append(p[:limit])
            p = p[limit:]
        cur += p
    if cur.strip():
        chunks.append(cur)
    return chunks


# ------------------------------------------------------------ packet review
def review_payload(db, pkt, captain_visible_ids):
    rows = db.all("SELECT * FROM questions WHERE packet_id = ? ORDER BY position", pkt["id"])
    qs = [from_row(r) for r in rows if r["stem"].strip()]
    nums = numbers(qs)
    refs, items, images = {}, [], []
    for q, n in zip(qs, nums):
        ref = ("TU" if q["type"] == "TOSS-UP" else "B") + str(n)
        refs[ref] = {"q": q["id"], "p": pkt["id"]}
        items.append({"ref": ref, **{k: q[k] for k in ("type", "subject", "subcategory", "kind", "stem", "options",
                                                     "answer", "accept", "reject", "notes", "parts")}})
        if q["kind"] == "VISUAL" and q.get("image"):
            images.append(storage.image_for_ai(db, q["image"]))
    others, budget = [], 150000 * 3.5
    if captain_visible_ids:
        marks = ",".join("?" * len(captain_visible_ids))
        orows = db.all(f"SELECT q.id, q.type, q.stem, q.answer, q.packet_id, p.name, q.kind, q.options, q.answer_text "
                       f"FROM questions q JOIN packets p ON p.id = q.packet_id WHERE q.packet_id IN ({marks}) "
                       f"AND q.packet_id != ? AND q.stem != '' ORDER BY q.updated_at DESC", *captain_visible_ids, pkt["id"])
        for o in orows:
            words = " ".join(o["stem"].split()[:15])
            ref = f"{o['name']}/{o['id']}"
            e = {"ref": ref, "answer": o["answer"], "stem": words}
            budget -= len(json.dumps(e))
            if budget < 0:
                break
            refs[ref] = {"q": o["id"], "p": o["packet_id"]}
            others.append(e)
    payload = {"packet": {"name": pkt["name"], "level": pkt["level"], "difficulty": pkt.get("difficulty")},
               "questions": items, "others": others}
    return json.dumps(payload, ensure_ascii=False), [i for i in images if i], refs


def run_review(review_id, packet_id, visible_ids):
    db = get_db()
    try:
        pkt = db.one("SELECT * FROM packets WHERE id = ?", packet_id)
        user, images, refs = review_payload(db, pkt, visible_ids)
        P = prompts.get()
        s = all_settings(db)
        text, tokens, model = run_with_fallback(db, as_order(s["ai_model_review"]), P.review, user, images or None,
                                                P.review_settings["temperature"], P.review_settings["max_tokens"])
        result = extract_json(text)
        result["_refs"] = refs
        db.run("UPDATE packet_reviews SET status = 'done', result = ?, finished_at = ? WHERE id = ?",
               jdump(result), iso(), review_id)
    except Exception as e:
        print("review failed:", repr(e))
        db.run("UPDATE packet_reviews SET status = 'failed', finished_at = ? WHERE id = ?", iso(), review_id)


def review_state(db, me_id):
    return status(db, me_id, captain=True)["review"]


def b64(data):
    return base64.b64encode(data).decode()
