"""AI: the question check (streamed), classification (Decisions API), paste parsing and
packet review, with the budgets and model fallbacks of spec §9.4."""
import base64
import json
import os
import re
import threading
import time
from datetime import timedelta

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
        ("SELECT tokens, last_check_at, heavy FROM ai_usage WHERE person_id = ? AND day = ?", (person_id, day)),
        ("SELECT COALESCE(SUM(tokens), 0) AS t FROM ai_usage WHERE day = ?", (day,)),
        ("SELECT model, requests, tokens FROM ai_model_usage WHERE day = ?", (day,)),
        ("SELECT COUNT(*) AS n FROM packet_reviews WHERE requested_by = ? AND day = ? AND status != 'failed'", (person_id, day)),
        ("SELECT COUNT(*) AS n FROM packet_reviews WHERE day = ? AND status != 'failed'", (day,)),
    ])
    u = mine[0] if mine else {"tokens": 0, "last_check_at": None, "heavy": 0}
    usage = {r["model"]: r for r in models}
    pace = pace_state()
    free = lambda order: any(model_free(st, m, 0, pace, usage)[0] or model_free(st, m, 0, pace, usage)[1] for m in order)
    limit = st["ai_user_daily_tokens"]
    b = {"left": round(max(0.0, 1 - u["tokens"] / limit), 3) if limit else 0.0, "reason": None, "wait": 0}
    last = parse_iso(u["last_check_at"])
    if u["tokens"] >= limit or total[0]["t"] >= st["ai_global_daily_tokens"]:
        b["reason"] = "budget"
    elif last and (now() - last).total_seconds() < (gap := st.get("check_gap_seconds", 15)):
        b["reason"] = "minute"
        b["wait"] = int(gap - (now() - last).total_seconds()) + 1
    elif not free(st["ai_order_check"]):
        b["reason"] = "budget"
    b["visual"] = free(st["ai_order_visual"])
    if b["reason"] == "budget":   # Gemma may still be tried (separate Google limits)
        b["gemma"] = free([m for m in GEMMA_TRY if m in st["ai_models"]])
    review = None
    used = rv_mine[0]["n"] + (u.get("heavy") or 0)
    if captain:
        if rv_site[0]["n"] >= st["review_daily_site"] or not free(as_order(st["ai_model_review"])):
            review = "site"
        elif used >= st["review_daily_person"]:
            review = "mine"
    return {"budget": b, "review": review, "reviews_left": max(0, st["review_daily_person"] - used) if captain else 0,
            "reviews_daily": st["review_daily_person"]}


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


def record_model(db, model, tokens, limits=None, k=0):
    s = all_settings(db)
    prov = s["ai_models"].get(model, {}).get("provider", "?")
    db.run("INSERT INTO ai_model_usage (provider, model, day, requests, tokens, last_limits) VALUES (?, ?, ?, 1, ?, ?) "
           "ON CONFLICT(provider, model, day) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens, "
           "last_limits = COALESCE(excluded.last_limits, last_limits)", prov, slot(model, k), pt_day(), int(tokens),
           jdump(limits) if limits else None)
    pace_add(slot(model, k), tokens=tokens)


def seconds_to_pt_midnight():
    from .util import PT
    t = now().astimezone(PT)
    return int((t.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1) - t).total_seconds()) + 60


def free_key(s, model, est, pace, usage):
    """(index of a key that can call `model` now or None, seconds to wait for a minute window)."""
    m = s["ai_models"].get(model)
    if not m:
        return None, 0
    wait = 0
    # the least-used key first, so one Google project's daily allowance isn't spent while the others sit idle
    n = len(keys_for(m["provider"]))
    for k in sorted(range(n), key=lambda k: ((usage.get(slot(model, k)) or {}).get("requests", 0), k)):
        name = slot(model, k)
        e = pace.get(name) or {"ev": [], "cool": 0}
        t = time.time()
        if e.get("cool", 0) > t:
            continue
        g = s["guards"].get("ai", 0.95)
        d = usage.get(name) or {"requests": 0, "tokens": 0}
        if (m.get("rpd") and d["requests"] >= g * m["rpd"]) or (m.get("tpd") and d["tokens"] + est > g * m["tpd"]):
            continue
        recent = [x for x in e["ev"] if x[0] > t - 60]
        toks, starts = sum(x[1] for x in recent), sum(x[2] for x in recent)
        if (m.get("tpm") and toks + est > g * m["tpm"]) or (m.get("rpm") and starts >= g * m["rpm"]):
            wait = 10
            continue
        return k, 0
    return None, wait


def model_free(s, model, est, pace, usage):
    """(usable now, seconds to wait for the minute window) for one model, over all its keys."""
    k, wait = free_key(s, model, est, pace, usage)
    return k is not None, wait


def minute_tally(model):
    """(tokens, requests) in the last minute, over all keys of a model."""
    toks = reqs = 0
    for name, e in pace_state().items():
        if base_model(name) == model:
            recent = [x for x in e.get("ev", []) if x[0] > time.time() - 60]
            toks += sum(x[1] for x in recent)
            reqs += sum(x[2] for x in recent)
    return toks, reqs


def google_keys():
    """GEMINI_API_KEY and GEMINI_API_KEY_1 ... GEMINI_API_KEY_50: one key per Google project (limits are per project)."""
    keys = [os.environ.get("GEMINI_API_KEY")] + [os.environ.get(f"GEMINI_API_KEY_{i}") for i in range(1, 51)]
    return list(dict.fromkeys(k.strip() for k in keys if k and k.strip()))


def keys_for(provider):
    if provider == "google":
        return google_keys()
    k = os.environ.get("GROQ_API_KEY")
    return [k] if k else []


def key_for(provider, k=0):
    keys = keys_for(provider)
    return keys[k] if k < len(keys) else None


def slot(model, k=0):
    """Pacing and daily usage are counted per model and key: key 1 is the model's name, key n is "model#n"."""
    return model if not k else f"{model}#{k + 1}"


def base_model(name):
    return name.split("#", 1)[0]


def pick(db, order, est, wait_first=10):
    """(model, its limits, key index): the first usable model in `order`.  Before falling back from the first model, wait up to
    `wait_first` seconds for its minute window to clear."""
    s = all_settings(db)
    usage = day_usage(db)
    for i, model in enumerate(order):
        k, wait = free_key(s, model, est, pace_state(), usage)
        if k is None and wait and i == 0:
            deadline = time.time() + wait_first
            while time.time() < deadline and k is None:
                time.sleep(1)
                k, _ = free_key(s, model, est, pace_state(), usage)
        if k is not None:
            pace_add(slot(model, k), start=True)
            return model, s["ai_models"][model], k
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


def _raise_for(model, r, k=0):
    if r.status_code >= 400:
        try:
            body = r.text
        except Exception:   # noqa: BLE001
            body = ""
        _fail_status(model, r.status_code, body, k, r.headers.get("retry-after"))


