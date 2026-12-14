# Roundshare (share/)

A site where Science Bowl schools write practice packets for each other. Students write questions;
captains organize, share and publish packets; packets export to CSV, TeX and PDF.

This file replaces the original `WebsiteSpecification.md` (retired December 2026; it is in git history,
commit d8ed7ea, and code comments that cite "spec §…" refer to it). Where this file and the code
disagree, the code is what runs; fix whichever is wrong.

## Layout and services

```
share/
├── index.html, css/, js/, fonts/, vendor/, img/   static site (GitHub Pages, /share/)
├── tutorial.md                                    the in-app tutorial (embedded into index.html by Jekyll)
├── config.js                                      the backend URL (written by setup.ps1)
├── backend/                                       Modal app (Python)
│   ├── app.py          Modal functions: web (FastAPI), tex_compile, check_job, review_job, import_job, precompile_job, nightly
│   ├── roundshare/     api.py (routes), access.py (permissions), db.py (Turso over HTTP / SQLite locally),
│   │                   questions.py, importer.py, exporter.py, ai.py, prompts.py (every AI prompt, built in code),
│   │                   guards.py, storage.py, maintenance.py, search.py, migrations/ (numbered SQL, applied by CI)
│   ├── ScienceBowl.py, ScienceBowl.cls   CSV <-> TeX converter and LaTeX class (owner-supplied; edit with care)
│   ├── manage.py, ci.py, diag.py, dev.py, setup.ps1, modal.ps1
│   ├── keys.env        the owner's keys (gitignored): TURSO_PLATFORM_TOKEN, GROQ_API_KEY, GEMINI_API_KEY_1..10, MODAL_PROFILE
│   └── tests/
└── docs/   Subcategories.json (loaded at deploy), Commands.md, NegBaitPrompt.md (rating toss-ups in any AI chat)
```

* **Turso** (libSQL) holds all text. **Modal** runs the API and jobs; a Modal Volume holds images,
  cached PDFs and nightly SQL backups; a modal.Dict holds AI pacing and check streams.
  **Google AI Studio** and **Groq** run the AI. Google limits are per project: the backend takes every
  `GEMINI_API_KEY_n` (one key per project) and counts pacing and daily use per model and key (`model#n`). Everything stays on free tiers (Modal: $30 credit
  with a $30 workspace budget). The backend refuses work at 95% of each allowance (admin settings).
* Two Modal images: a slim one for the API and jobs (fast cold starts) and a TeX Live 2024 one
  (Debian trixie) used only by `tex_compile`. The web container stays warm 20 minutes after a request.
* **Latency:** the API container is in Modal's us-east and Turso in aws-us-east-1. Every database
  round trip costs time, so endpoints batch queries with `db.many()` (one HTTP request) and keep
  settings and usage meters in process caches. The `Server-Timing` header reports each request's
  time and round trips; keep hot endpoints at about 2–6 trips.
* CI (`.github/workflows/share-backend.yml`) runs on pushes touching `share/backend/**` or the two
  prompt files: unit tests, tests in the TeX image, deploy, migrate.
* Every localStorage key starts with `share.`. Nothing is public: every endpoint needs a code.

## People, codes, permissions

* Sign-in is a 10-character code (A–Z a–z 0–9), shown once, stored as SHA-256(pepper + code). The
  pepper is the Modal secret `roundshare-pepper`. The admin code is separate and only sees the admin dashboard.
* People belong to at most one school (or none: free-floating), are `captain` or `student`, have a
  username (3–10 lowercase letters), an optional grade (6–12 or `unc`), and captains have a Discord name.
  Grades go up every July 1 (12 → unc).
* Schools have a level (HS/MS) that all their packets take. The admin creates schools and captains,
  adds students, deactivates schools (their unpublished packets become community packets anyone can edit).
* Captains add and manage students; only the admin manages captains (codes, demotion, deletion), and can make a student a captain.
* Each active school has a join code (`schools.join_code`, "JOIN" + 6 letters or digits, kept in plain text so captains and
  the admin can always see it, and either can replace it). Typed at sign-in it lets someone make their own student account
  (`/api/join`), throttled like sign-in. Personal codes never start with JOIN.
* Deleting a person freezes them (code voided, hidden everywhere, data kept); captains (for their
  school) and the admin can undelete, which issues a new code, or erase them for good (captains: students only).
* **Packet access:** each packet has an edit list (schools and people), starting with its own school.
  Managers are the owning school's captains on that list, or all its captains if none is. Managers share,
  publish, tag, rename and delete; at least one captain must stay on the list. A published packet is
  read-only and visible to its audience (everyone, or chosen schools and people) plus its managers.
* Rosters are visible to all members of a school; the leaderboard has All / own school.

## Questions and packets

* Question object: `{id (8 chars), type TOSS-UP|BONUS, subject, subcategory, kind SA|MC|IDENTIFY|ORDER|VISUAL,
  stem, options, answer, answer_text (MC override), accept[], reject[], notes, image, parts[]}`.
  MC answer is a letter W–Z; IDENTIFY is ticked numbers ascending, NONE or ALL; ORDER is digits in order;
  VISUAL is a bonus with an image and parts A, B, C… (each SA/MC/IDENTIFY/ORDER).
