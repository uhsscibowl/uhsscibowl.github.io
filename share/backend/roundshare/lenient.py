r"""JSON written by AI chats, read leniently.

Chats often write LaTeX with single backslashes inside JSON strings ("$180^\\circ$" as `$180^\circ$`), which is
invalid JSON (`\c`), or worse, silently wrong (`\times` would be a tab and "imes", `\frac` a form feed). They also wrap
the answer in code fences, add text around it, or write one object per line (JSONL) instead of an array.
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


def loads(text):
    """The JSON value in `text`: code fences and surrounding prose are dropped, LaTeX backslashes are repaired, and
    objects separated only by whitespace (JSONL) become a list.  Raises ValueError if nothing can be read."""
    t = re.sub(r"```(?:jsonl?)?", "", text or "").strip()
    starts = [k for k in (t.find("["), t.find("{")) if k >= 0]
    if not starts:
        raise ValueError("no json")
    t = t[min(starts):]
    for candidate in (_repair(t), t):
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