def _fail_status(model, code, body, k=0, ra=None):
    """A refused or broken request (an HTTP error, or an error event in the middle of a stream): rest what needs resting
    and raise ModelFailed("<code>: ...")."""
    # in the Modal logs: which model and key, and the provider's own reason (quota names)
    print(f"AI {code} {model} key#{k + 1}: {' '.join((body or '').split())[:600]}")
    if code == 429:
        if "per day" in body.lower() or "perday" in body.lower():   # the project's daily allowance: rest until midnight
            pace_add(slot(model, k), cool=seconds_to_pt_midnight())
        else:
            pace_add(slot(model, k), cool=min(int(float(ra)) if ra and str(ra).replace(".", "").isdigit() else 30, 3600))
        raise ModelFailed("429")
    if code in (500, 503, 504):   # the model is overloaded everywhere: skip it for a while, on every key
        for kk in range(len(keys_for("google" if "gem" in model else "groq"))):
            pace_add(slot(model, kk), cool=45)
    raise ModelFailed(f"{code}: {(body or '')[:300]}")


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


def call(model, m, system, user, image=None, temperature=0.2, max_tokens=1500, on_text=None, on_thought=None, key=0):
    """One request (with the provider's key number `key`).  Streams through `on_text(full_text_so_far)` (and the
    model's reasoning through `on_thought(full_reasoning_so_far)`) if given.  Returns (text, tokens, limits)."""
    on_thought = on_thought or (lambda t: None)
    for _ in range(3):
        try:
            if m["provider"] == "google":
                return _call_google(model, m, system, user, image, temperature, max_tokens, on_text, on_thought, key)
            return _call_groq(model, m, system, user, image, temperature, max_tokens, on_text, on_thought, key)
        except _Retry:
            continue
    raise ModelFailed("adapt")


class _Retry(Exception):
    pass


def _call_google(model, m, system, user, image, temperature, max_tokens, on_text, on_thought, key=0):
    body = _google_body(model, m, system, user, image, temperature, max_tokens)
    hdr = {"x-goog-api-key": key_for("google", key)}
    with httpx.Client(timeout=httpx.Timeout(300, connect=15)) as c:
        if on_text is None:
            r = c.post(f"{GOOGLE}/models/{model}:generateContent", json=body, headers=hdr)
            if r.status_code == 400 and _adapt(model, 400, r.text):
                raise _Retry()
            _raise_for(model, r, key)
            d = r.json()
            text = "".join(p.get("text", "") for cand in d.get("candidates", [])[:1]
                           for p in cand.get("content", {}).get("parts", []) if not p.get("thought"))
            return text, _google_usage(d.get("usageMetadata")), None
        text, thoughts, usage, finished = "", "", {}, False
        with c.stream("POST", f"{GOOGLE}/models/{model}:streamGenerateContent?alt=sse", json=body, headers=hdr) as r:
            if r.status_code >= 400:
                r.read()
                if r.status_code == 400 and _adapt(model, 400, r.text):
                    raise _Retry()
                _raise_for(model, r, key)
            for line in r.iter_lines():
                if not line.startswith("data:"):
                    continue
                try:
                    d = json.loads(line[5:].strip())
                except ValueError:
                    continue
                # Google can fail in the middle of a stream (a 503 after a minute of thinking) with an error event
                if isinstance(d.get("error"), dict):
                    e = d["error"]
                    _fail_status(model, int(e.get("code") or 500), json.dumps(e), key)
                for cand in d.get("candidates", [])[:1]:
                    if cand.get("finishReason"):
                        finished = True
                    for p in cand.get("content", {}).get("parts", []):
                        if p.get("thought") and p.get("text"):
                            thoughts += p["text"]
                            on_thought(thoughts)
                        elif p.get("text"):
                            text += p["text"]
                            on_text(text)
                usage = d.get("usageMetadata") or usage
        if not finished and not text.strip():   # the stream stopped before any answer: a failure, not an empty answer
            _fail_status(model, 502, "stream ended without an answer", key)
        return text, _google_usage(usage), None


def _call_groq(model, m, system, user, image, temperature, max_tokens, on_text, on_thought, key=0):
    body = _groq_body(model, m, system, user, image, temperature, max_tokens, on_text is not None)
    hdr = {"Authorization": f"Bearer {key_for('groq', key)}"}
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


class Cancelled(Exception):
    """The person stopped the work (the import window's cancel)."""


# Long AI work can report its steps (the import window shows them): set _PROGRESS.fn in the thread doing the work.
_PROGRESS = threading.local()


def report(**ev):
    fn = getattr(_PROGRESS, "fn", None)
    if fn:
        fn(ev)   # may raise Cancelled


def run_with_fallback(db, order, system, user, image=None, temperature=0.2, max_tokens=1500, on_text=None,
                      small_max=None, on_thought=None):
    """Try each model in order until one answers.  Returns (text, tokens, model)."""
    est = prompts.get().estimate(system + user) + (2048 if image else 0) + max_tokens
    tried = set()
    while True:
        report(step="finding")
        model, m, k = pick(db, [o for o in order if o not in tried], est)
        tried.add(model)
        report(step="generating", model=model, key=k + 1)
        mt = small_max if (small_max and m["provider"] == "groq" and "qwen" in model) else max_tokens
        try:
            if on_text:
                on_text("", model)
            text, tokens, limits = call(model, m, system, user, image, temperature, mt,
                                        on_text and (lambda t: on_text(t, model)), on_thought, key=k)
        except (ModelFailed, httpx.HTTPError) as e:
            # a refused request still counts against the provider's daily request allowance
            try:
                record_model(db, model, 0, None, k)
            except Exception:   # noqa: BLE001
                pass
            report(failed=model, key=k + 1, why=str(e)[:3] if str(e)[:3].isdigit() else "error")
            if len(tried) >= len(order):
                raise Exhausted()
            continue
        record_model(db, model, tokens, limits, k)
        report(step="parsing", model=model)
        return text, tokens, model


def counter(base=0, pattern=r'"type"\s*:'):
    """on_text for a streamed reply that lists questions: reports how many it has written so far (the import window
    and the packet review show it).  Reports only when the count changes."""
    seen = {"n": -1}

    def f(t, model=None):
        n = base + len(re.findall(pattern, t or ""))
        if n != seen["n"]:
            seen["n"] = n
            report(done=n)
    return f


def with_retries(fn, tries=3, pause=20):
    """Run fn(); when every model is busy, wait and try again (the import window shows the retries left)."""
    for attempt in range(tries):
        try:
            return fn()
        except Exhausted:
            if attempt == tries - 1:
                raise
            report(step="finding", retries_left=tries - 1 - attempt)
            time.sleep(pause)