* Numbers are derived (each toss-up starts a number; bonuses take it). Positions are fractional; the
  server renumbers when two come within 1e-6.
* Authorship: the first person to save real content is the author (`first_edited_at`, used by the
  leaderboard); later savers are contributors. Saves carry the loaded version; a stale save is a conflict.
* No autosave: Save writes all changed questions (three round trips). Packet metadata (name, difficulty,
  tags, access, audience) saves immediately.
* Characters: only printable ASCII, tab, newline and accented Latin letters; curly quotes, dashes,
  ×, ±, °, Greek… are converted (Python `questions.convert_text`, JS `text.convertText`, kept in step).
* House style lives in `backend/roundshare/prompts.py` (FORMATTING) and the local checks in `js/text.js`. The owner
  doesn't edit prompts: they ask for changes in chat. Every AI call stores its exact prompt (`ai_prompts`); the model
  pill on a check (and on a review) shows it.
* Dismissed suggestions (lint pills, AI pills) are saved with the question (`dismissed: [{k, s}]`) and come back when
  the text they were about changes a lot (`text.isDismissed`).
* Each active school has a **Dump** packet (`packets.kind = 'dump'`, made with the school): questions taken out of
  packets (the archive button under the rail), shown toss-ups then bonuses by subject; never renamed, shared, published or deleted.
* AI check: Groq models first (fast, streamed), Gemma on Google as fallback (it thinks silently for about
  a minute before answering). Gemini Decision 1 classifies subject, subcategory, difficulty and neg-bait (not toss-up/bonus:
  too often wrong). Out of budget, a check may still try Gemma only (`ai.GEMMA_TRY`, three tries; Gemma 4 31B answered
  3 of 30 test calls on 2026-12-13, mostly 503/429 for demand, 26B 6 of 12), and the button says "Try Gemma".
  Budgets: one check per person per minute, daily tokens per person and site-wide. A check can be overridden
  (green, no check mark) by anyone who can edit it. When a check calls the key wrong, two other models of the check order
  solve the question independently (`prompts.VERIFY`); if either finds the key right the check shows "Key disputed" with
  their working (`check_dispute`), and if both do the answer suggestion is dropped and the verdict becomes Minor Issues.
  IDENTIFY/ORDER answers reach the AI spelled out (`answer_items`).
* Packet review (Gemini 4 Hydrogen): the captain sets each kind of change (prompts.CAPS) to off, suggest or apply,
  plus their own instructions; the prompt is built from those choices. "Apply" edits are written at once (originals
  kept in the review, downloadable as CSV); suggestions wait for anyone with edit access to accept or reject them.
  The AI never writes new content or touches images. AI import (captains) also uses Hydrogen: it copies questions
  verbatim and fields not found in the source get the "Text changed" flag; it runs as a job (`import_job`), and
  the request waits up to 7 minutes before the page polls `/api/import/ai/{token}` instead. Ten Hydrogen uses per captain per day
  (reviews + imports), site-wide 20 per Google key. The review keeps the model's reasoning (download) and a `not_ready`
  list; when every suggestion for a question is accepted and it isn't on that list, the question is marked Verified.
