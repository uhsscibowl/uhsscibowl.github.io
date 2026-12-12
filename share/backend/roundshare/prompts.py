"""Builds the AI prompts from AIPrompts.md and Subcategories.json (bundled at deploy time)."""
import json
import os
import re

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# On Modal the two files are copied next to the backend; in the repository they live in ../docs.
SEARCH = [os.path.join(BACKEND, "docs"), os.path.join(os.path.dirname(BACKEND), "docs")]


def _find(name):
    for d in SEARCH:
        p = os.path.join(d, name)
        if os.path.exists(p):
            return p
    raise FileNotFoundError(name)


def blocks(md):
    """{heading: [(lang, text), ...]} for every fenced block, keyed by its nearest heading
    ('House style', '1.1', '3.1', ...)."""
    out, head, lang, buf = {}, "", None, []
    for line in md.split("\n"):
        if lang is None:
            m = re.match(r"^(#{2,4})\s+(?:(\d+\.\d+)\b.*|(.*))$", line)
            if m:
                head = m.group(2) or (m.group(3) or "").strip()
                continue
            m = re.match(r"^```(\w+)\s*$", line)
            if m:
                lang, buf = m.group(1), []
        elif line.startswith("```"):
            out.setdefault(head, []).append((lang, "\n".join(buf)))
            lang = None
        else:
            buf.append(line)
    return out


def _settings_table(md, heading):
    """Read `temperature` / `max_completion_tokens` from a request-settings section."""
    m = re.search(r"^###\s+" + re.escape(heading) + r"\b.*?$(.*?)(?=^##)", md + "\n##", re.S | re.M)
    text = m.group(1) if m else ""
    out = {}
    t = re.search(r"`temperature`[^\d]*(\d+(?:\.\d+)?)", text)
    if t:
        out["temperature"] = float(t.group(1))
    k = re.search(r"`max_completion_tokens`[^\d]*([\d,]+)", text)
    if k:
        out["max_tokens"] = int(k.group(1).replace(",", ""))
    caps = re.findall(r"capped at ([\d,]+)(?: \(([\d,]+) on Qwen\))?", text)
    if caps:
        out["cap"] = int(caps[0][0].replace(",", ""))
        if caps[0][1]:
            out["cap_small"] = int(caps[0][1].replace(",", ""))
    return out


class Prompts:
    def __init__(self, md=None, subcats=None):
        md = md if md is not None else open(_find("AIPrompts.md"), encoding="utf-8").read()
        subcats = subcats if subcats is not None else json.load(open(_find("Subcategories.json"), encoding="utf-8"))
        b = blocks(md)

        def text(h):
            for lang, t in b.get(h, []):
                if lang == "text":
                    return t.strip()
            raise ValueError(f"AIPrompts.md: no text block under {h}")

        house = text("House style")
        self.check = text("1.1") + "\n\n" + house + "\n\n" + text("1.2")
        self.parse = text("2.1") + "\n\n" + house + "\n\n" + text("2.2")
        self.review = text("4.1")
        self.choices = [f"{s}: {c}" for s, cs in subcats.items() for c in cs]
        tpl = next(t for lang, t in b.get("3.1", []) if lang == "json")
        tpl = json.loads(tpl)
        for q in tpl.get("questions", {}).values():
            if q.get("choices") == ["{{SUBCATEGORY_CHOICES}}"]:
                q["choices"] = list(self.choices)
        self.classify = tpl
        self.check_settings = {"temperature": 0.2, "max_tokens": 1500, **_settings_table(md, "1.5")}
        self.parse_settings = {"temperature": 0.0, "cap": 6000, "cap_small": 2500, **_settings_table(md, "2.5")}
        self.parse_settings.pop("max_tokens", None)   # paste parsing: about 2 x input tokens, capped
        self.review_settings = {"temperature": 0.2, "max_tokens": 16000, **_settings_table(md, "4.2")}
        self.subcategories = subcats

    def estimate(self, s):
        return int(len(s) / 3.5) + 1

    def check_fits(self, limit=8000):
        """Prompt 1 + a 2,048-token image + 500 tokens of question + the output cap must fit `limit`."""
        total = self.estimate(self.check) + 2048 + 500 + self.check_settings["max_tokens"]
        return total <= limit, total


_P = {}


def get():
    if "p" not in _P:
        _P["p"] = Prompts()
    return _P["p"]