def extract_json(text, opener="{"):
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    closer = "}" if opener == "{" else "]"
    i, j = t.find(opener), t.rfind(closer)
    if i < 0:
        raise ValueError("no json")
    try:
        if j < i:
            raise ValueError("cut off")   # no closing bracket at all: the lenient reader completes it
        return json.loads(t[i:j + 1])
    except ValueError:   # LaTeX with single backslashes, several objects ...: read it leniently
        from .lenient import loads
        v = loads(t[i:])
        if opener == "[" and isinstance(v, dict):
            v = [v]
        return v


# ------------------------------------------------------------ the question check
def suggested_answer(q, ans):
    """The check's "answer" (the key it would write) when it differs from the current one:
    a string, or for a visual bonus {part label: answer}.  None if it agrees or is missing."""
    norm = lambda a: re.sub(r"\s+", " ", str(a or "")).strip()
    if q["kind"] == "VISUAL":
        if isinstance(ans, str) and len(q["parts"]) == 1 and q["parts"][0].get("single"):
            ans = {q["parts"][0]["label"]: ans}   # checked as one question: its answer is the part's
        if not isinstance(ans, dict):
            return None
        cur = {p["label"]: p["answer"] for p in q["parts"]}
        out = {k: norm(v) for k, v in ans.items() if k in cur and norm(v) and norm(v) != norm(cur[k])}
        return out or None
    if q["kind"] in ("IDENTIFY", "ORDER") and isinstance(ans, str):   # "132 [1) Cold; ...]" or "1, 3, 2" -> "132"
        head = re.split(r"[(\[]", ans)[0].strip().upper()
        ans = head if head in ("ALL", "NONE") else re.sub(r"\D", "", head)
    if not isinstance(ans, str) or not norm(ans) or norm(ans) == norm(q["answer"]):
        return None
    return norm(ans)


def answer_items(x):
    """The selected items of an IDENTIFY or ORDER answer, for the AI's reference: "2) Prophase; 3) Anaphase; 1) Telophase"."""
    a = str(x.get("answer") or "").strip().upper()
    if x.get("kind") not in ("IDENTIFY", "ORDER") or not a:
        return None
    opts = x.get("options") or []
    if a == "ALL":
        return "; ".join(f"{i + 1}) {o}" for i, o in enumerate(opts)) or None
    out = [f"{ch}) {opts[int(ch) - 1]}" for ch in a if ch.isdigit() and 1 <= int(ch) <= len(opts)]
    return "; ".join(out) or None


def scrub_feedback(fb):
    """Drop sentences about the format of an IDENTIFY/ORDER answer or the site's copy of its items, which the site writes
    itself (models comment on them anyway: "Remove the bracketed list after the answer ...")."""
    bad = re.compile(r"(bracket|selected_items|selected items|answer_items).{0,80}answer|answer.{0,80}(bracket|selected_items|answer_items)", re.I)
    paras = []
    for para in re.split(r"\n\s*\n", fb or ""):
        keep = [x for x in re.split(r"(?<=[.!?])\s+", para) if x.strip() and not bad.search(x)]
        if keep:
            paras.append(" ".join(keep))
    return "\n\n".join(paras)


def check_payload(q, level):
    from .questions import single
    one = single(q)
    if one:   # a single-question visual bonus is checked as the one question it is (with its picture)
        q = {**q, **{k: one.get(k, "") for k in ("kind", "options", "answer", "answer_text", "accept", "reject")}, "parts": [], "visual": True}
    d = {"level": level, "type": q["type"], "subject": q["subject"], "subcategory": q["subcategory"],
         "kind": q["kind"], "stem": q["stem"], "options": q["options"], "answer": q["answer"],
         "accept": q["accept"], "reject": q["reject"], "notes": q["notes"],
         "parts": [{**{k: p[k] for k in ("label", "kind", "stem", "options", "answer", "accept", "reject")},
                    **({"selected_items": answer_items(p)} if answer_items(p) else {})} for p in q["parts"]]}
    if answer_items(q):   # the selected items spelled out, in a key of their own: "1) Cold; 3) Warm; 2) Stationary"
        d["selected_items"] = answer_items(q)
    if q["kind"] == "MC" and q.get("answer_text"):
        d["answer_text"] = q["answer_text"]
    if q["kind"] == "VISUAL":   # the answers are the parts': no empty answer of its own for the model to call missing
        for k in ("options", "answer", "accept", "reject"):
            d.pop(k, None)
    if q.get("visual"):
        d["visual"] = True
        d.pop("parts", None)
    return json.dumps(d, ensure_ascii=False)


def check_state_key(qid):
    return f"check:{qid}"


def second_opinions(db, user, image, first_model, order, person_id):
    """Up to two other models of the check order solve the question independently and say whether the key is right:
    [{"model", "key_correct", "answer", "work"}]."""
    P = prompts.get()
    out = []
    for m in [x for x in order if x != first_model][:2]:
        try:
            text, tokens, model = run_with_fallback(db, [m], P.verify, user, image, P.verify_settings["temperature"],
                                                    P.verify_settings["max_tokens"])
            charge(db, person_id, tokens)
            r = extract_json(text)
            out.append({"model": model, "key_correct": bool(r.get("key_correct")), "answer": str(r.get("answer") or "")[:300],
                        "work": str(r.get("work") or "")[:4000]})
        except Exception as e:   # noqa: BLE001  (a missing opinion just means fewer votes)
            print("second opinion failed:", m, repr(e))
    return out


GEMMA_TRY = ["gemma-4-26b-a4b-it", "gemma-4-31b-it"]   # out-of-budget checks: the one that answered more often first


def run_check(qid, person_id, job, gemma=False):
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
        ph = store_prompt(db, P.check, user)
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
        if gemma:   # over budget: only Gemma, a few tries (it is often busy), and no second opinions
            order = [m for m in GEMMA_TRY if m in s["ai_models"]]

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
            for attempt in range(3 if gemma else 1):
                try:
                    text, tokens, model = run_with_fallback(db, order, P.check, user, image, P.check_settings["temperature"],
                                                            P.check_settings["max_tokens"], on_text, on_thought=on_thought)
                    break
                except Exhausted:
                    if attempt == (2 if gemma else 0):
                        raise
                    time.sleep(4)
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
            if fb.strip().strip(".").lower() in ("none", "n/a", "na", "no issues", "nothing to fix"):   # say nothing, not "None"
                fb = ""
            fb = scrub_feedback(fb)
            also = [a for a in (result.get("also_accept") or []) if isinstance(a, str)]
            sug = suggested_answer(q, result.get("answer"))
            # the check says the key is wrong: two other models solve the question on their own first
            dispute = None
            if sug and verdict == "Major Issues" and q["kind"] != "VISUAL" and q["answer"].strip() and not gemma:
                state.update(verdict=verdict, feedback=fb, model=model, verifying=True)
                put(True)
                ops = second_opinions(db, user, image, model, order, person_id)
                if any(o["key_correct"] for o in ops):
                    dispute = ops
                    if sum(o["key_correct"] for o in ops) >= 2:   # both found the key right: keep it, call it minor
                        sug, verdict = None, "Minor Issues"
                state["verifying"] = False
            state.update(verdict=verdict, feedback=fb, also_accept=also, suggested=sug, model=model, dispute=dispute)
            sets = ["check_hash = ?", "check_verdict = ?", "check_feedback = ?", "check_also_accept = ?",
                    "checked_at = ?", "checked_by = ?", "check_model = ?", "check_thoughts = ?", "check_answer = ?",
                    "check_prompt = ?", "check_override = NULL", "check_dispute = ?"]
            args = [h, verdict, fb, jdump(also), iso(), person_id, model, (state.get("thoughts") or "")[:20000],
                    jdump(sug) if sug else None, ph, jdump(dispute) if dispute else None]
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