* Export: CSV (standard columns + author, difficulty, neg_bait, check), TeX ZIP (`Main.tex` + class +
  `Packets/*.tex` + images), PDF (compiled in the TeX image, cached on the Volume for published packets).
  PDF options: logo, info text, font (10), size, paper, toss-up and bonus colors, color on/off, Discord names,
  IDs, date (`\PacketDate`), difficulty, tags (`\PacketTags`), answers (class option `noanswers` leaves them out). The PDF's
  document properties (title, schools and authors, keywords, real creation and change dates) come from `exporter.pdf_meta`.
  Published packets' cards download their snapshot directly. The ZIP download is the TeX project (uploads to Overleaf as is). Publishing
  makes a PDF snapshot with the publisher's settings (`packets.snapshot`); viewers download it unless they change a
  setting for that download. Copy plain TeX (standard LaTeX), Copy fancy TeX (the class's commands) and Copy Markdown (`js/markdown.js`: math as
  Unicode where it can be, read guides' words, or kept with "(Missing read guide)") per question.
* The admin sees every packet read-only (Packets tab), for troubleshooting.

## UI rules (from the owner)

* Theme colors #674ea7 (purple) and #0b5394 (blue); Bricolage Grotesque and JetBrains Mono; rounded
  corners and pills; no gradients, glass or decorative animation (a loading spinner, the pulse of a running check and the red
  shake of a refused button are fine). Links are never underlined; external links carry the up-right arrow icon.
  Names with a school read "ctimothy (University)", never with a middle dot. American English.
* **As little text as possible.** Any visible string longer than two words must be approved by the owner:
  the approved strings are listed below. Ask the owner in chat before shipping a new one (there is no
  pending list), then add it below once approved.
* Dialogs close with Escape or a click on the backdrop (`dialog()` in dom.js); an open menu closes first. A popover's own
  button closes it again.
* Tooltips: every `title` shows as a small ink pill (dom.js), never the browser's own. A tooltip says more than the
  label or isn't there (`btn`, `seg` and `toggle` drop a title equal to the label); a count's tooltip names it ("39 suggestions").
* AI at work shows a pulsing purple dot (`span.pulse`); the spinner is for everything else. Hints (`hint()`) are off for
  the admin and on read-only screens (`hints.off`).
* Refused input: the button shakes red and the fields at fault get a red outline (`shake(button, fields)`).
* AI: every check records its model and reasoning (shown behind a button); the check also suggests an answer.
  A question's ⋯ menu, the export window and the import window copy the site's own prompt (`/api/prompt`)
  for use in any AI chat; the import box accepts that chat's JSON reply.
* Every button with an async action turns purple with a spinner and blocks the page until it finishes
  (`busy()` in `js/dom.js`); refused client-side input shakes the button red (`shake()`).
* First-time hints: `hint(el, key)` (dom.js) makes a control pulse until it is clicked once (`share.seen.<key>`): the
  bolt pills, the check button, the model pill, reasoning, packet review, go-through-suggestions, sort, export settings, the import's Copy prompt.
* The tutorial (`tutorial.md`) is the one place where long text is expected; the owner edits it. Demo panels carry a
  DEMO pill; anything refused there shakes and shows "Not available in demo mode" (`demoRefused`).
  `<div data-demo="editor" data-q="3">` (also `signin`, `shelf`, `search` with `data-query`, `board`,
  `settings`, `people`) mounts the real screen with the sample packet from `js/demo.js` (ctimothy,
  captain at University, Discord `timothyc.`; yrc, student at Wayzata). While the tutorial is open,
  `api.js` is in demo mode: fixtures answer, GETs of the directory and tags reach the real backend,
  and every write is refused with a red shake. The one picture, `img/tutorial/pdf.png`, is rendered by
  `backend/pdfdemo.py` from the sample packet.
  GitHub Pages runs every Markdown file in the repository through Liquid, so never write a double
  opening brace, or a brace followed by a percent sign, in any `.md` file here.

### Approved strings (former spec §14)

`Report errors to … on Discord` (PDF) · `Probability of interrupting incorrectly due to atypical question wording` ·
`Estimated round` · `{username} edited this question after you opened it` · `{username} deleted this question` ·
`Will not be shown again` · `The old code stops working` · `AI budget resets at midnight` · `One check per minute` ·
`Not available for visual bonuses` · `Packet review` · `One review per day` · `Reviews resume at midnight` ·
`Storage almost full` · `Save first` · `Export first?` · `Unpublish to allow editing?` · `Paste questions (any format)` ·
`Search` · `Invalid packet order` · `No questions yet` · `Code not recognized` · `Wrap chemical formula in \ce` ·
`Add pronunciation guide` · `Number of items doesn't match question text` · `Answers use capitals` ·
`Write units in words` · `Unsupported character removed` · `Couldn't parse` · `Daily tokens per student` ·
`Daily tokens site-wide` · `Copy CSV row` · `Moved to {packet}` · `Set as default` · `Reset to default` ·
`Remove from school` · `Captain reviews used` · `Save before checking` · `Not available in demo mode` · `Copy plain TeX` ·
`Copy fancy TeX` · `Go through all AI suggestions` · `Override AI result?` · `Answer appears in question` ·
`Write as Identify` · `Write as Order` · `Remove question number` · `Move to Dump` · `Insert at start` ·
`Fill gaps with blanks` · `Delete blank questions` · `Move to end` · `New packet` · `Custom instructions` ·
`No questions match` · `Download original` · `Typos, formatting` · `Existing packet` ·
`Create packet per round (AI)` · `Differing format?` · `AI will parse` · `Will parse automatically` ·
`AI feedback, customizable` · `Will copy verbatim` · `Apply (without asking)` · `AI Options` · `PDF or other file?` · `Copy prompt` ·
`Copy prompt to parse using external AI` · `{n} Gemini 4 Hydrogen calls left today` · `End questions with proper punctuation` ·
`Doesn't seem to follow website format (AI parsing needed)` · `Automatically reorder questions` · `Discard inputs` ·
`Answer text (if autocapitalization fails)` · `Download original packet` · `Accept all like this` · `Edit access shared with you` ·
`Show Discord usernames of captains` · `Show in color` · `Show question IDs` · `Show date published` · `Show packet difficulty` ·
`Show packet tags` · `Missing read guide` · `Try Gemma` · `Remove unc(s)` · `{n} suggestions` (and other counts with their noun) · `Leave anytime` · `Key disputed` · `Unused questions`.

## Working on it

* Local: `python share/backend/dev.py` (SQLite, prints a dev admin code; `ROUNDSHARE_FAKE_AI=1` for canned
  AI) and serve the repo root; open `/share/?api=http://localhost:8787`.
* Tests: `python -m pytest -q share/backend/tests` (PDF tests run in CI inside the TeX image).
* Schema changes: add `roundshare/migrations/000N_name.sql`; CI applies it after deploying.
* Commands for the owner are in `docs/Commands.md` (PowerShell).
