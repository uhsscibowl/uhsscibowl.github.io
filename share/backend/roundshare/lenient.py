r"""JSON written by AI chats, read leniently.

Chats often write LaTeX with single backslashes inside JSON strings ("$180^\\circ$" as `$180^\circ$`), which is
invalid JSON (`\c`), or worse, silently wrong (`\times` would be a tab and "imes", `\frac` a form feed). They also wrap
the answer in code fences, add text around it, or write one object per line (JSONL) instead of an array.  Other slips
read anyway: curly quotes around keys and values, trailing commas, // comments, Python's True/False/None, NaN, a reply
cut off before its closing brackets.  `explain` says where and why a reply still can't be read.
"""
import json
import re

# a backslash that starts a LaTeX command (two or more letters, or one of \, \; \! \{ \} \% \$ \# \& \_ \^) rather than
# a JSON escape
_LATEX = re.compile(r'\\(?=[A-Za-z]{2,}|[,;!{}%$#&_^ ()\[\]|<>])(?!u[0-9a-fA-F]{4})')

# LaTeX commands that start with a letter JSON also uses as an escape (n, r, t, b, f): written with one backslash,
# these are LaTeX, not a newline or tab followed by text
_COMMANDS = {"times", "theta", "tau", "tan", "tanh", "text", "textit", "textbf", "textrm", "tilde", "to", "top", "triangle",
             "frac", "forall", "flat", "beta", "binom", "bar", "bf", "boxed", "bigcup", "bigcap", "bmod", "bullet", "bot",
             "rho", "rightarrow", "Rightarrow", "rm", "rangle", "right", "rceil", "rfloor", "nu", "nabla", "neq", "ne", "not",
             "neg", "ni", "nleq", "ngeq", "notin", "newline", "nearrow", "tfrac", "dfrac", "therefore", "textdegree", "frown"}


def _repair(s):
    """Double every backslash inside a JSON string that is LaTeX, not a JSON escape."""
    out, i, n, in_str = [], 0, len(s), False
    while i < n:
        c = s[i]
        if not in_str:
            out.append(c)
            in_str = c == '"'
            i += 1
            continue
        if c == "\\" and i + 1 < n:
            nxt = s[i + 1]
            word = re.match(r"[A-Za-z]+", s[i + 1:])
            if nxt in "nrtbf" and word and word.group(0) not in _COMMANDS:   # an escape followed by text (newline, "The")
                out.append(s[i:i + 2])
                i += 2
                continue
            if _LATEX.match(s, i):
                out.append("\\\\")
                i += 1
                continue
            if nxt in '"\\/' or (nxt == "u" and re.match(r"[0-9a-fA-F]{4}", s[i + 2:i + 6])) or nxt in "nrtbf":
                out.append(s[i:i + 2])
                i += 2
                continue
            out.append("\\\\")   # \c, \x ...: not an escape at all
            i += 1
            continue
        if c == '"':
            in_str = False
        elif c == "\n":   # a raw line break inside a string
            out.append("\\n")
            i += 1
            continue
        out.append(c)
        i += 1
    return "".join(out)


def _outside_strings(s, fn):
    """Apply fn to every stretch of `s` outside JSON strings."""
    out, buf, i, in_str = [], [], 0, False
    while i < len(s):
        c = s[i]
        if in_str:
            out.append(c)
            if c == "\\" and i + 1 < len(s):
                out.append(s[i + 1])
                i += 2
                continue
            if c == '"':
                in_str = False
        elif c == '"':
            out.append(fn("".join(buf)))
            buf = []
            out.append(c)
            in_str = True
        else:
            buf.append(c)
        i += 1
    out.append(fn("".join(buf)))
    return "".join(out)