def classify(db, q, user, only=None):
    """Decisions API (prompts.classify_template).  Returns the suggestion fields, or None on failure.
    `only`: the questions to ask (say {"neg_bait"}), else all."""
    s = all_settings(db)
    usage, pace = day_usage(db), pace_state()
    model, kk = None, None
    for x in as_order(s["ai_model_classify"]):
        if s["ai_models"].get(x, {}).get("provider") == "google":
            kk, _ = free_key(s, x, 1500, pace, usage)
            if kk is not None:
                model = x
                break
    if not model:
        return None
    tpl = prompts.get().classify
    keymap = {}
    questions = {}
    for name, qq in tpl["questions"].items():
        if (name == "neg_bait" and q["type"] != "TOSS-UP") or (only and name not in only):
            continue
        crit = {}
        for c in qq.get("choices", []):
            k = c[:128].strip()
            keymap[(name, k)] = c
            crit[k] = ""
        questions[name] = {"type": qq.get("type", "choice"), "instructions": qq["instructions"], "criteria": crit}
    body = {"model": tpl.get("model", model), "input": user, "questions": questions}
    try:
        r = httpx.post(f"{GOOGLE}/decisions", json=body, headers={"x-goog-api-key": key_for("google", kk)}, timeout=30)
        if r.status_code == 429:
            pace_add(slot(model, kk), cool=60)
            return None
        r.raise_for_status()
        d = r.json()
    except (httpx.HTTPError, ValueError):
        return None
    record_model(db, model, (d.get("usage") or {}).get("total_tokens", 1500), None, kk)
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
        # an Energy question is never questioned: the category covers research of any kind (owner)
        if q["subject"] == "Energy" and subj != "Energy":
            mine = {c: v for c, v in sp.items() if c.startswith("Energy: ")}
            if mine and sum(mine.values()) > 0:
                top = max(mine, key=mine.get)
                subj, _, sub = top.partition(": ")
                sp = {top: mine[top] / sum(mine.values())}
        if subj != "Energy" and q["subject"] == "Energy":
            pass
        elif sp[top] >= 0.5 and (subj != q["subject"] or sub != q["subcategory"] or not q["subcategory"]):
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
            reply, tokens, model = with_retries(lambda: run_with_fallback(
                db, s["ai_order_check"], P.parse, chunk, temperature=P.parse_settings["temperature"], max_tokens=max_tokens,
                small_max=min(2 * est + 200, P.parse_settings["cap_small"]), on_text=counter(len(out))))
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


# ------------------------------------------------------------ the prompts that were used
def store_prompt(db, system, user):
    """Keep the exact prompt of an AI call (shown from the model pill); returns its hash."""
    from .util import sha256
    text = system + "\n\n=== USER MESSAGE ===\n" + user
    h = sha256(text)[:24]
    db.run("INSERT OR IGNORE INTO ai_prompts (hash, text, created_at) VALUES (?, ?, ?)", h, text, iso())
    return h


def prompt_text(db, h):
    r = db.one("SELECT text FROM ai_prompts WHERE hash = ?", h) if h else None
    return r["text"] if r else None


# ------------------------------------------------------------ verbatim import (Gemini 4 Hydrogen)
def _norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def verbatim_flags(item, source):
    """Fields of an AI-imported question that are not copied verbatim from the source text."""
    src = _norm(source).lower()
    bad = []
    fields = [("stem", item.get("stem")), ("answer_text", item.get("answer_text"))]
    if item.get("kind") == "SA":
        fields.append(("answer", item.get("answer")))
    fields += [("options", o) for o in item.get("options") or []]
    fields += [("accept", a) for a in item.get("accept") or []] + [("reject", a) for a in item.get("reject") or []]
    for p in item.get("parts") or []:
        if isinstance(p, dict):
            fields += [("parts", p.get("stem"))] + [("parts", o) for o in p.get("options") or []]
    for name, v in fields:
        if isinstance(v, str) and _norm(v) and _norm(v).lower() not in src:
            bad.append(name)
    return sorted(set(bad))


def import_text(db, person_id, text):
    """Split raw text into questions with Gemini 4 Hydrogen, copying every field verbatim; fields that are not
    found in the source are flagged ("altered").  Counts as one of the captain's daily reviews."""
    P = prompts.get()
    s = all_settings(db)
    order = as_order(s["ai_model_import"])
    out = []
    for chunk in chunk_text(text, P.import_settings["chunk_tokens"]):
        try:
            reply, tokens, model = with_retries(lambda: run_with_fallback(
                db, order, P.importer, chunk, temperature=P.import_settings["temperature"],
                max_tokens=P.import_settings["max_tokens"], on_text=counter(len(out))))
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
        for a in arr:
            if isinstance(a, dict):
                if verbatim_flags(a, chunk):
                    a["flags"] = list(a.get("flags") or []) + ["altered"]
                out.append(a)
    db.run("INSERT INTO ai_usage (person_id, day, tokens, requests, heavy) VALUES (?, ?, 0, 0, 1) "
           "ON CONFLICT(person_id, day) DO UPDATE SET heavy = heavy + 1", person_id, pt_day())
    return out


# ------------------------------------------------------------ packet review
EDITABLE = ("type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject",
            "notes", "parts")


def review_refs(qs, dump=False):
    """"TU3" / "B3" in reading order (or "Q7" in a Dump packet, which has no order)."""
    if dump:
        return [f"Q{i}" for i in range(1, len(qs) + 1)]
    out, seen = [], {}
    for q, n in zip(qs, numbers(qs)):
        ref = ("TU" if q["type"] == "TOSS-UP" else "B") + str(n)
        seen[ref] = seen.get(ref, 0) + 1
        out.append(ref if seen[ref] == 1 else f"{ref}-{seen[ref]}")   # two bonuses in a row: "B1", "B1-2"
    return out


def review_payload(db, pkt):
    rows = db.all("SELECT * FROM questions WHERE packet_id = ? ORDER BY position", pkt["id"])
    qs = [from_row(r) for r in rows]
    refs = review_refs(qs, pkt.get("kind") == "dump")
    items, images = [], []
    for q, ref in zip(qs, refs):
        items.append({"ref": ref, **{k: q[k] for k in ("type", "subject", "subcategory", "kind", "stem", "options",
                                                     "answer", "answer_text", "accept", "reject", "notes", "parts")},
                      **({"selected_items": answer_items(q)} if answer_items(q) else {})})
        if q["kind"] == "VISUAL" and q.get("image"):
            img = storage.image_for_ai(db, q["image"])
            if img:
                images.append(img)
    payload = {"packet": {"name": pkt["name"], "level": pkt["level"], "difficulty": pkt.get("difficulty")}, "questions": items}
    return json.dumps(payload, ensure_ascii=False), images, dict(zip(refs, qs))


STRICT = ("subject", "subcategory")   # each of these fields needs its own permission, whatever the model called the change


def review_change(q, change, caps):
    """One AI change -> [(cleaned field values, mode, kinds)], or [] if it is not allowed or changes nothing.  The
    category and subcategory are always a change of their own, under their own permissions."""
    from .questions import clean
    kinds = [k for k in (change.get("kinds") or []) if k in prompts.FIELD_CAPS]
    fields = change.get("fields") if isinstance(change.get("fields"), dict) else {}
    fields = {k: v for k, v in fields.items() if k in EDITABLE and not (k in STRICT and caps.get(k) == "off")}
    kinds = [k for k in kinds if not (k in STRICT and k not in fields)]
    for k in STRICT:
        if k in fields and k not in kinds:
            kinds.append(k)
    subs = prompts.get().subcategories.get(str(fields.get("subject", q["subject"])))
    if fields.get("subcategory") and subs and fields["subcategory"] not in subs:
        fields.pop("subcategory")   # one of another category (whose change isn't allowed)
        kinds = [k for k in kinds if k != "subcategory"]
    if not kinds or not fields or any(caps.get(k) == "off" for k in kinds):
        return []
    if q["kind"] == "VISUAL" and "parts" in fields and isinstance(fields["parts"], list):
        # the image stays; parts keep their count unless the change is a major rewrite
        if len(fields["parts"]) != len(q["parts"]) and "major" not in kinds:
            return []
    merged = {**q, **fields, "image": q.get("image")}
    try:
        new, _ = clean(merged)
    except ApiError:
        return []
    if new["kind"] == "VISUAL" and not q.get("image"):
        return []
    diff = {k: new[k] for k in EDITABLE if new[k] != q.get(k)}
    mode = lambda ks: "apply" if all(caps.get(k) == "apply" for k in ks) else "suggest"
    out = []
    own = {k: diff.pop(k) for k in STRICT if k in diff}
    if own:
        out.append((own, mode(list(own)), list(own)))
    if diff:
        rest = [k for k in kinds if k not in STRICT]
        if not rest:   # called only a (sub)category change: what else it changes needs its own permission
            rest = sorted({FIELD_KIND.get(f) for f in diff} - {None})
            diff = {f: v for f, v in diff.items() if FIELD_KIND.get(f)}
        if diff and rest and all(caps.get(k) != "off" for k in rest):
            out.append((diff, mode(rest), rest))
    return out


ABOUT_SUBCAT = re.compile(r"(?i)\bsub-?categor")


def scrub_reason(reason, fields):
    """A change's reason without what it says about the subcategory, which is its own change ("Set the missing
    subcategory to Thermochemistry and accept the exact decimal 1.4." -> "Accept the exact decimal 1.4.")."""
    if "subcategory" in fields or not ABOUT_SUBCAT.search(reason):
        return reason
    out = []
    for s in re.split(r"(?<=[.!?])\s+(?=[A-Z$])", reason):
        if ABOUT_SUBCAT.search(s):
            s = "; ".join(x for x in re.split(r"(?:;\s+|,?\s+and\s+(?=(?:also\s+)?(?:accept|add|set|change|fix|correct|remove|replace|reject|reword|format|write|use|move|"
                                             r"capitalize|spell|shorten|insert|delete|swap|reorder|make|convert|clarify)\b)|,\s+(?:then\s+)?(?=accept|add|set|change|fix|correct|remove|replace))", s)
                          if not ABOUT_SUBCAT.search(x))
        if s.strip(" .;,"):
            s = s.strip()
            out.append(s[0].upper() + s[1:])
    return " ".join(out)


# never an issue (owner): a missing subcategory (the site suggests or sets one), or a question being in Energy
NO_ISSUE = re.compile(r"(?i)\b(?:missing|no|lacks?|without|empty|unset|needs?)\b[^.]{0,40}\bsub-?categor|\bsub-?categor\w*\b[^.]{0,40}\b(?:missing|empty|unset|blank)\b"
                      r"|\b(?:assigned to|labell?ed|slots?|categorized|classified|placed|listed|remain)\b[^.]{0,60}\bEnergy\b|\bEnergy (?:slots?|category|framing|context)\b")


def without_non_issues(text):
    return " ".join(s for s in re.split(r"(?<=[.!?])\s+(?=[A-Z$])", str(text or "")) if s and not NO_ISSUE.search(s))


RESET_CHECK = ("UPDATE questions SET check_hash = NULL, check_verdict = NULL, check_feedback = NULL, check_type = NULL, "
               "check_subject = NULL, check_subcategory = NULL, check_also_accept = NULL, checked_at = NULL, checked_by = NULL, "
               "check_model = NULL, check_thoughts = NULL, check_answer = NULL, check_override = NULL, check_prompt = NULL, "
               "check_dispute = NULL WHERE id = ?")


def set_check(q, verdict, model, prompt_hash, person_id, t=None):
    """The statement that stores a review's own verdict on a question (its words stay with the review)."""
    return ("UPDATE questions SET check_hash = ?, check_verdict = ?, check_feedback = '', check_also_accept = '[]', "
            "check_answer = NULL, check_thoughts = NULL, check_model = ?, check_prompt = ?, check_override = NULL, "
            "check_dispute = NULL, check_type = NULL, check_subject = NULL, check_subcategory = NULL, checked_at = ?, checked_by = ? "
            "WHERE id = ?", (check_hash(q), verdict, model, prompt_hash, t or iso(), person_id, q["id"]))