def _tidy(s):
    """Curly quotes used as JSON quotes, comments, trailing commas, Python literals, NaN; then close what a cut-off reply left open."""
    # curly double quotes that delimit keys or values (next to : , [ ] { } or line ends) become straight ones
    s = re.sub(r'(?<=[\[{,:\s])[\u201c\u201d](?=[^\u201c\u201d"\n]*[\u201c\u201d]\s*[:,\]}\n])', '"', s)
    s = re.sub(r'(?<=[^\s\\])[\u201c\u201d](?=\s*[:,\]}\n])', '"', s)

    def fix(chunk):
        chunk = re.sub(r"//[^\n]*", "", chunk)
        chunk = re.sub(r"\bTrue\b", "true", chunk)
        chunk = re.sub(r"\bFalse\b", "false", chunk)
        chunk = re.sub(r"\b(None|NaN|undefined)\b", "null", chunk)
        chunk = re.sub(r",(\s*[\]}])", r"\1", chunk)
        return chunk
    s = _outside_strings(s, fix)
    s = re.sub(r",(\s*[\]}])", r"\1", s)
    s = re.sub(r'(?<=["\d\]}el])(\s+)(?="[A-Za-z_]+"\s*:)', r",\1", s)   # a missing comma before the next key
    # a reply cut off mid-way: drop the unfinished last value and close the brackets still open
    stack, in_str, esc, last_ok = [], False, False, 0
    for i, c in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            continue
        if c == '"':
            in_str = True
        elif c in "[{":
            stack.append(c)
        elif c in "]}":
            if stack:
                stack.pop()
            if not stack:
                return s
            last_ok = i
    if stack and not in_str:
        return s + "".join("]" if c == "[" else "}" for c in reversed(stack))
    if stack and last_ok:   # stopped inside a string: keep the complete objects before it
        t = s[:last_ok + 1]
        return _tidy(t) if t.count("[") + t.count("{") > t.count("]") + t.count("}") else t
    return s


def loads(text):
    """The JSON value in `text`: code fences and surrounding prose are dropped, LaTeX backslashes are repaired, and
    objects separated only by whitespace (JSONL) become a list.  Raises ValueError if nothing can be read."""
    t = re.sub(r"```(?:jsonl?|JSON)?", "", text or "").strip()
    starts = [k for k in (t.find("["), t.find("{")) if k >= 0]
    if not starts:
        raise ValueError("no json")
    t = t[min(starts):]
    for candidate in (_repair(t), t, _tidy(_repair(t)), _tidy(t)):
        dec, out, pos = json.JSONDecoder(), [], 0
        try:
            while True:
                while pos < len(candidate) and candidate[pos] in " \t\r\n,":
                    pos += 1
                if pos >= len(candidate) or candidate[pos] not in "[{":
                    break
                v, pos = dec.raw_decode(candidate, pos)
                out.append(v)
        except ValueError:
            if not out:
                continue
        if out:
            if len(out) == 1:
                return out[0]
            return [x for v in out for x in (v if isinstance(v, list) else [v])]
    raise ValueError("bad json")


def explain(text):
    """Why `text` isn't readable JSON, for the import window: {"line", "col", "why", "near"} (in the pasted text)."""
    t = re.sub(r"```(?:jsonl?|JSON)?", "", text or "")
    starts = [k for k in (t.find("["), t.find("{")) if k >= 0]
    if not starts:
        return {"line": 1, "col": 1, "why": "no JSON", "near": t.strip()[:60]}
    off = min(starts)
    if t[:off].strip() and re.match(r'\s*(?:[^"\n]{0,40}"\s*[:,\]}]|[\]},:])', t):   # begins inside an object: the start was cut off
        return {"line": 1, "col": 1, "why": "Cut off", "near": t.strip()[:60]}
    cand = _tidy(_repair(t[off:]))
    try:
        json.loads(cand)
        return None
    except json.JSONDecodeError as e:
        # map back roughly to the pasted text: the same characters around the error
        near = cand[max(0, e.pos - 30):e.pos + 30]
        k = t.find(cand[max(0, e.pos - 12):e.pos], off)
        pos = (k + min(12, e.pos)) if k >= 0 else off + e.pos
        line = t.count("\n", 0, pos) + 1
        col = pos - (t.rfind("\n", 0, pos) + 1) + 1
        return {"line": line, "col": col, "why": e.msg, "near": near.replace("\n", " ")}


def salvage(text):
    """The complete question objects in a piece of an AI reply whose start or end was cut off (a paste that begins
    mid-object, like 'ct": [], "notes": ""}, {"type": ...'): every balanced {...} that starts with a question key and
    reads as an object with "stem".  [] when there are none."""
    t = re.sub(r"```(?:jsonl?|JSON)?", "", text or "")
    out, pos = [], 0
    for m in re.finditer(r'\{\s*"(?:type|stem|num|ref|question)"\s*:', t):
        if m.start() < pos:
            continue
        depth, inside, esc = 0, False, False
        for i in range(m.start(), len(t)):
            c = t[i]
            if inside:
                if esc:
                    esc = False
                elif c == "\\":
                    esc = True
                elif c == '"':
                    inside = False
            elif c == '"':
                inside = True
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if not depth:
                    try:
                        v = loads(t[m.start():i + 1])
                    except ValueError:
                        v = None
                    if isinstance(v, dict) and ("stem" in v or "question" in v):
                        out.append(v)
                        pos = i + 1
                    break
    return out