def run_review(review_id, packet_id, settings=None):
    """The packet review: Gemini 4 Hydrogen returns edits; "apply" permissions change the packet at once
    (originals kept for download), "suggest" ones wait for someone to accept or reject them.  Its steps (and how far
    through the packet it has written) go to the shared store as `rev:<id>` while it runs; a failure keeps them, with
    the error code, as the review's result."""
    db = get_db()
    prog = {"step": "finding", "tried": [], "retries_left": None, "model": None, "done": 0, "total": 0}

    def on_event(ev):
        if ev.get("failed"):
            prog["tried"].append({"model": ev["failed"], "key": ev.get("key"), "why": ev.get("why")})
        for k in ("step", "model", "retries_left", "done"):
            if k in ev:
                prog[k] = ev[k]
        shared.put(f"rev:{review_id}", prog, 3600)

    _PROGRESS.fn = on_event
    try:
        st = prompts.clean_review_settings(settings or {})
        pkt = db.one("SELECT * FROM packets WHERE id = ?", packet_id)
        user, images, byref = review_payload(db, pkt)
        refs = list(byref)
        prog["total"] = len(refs)
        P = prompts.get()
        system = P.review(st)
        s = all_settings(db)
        ph = store_prompt(db, system, user)
        db.run("UPDATE packet_reviews SET prompt = ? WHERE id = ?", ph, review_id)
        rv = db.one("SELECT requested_by FROM packet_reviews WHERE id = ?", review_id)
        # streamed, so a long answer never trips the read timeout; the reasoning is kept for download.  How far it has
        # got: the furthest question it has named ("ref": "TU12")
        seen = {"t": "", "at": 0}

        def on_text(t, m):
            got = [refs.index(r) + 1 for r in re.findall(r'"ref"\s*:\s*"([^"]+)"', t or "") if r in byref]
            if got and max(got) > seen["at"]:
                seen["at"] = max(got)
                report(done=seen["at"])

        text, tokens, model = with_retries(lambda: run_with_fallback(
            db, as_order(s["ai_model_review"]), system, user, images or None, P.review_settings["temperature"],
            P.review_settings["max_tokens"], on_text=on_text, on_thought=lambda t: seen.update(t=t)), tries=4)
        seen["reply"] = text
        if rv:
            charge(db, rv["requested_by"], tokens)
        report(step="parsing", done=len(refs))
        raw = extract_json(text)
        result = process_review(db, pkt, byref, raw, st, rv["requested_by"] if rv else None, model, ph)
        result["model"] = model
        result["thoughts"] = seen["t"][:200000]
        db.run("UPDATE packet_reviews SET status = 'done', result = ?, finished_at = ? WHERE id = ?",
               jdump(result), iso(), review_id)
    except Exception as e:   # noqa: BLE001
        import secrets
        ref = secrets.token_hex(3)
        code = "exhausted" if isinstance(e, Exhausted) else "bad_reply" if isinstance(e, ValueError) else "ai_failed"
        print(f"ERR {ref} review {review_id} failed: {e!r}")
        db.run("UPDATE packet_reviews SET status = 'failed', result = ?, finished_at = ? WHERE id = ?",
               jdump({"error": code, "ref": ref, "progress": prog, "reply": (locals().get("seen") or {}).get("reply", "")[:100000]}),
               iso(), review_id)
    finally:
        _PROGRESS.fn = None


def _blank(q, pid, pos, t):
    from .util import new_qid
    return ("INSERT INTO questions (id, packet_id, position, type, subject, kind, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, 'SA', ?, ?)", (new_qid(), pid, pos, q["type"], q["subject"], t, t))


# fields that belong to a single kind of change (for making a bundled field at once when that kind is set to apply)
FIELD_KIND = {"subject": "subject", "subcategory": "subcategory", "notes": "notes", "accept": "accept", "reject": "accept"}


def process_review(db, pkt, byref, raw, st, person_id, model_name=None, prompt_hash=None, verify=True):
    """Turn the model's reply into applied edits and pending suggestions; returns the stored result (version 2)."""
    from .questions import to_cols
    caps = st["caps"]
    t = iso()
    sug, originals, applied, writes = [], {}, [], []
    current = {ref: dict(q) for ref, q in byref.items()}
    touched = {}                                    # qid -> fields already changed by an earlier change
    for ch in raw.get("changes") or []:
        if not isinstance(ch, dict) or ch.get("ref") not in current:
            continue
        q = current[ch["ref"]]
        parts = []
        for diff, mode, kinds in review_change(q, ch, caps):
            if set(diff) & touched.setdefault(q["id"], set()):
                mode = "suggest"                    # two changes to one field: a person decides
            if mode == "apply" or "answer" in diff:   # text moved out of the answer (to the notes, say) goes with it
                parts.append((diff, mode, kinds))
                continue
            # a field that belongs to one kind of change set to "apply" (a subcategory bundled with a rewording) is made
            # at once; the rest waits for a person
            own = {f: v for f, v in diff.items() if FIELD_KIND.get(f) in kinds and caps.get(FIELD_KIND[f]) == "apply"
                   and f not in touched[q["id"]]}
            if not own or len(own) == len(diff):
                parts.append((diff, mode, kinds))
            else:
                rest = {f: v for f, v in diff.items() if f not in own}
                done_kinds = sorted({FIELD_KIND[f] for f in own})
                left_kinds = [k for k in kinds if k not in done_kinds or any(FIELD_KIND.get(f) == k for f in rest)] or kinds
                parts += [(own, "apply", done_kinds), (rest, "suggest", left_kinds)]
        reason = str(ch.get("reason") or "")[:600]
        for fields, md, kk in parts:
            item = {"id": len(sug) + len(applied) + 1, "qid": q["id"], "ref": ch["ref"], "kinds": kk,
                    "fields": fields, "before": {k: q.get(k) for k in fields}, "reason": scrub_reason(reason, fields)}
            if md == "apply":
                originals.setdefault(q["id"], {k: byref[ch["ref"]][k] for k in EDITABLE + ("image",)})
                q.update(fields)
                touched[q["id"]] |= set(fields)
                applied.append({**item, "status": "applied"})
            else:
                sug.append({**item, "status": "pending"})
    # applied edits: one write per question
    for ref, q in current.items():
        if q["id"] in originals:
            cols = to_cols(q)
            writes.append(("UPDATE questions SET " + ", ".join(f"{k} = ?" for k in cols) +
                           ", updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ?",
                           (*cols.values(), t, person_id, q["id"])))
    packet_items = []
    # difficulty
    d = raw.get("difficulty") if isinstance(raw.get("difficulty"), dict) else None
    DIFFS = ("RR", "Early DE", "Mid DE", "Late DE")
    if d and caps["difficulty"] != "off":
        if d.get("packet") in DIFFS and d["packet"] != pkt.get("difficulty"):
            if caps["difficulty"] == "apply":
                writes.append(("UPDATE packets SET difficulty = ? WHERE id = ?", (d["packet"], pkt["id"])))
                packet_items.append({"id": 900, "kind": "difficulty", "value": d["packet"], "status": "applied"})
            else:
                packet_items.append({"id": 900, "kind": "difficulty", "value": d["packet"], "status": "pending"})
        for e in d.get("questions") or []:
            if isinstance(e, dict) and e.get("ref") in current and e.get("estimate") in DIFFS:
                writes.append(("UPDATE questions SET check_difficulty = ? WHERE id = ?", (e["estimate"], current[e["ref"]]["id"])))
    # unusable questions
    unusable = [u for u in (raw.get("unusable") or []) if isinstance(u, dict) and u.get("ref") in current]
    if caps["unusable"] == "off":
        unusable = []
    if caps["unusable"] == "apply" and unusable:   # set aside without asking; else each shows its own choices (flags)
        ids = [current[u["ref"]]["id"] for u in unusable]
        item = {"id": 901, "kind": "unusable", "qids": ids, "refs": [u["ref"] for u in unusable],
                "reasons": {current[u["ref"]]["id"]: str(u.get("reason") or "")[:300] for u in unusable},
                "to": st["unusable_to"], "blanks": st["blanks"], "status": "pending"}
        packet_items.append(item)
    # questions the model says are still not ready for a match even with every change made
    unready = [u for u in (raw.get("not_ready") or []) if isinstance(u, dict) and u.get("ref") in current
               and (without_non_issues(u.get("reason")) or not u.get("reason"))]
    not_ready = [current[u["ref"]]["id"] for u in unready]
    cannot = [{**c, "note": without_non_issues(c.get("note"))} for c in (raw.get("cannot") or []) if isinstance(c, dict)]
    cannot = [c for c in cannot if c["note"]][:80]
    # what the AI can't fix, shown under its question: unusable and not ready ones are major
    flags = {}
    for u, key, level in [(u, "reason", "major") for u in unusable + unready] + [(c, "note", "minor") for c in cannot if c.get("ref") in current]:
        f = flags.setdefault(current[u["ref"]]["id"], {"level": level, "reasons": []})
        say = without_non_issues(u.get(key))[:600]
        if say and say not in f["reasons"]:
            f["reasons"].append(say)
        if level == "major":
            f["level"] = "major"
    cannot = [c for c in cannot if c.get("ref") not in current]
    # the review (a stronger model) replaces what earlier checks said about every question it read; a finished question it
    # found nothing more to suggest for (changes it made itself included), and didn't call unready or unusable, is Verified
    from .questions import check_hash, unfinished
    waiting = {x["qid"] for x in sug}
    for ref, q in (current.items() if verify else ()):
        level = (flags.get(q["id"]) or {}).get("level")
        if unfinished(q) or (q["id"] in waiting and level != "major"):
            writes.append((RESET_CHECK, (q["id"],)))
        else:
            writes.append(set_check(q, {"major": "Major Issues", "minor": "Minor Issues"}.get(level, "Verified"), model_name, prompt_hash, person_id, t))
    with db.tx() as tx:
        if writes:
            tx.many(writes)
    result = {"version": 2, "not_ready": not_ready, "settings": st, "suggestions": sug, "applied": applied, "packet": packet_items,
              "originals": originals, "cannot": cannot, "flags": flags,
              "summary": without_non_issues(raw.get("summary"))[:1500],
              "refs": {ref: q["id"] for ref, q in current.items()}}
    # packet-level items set to "apply" run now
    for it in packet_items:
        if it["status"] == "pending" and caps.get(it["kind"]) == "apply":
            apply_packet_item(db, pkt, it, person_id)
            it["status"] = "applied"
    return result


def apply_packet_item(db, pkt, it, person_id):
    """Carry out a packet-level review item: reorder, move unusable questions, set the difficulty."""
    t = iso()
    if it["kind"] == "difficulty":
        db.run("UPDATE packets SET difficulty = ?, updated_at = ? WHERE id = ?", it["value"], t, pkt["id"])
        return None
    rows = db.all("SELECT id, type, subject, position FROM questions WHERE packet_id = ? ORDER BY position", pkt["id"])
    live = {r["id"]: r for r in rows}
    if it["kind"] == "order":
        ids = [i for i in it["qids"] if i in live] + [r["id"] for r in rows if r["id"] not in it["qids"]]
        db.many([("UPDATE questions SET position = ? WHERE id = ?", ((n + 1) * 1024.0, i)) for n, i in enumerate(ids)] +
                [("UPDATE packets SET updated_at = ? WHERE id = ?", (t, pkt["id"]))])
        return None
    if it["kind"] == "unusable":
        ids = [i for i in it["qids"] if i in live]
        if not ids:
            return None
        stmts, target = [], pkt["id"]
        if it.get("to") == "packet":
            from .util import slugify  # noqa: F401
            base = f"{pkt['name']} leftovers"
            name, k = base, 2
            while db.one("SELECT 1 FROM packets WHERE school_id = ? AND name = ?", pkt["school_id"], name):
                name, k = f"{base} ({k})", k + 1
            target = db.run("INSERT INTO packets (school_id, name, level, created_by, created_at, updated_at) VALUES "
                            "(?, ?, ?, ?, ?, ?)", pkt["school_id"], name, pkt["level"], person_id, t, t).rowid
            stmts.append(("INSERT INTO packet_editors (packet_id, school_id, person_id) SELECT ?, school_id, person_id "
                          "FROM packet_editors WHERE packet_id = ?", (target, pkt["id"])))
        top = max([r["position"] for r in rows] or [0])
        for n, i in enumerate(ids, 1):
            stmts.append(("UPDATE questions SET packet_id = ?, position = ?, version = version + 1, updated_at = ?, "
                          "updated_by = ? WHERE id = ?", (target, top + n * 1024 if target == pkt["id"] else n * 1024.0,
                                                          t, person_id, i)))
            if it.get("blanks"):
                stmts.append(_blank(live[i], pkt["id"], live[i]["position"], t))
        stmts.append(("UPDATE packets SET updated_at = ? WHERE id IN (?, ?)", (t, pkt["id"], target)))
        db.many(stmts)
        return target
    return None


def decide_suggestion(db, rv_row, sid, accept, person_id, fields=None, seen=None, keep_rest=False):
    """Accept or reject one suggestion of a review.  Accepting may take only some of its fields (`fields`; the others
    count as rejected).  `seen`: the values the person saw as current; raises ApiError("stale") if the question has
    changed since."""
    from .questions import clean, to_cols
    res = jload(rv_row["result"], {})
    items = res.get("suggestions", []) + res.get("packet", [])
    it = next((x for x in items if x.get("id") == sid), None)
    if not it or it.get("status") != "pending":
        raise ApiError(409, "gone")
    pkt = db.one("SELECT * FROM packets WHERE id = ?", rv_row["packet_id"])
    out = {}
    step = {"fields": dict(it.get("fields") or {}), "before": dict(it.get("before") or {}), "accepted_fields": dict(it.get("accepted_fields") or {})}
    if accept:
        if "qid" in it:
            r = db.one("SELECT * FROM questions WHERE id = ?", it["qid"])
            if not r:
                raise ApiError(409, "gone")
            q = from_row(r)
            keys = [k for k in (fields if fields is not None else list(it["fields"])) if k in it["fields"]]
            if isinstance(seen, dict) and any(k in seen and q.get(k) != seen[k] for k in keys):
                raise ApiError(409, "stale")
            # choices and the answer that goes with them: both or neither
            if {"options", "answer"} <= set(it["fields"]) and {"options", "answer"} & set(keys):
                keys = [k for k in it["fields"] if k in keys or k in ("kind", "options", "answer", "answer_text")]
            dropped = [k for k in it["fields"] if k not in keys]
            take = {k: it["fields"][k] for k in keys}
            if dropped and keep_rest:   # one row accepted: the other rows wait as before
                it.setdefault("accepted_fields", {}).update(take)
                it["fields"] = {k: v for k, v in it["fields"].items() if k not in keys}
                it["before"] = {k: v for k, v in (it.get("before") or {}).items() if k not in keys}
            elif dropped:   # only part of it: the rest is rejected
                it["rejected_fields"] = {k: it["fields"][k] for k in dropped}
                it["fields"] = take
            new, _ = clean({**q, **take})
            # what Ctrl+Z needs to take this back
            step.update(was={k: q[k] for k in EDITABLE if q[k] != new[k]}, now={k: new[k] for k in EDITABLE if q[k] != new[k]})
            it.setdefault("undo", []).append(step)
            cols = to_cols(new)
            db.run("UPDATE questions SET " + ", ".join(f"{k} = ?" for k in cols) +
                   ", updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ?", *cols.values(), iso(), person_id, q["id"])
            res.setdefault("originals", {}).setdefault(q["id"], {k: q[k] for k in EDITABLE + ("image",)})
            out["verified"] = False if dropped else mark_ready(db, res, it, new, rv_row, person_id)
            if dropped and keep_rest:
                db.run("UPDATE packet_reviews SET result = ? WHERE id = ?", jdump(res), rv_row["id"])
                return res, out
        else:
            out["packet"] = apply_packet_item(db, pkt, it, person_id)
    elif "qid" in it:
        it.setdefault("undo", []).append(step)
    it["status"] = "accepted" if accept else "rejected"
    it["by"] = person_id
    db.run("UPDATE packet_reviews SET result = ? WHERE id = ?", jdump(res), rv_row["id"])
    return res, out


def undo_suggestion(db, rv_row, sid, person_id):
    """Take back the last decision on a suggestion: what accepting it changed (unless changed again since), and the
    suggestion waits as before."""
    from .questions import clean, to_cols
    res = jload(rv_row["result"], {})
    it = next((x for x in res.get("suggestions", []) if x.get("id") == sid), None)
    if not it or not it.get("undo"):
        raise ApiError(409, "gone")
    step = it["undo"][-1]
    if step.get("now"):
        r = db.one("SELECT * FROM questions WHERE id = ?", it["qid"])
        if not r:
            raise ApiError(409, "gone")
        q = from_row(r)
        if any(q[k] != v for k, v in step["now"].items()):
            raise ApiError(409, "stale")
        cols = to_cols(clean({**q, **step["was"]})[0])
        stmts = [("UPDATE questions SET " + ", ".join(f"{k} = ?" for k in cols) + ", updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ?",
                  (*cols.values(), iso(), person_id, it["qid"]))]
        if r["check_verdict"] == "Verified" and r["check_model"] == res.get("model"):   # verified by accepting
            stmts.append((RESET_CHECK, (it["qid"],)))
        db.many(stmts)
    it["undo"].pop()
    it.update(fields=step["fields"], before=step["before"], status="pending")
    for k in ("by", "rejected_fields", "accepted_fields"):
        it.pop(k, None)
    if step["accepted_fields"]:
        it["accepted_fields"] = step["accepted_fields"]
    db.run("UPDATE packet_reviews SET result = ? WHERE id = ?", jdump(res), rv_row["id"])
    return res


def ignore_flag(db, rv_row, qid, ignore, person_id):
    """A person disagrees with what the review said it couldn't fix (or takes that back): the question counts as unchecked."""
    res = jload(rv_row["result"], {})
    f = (res.get("flags") or {}).get(qid)
    r = db.one("SELECT * FROM questions WHERE id = ? AND packet_id = ?", qid, rv_row["packet_id"])
    if not f or not r:
        raise ApiError(409, "gone")
    f["ignored"] = ignore
    q = from_row(r)
    verdict = "Major Issues" if f["level"] == "major" else "Minor Issues"
    if ignore and r["check_verdict"] == verdict and r["check_model"] == res.get("model"):
        f["hash"] = r["check_hash"]
        db.run(RESET_CHECK, qid)
    elif not ignore and f.get("hash") == check_hash(q) and not r["check_verdict"]:
        db.run(*(lambda s, a: (s, *a))(*set_check(q, verdict, res.get("model"), rv_row["prompt"], person_id)))
    db.run("UPDATE packet_reviews SET result = ? WHERE id = ?", jdump(res), rv_row["id"])
    return res


def prune_review(db, pid, saved):
    """Suggestions made by hand: after a save, a pending suggestion's field that now equals what it suggests is
    dropped, and a suggestion with nothing left goes.  `saved`: {question id: question as saved}."""
    from .questions import clean
    rv = db.one("SELECT id, result FROM packet_reviews WHERE packet_id = ? AND status = 'done' ORDER BY id DESC LIMIT 1", pid)
    if not rv or not saved:
        return
    res = jload(rv["result"], {})
    keep, changed = [], False
    for s in res.get("suggestions", []):
        q = saved.get(s.get("qid"))
        if q is None or s.get("status") != "pending":
            keep.append(s)
            continue
        left = {}
        for k, v in (s.get("fields") or {}).items():
            try:
                made = clean({**q, k: v})[0].get(k) == q.get(k)
            except Exception:   # noqa: BLE001
                made = False
            if not made:
                left[k] = v
        if len(left) != len(s.get("fields") or {}):
            changed = True
            s["fields"], s["before"] = left, {k: (s.get("before") or {}).get(k) for k in left}
        if left:
            keep.append(s)
    if changed:
        res["suggestions"] = keep
        db.run("UPDATE packet_reviews SET result = ? WHERE id = ?", jdump(res), rv["id"])


def mark_ready(db, res, it, q, rv_row, person_id):
    """Every suggestion for a question accepted (none rejected), and the model didn't call it unready: the question
    counts as checked and Verified by the review's model.  Returns True if it did."""
    mine = [x for x in res.get("suggestions", []) if x.get("qid") == it["qid"] and x is not it]
    if any(x.get("status") in ("pending", "rejected") for x in mine):
        return False
    flag = (res.get("flags") or {}).get(it["qid"])
    if (flag and not flag.get("ignored")) or (not flag and it["qid"] in (res.get("not_ready") or [])):
        return False
    sql, args = set_check({**q, "id": it["qid"]}, "Verified", res.get("model"), rv_row["prompt"], person_id)
    db.run(sql, *args)
    return True


def review_state(db, me_id):
    return status(db, me_id, captain=True)["review"]


def b64(data):
    return base64.b64encode(data).decode()
