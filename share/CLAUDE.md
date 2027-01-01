# Roundshare (share/)

The project's public name is FETA, the Friends' Exchange of Tournament-Quality-SciBowl Assets. The name appears only in the
tutorial, the front page's card and Discord's #verify; nowhere else on the site (owner's rule). Code and docs say Roundshare.
Each site has its own favicon: `/favicon.svg` (a USB drive, "UHS Science Bowl", purple), `NASTI1/favicon.svg`, and
`share/favicon.svg` (F, E, T, A as shapes).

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
  (Debian trixie) used only by `tex_compile`. The web container stays warm 20 minutes after a request; the check and
  import jobs start from memory snapshots with the backend imported and stay warm 2 minutes.
* **Latency:** the API container is in Modal's us-east and Turso in aws-us-east-1. Every database
  round trip costs time, so endpoints batch queries with `db.many()` (one HTTP request) and keep
  settings and usage meters in process caches. The `Server-Timing` header reports each request's
  time and round trips; keep hot endpoints at about 2–6 trips.
* CI (`.github/workflows/share-backend.yml`) runs on pushes touching `share/backend/**` or the two
  prompt files: unit tests, tests in the TeX image, deploy, migrate.
* Every localStorage key starts with `share.`. Nothing is public: every endpoint needs a code.
* The browser keeps the last answers to the main reads (`api.cache`, `share.cache`, about 3 MB): the site opens from them
  at once, read-only (a thin pulsing bar; changes are refused with "Still loading"). When /api/me returns (`app.settle`), what
  the screen was given (`cache.served`) is fetched again: the same answers change nothing; else the screen is drawn again out
  of sight and swapped in, scrolled as it was. The editor redraws in place (`panel.refresh`, `Editor.freshen`), keeping the
  open question and any unsaved changes. Never blank the page for a refresh.
* **Offline mode:** `sw.js` (a service worker, network first) keeps the site's files; without a connection the site runs
  on the kept answers (`body.offline`, read-only, retried every 20 s and on the browser's "online"), and after a fresh
  start it keeps the 30 most likely packets (`app.prefetch`, own school's first). Offline packets (`js/offlinestore.js`,
  `js/offline.js`: `share.offline.<person id>`, ids "off-…") are written with the normal editor without AI and merged by
  hand into a real packet: the merge window (place, "Replace blanks" of the same type and subject, optional Sort) stores
  `share.merge` in sessionStorage and the real packet opens with them inserted unsaved (`Editor.takeMerge`); Save there
  makes them real and then offers to delete the offline packet. Offline, plain TeX and Markdown (copy and download) are
  made in the browser (`markdown.js` `plainTex`, `plainTexDocument`); things that need the server shake with an
  "Offline" tip (`dom.refuseOffline`). The mark among the header's buttons (`.offmark`, crossed-out Wi-Fi) checks again when clicked. Tooltips
  never show for an element that is hidden or redrawn away (no tip left in a corner).
  Offline packets are made in the same new-packet window (`createDialog({offline: true})`: rows of name and difficulty,
  pairs, sequence or random; no tags), whose card shows only while offline. When adding a JS file, add it to `sw.js` CORE.
* One web container stays up during the admin setting `warm_hours` (Pacific, "0-24": all day, since Discord gives the bot
  3 s to answer; `keep_warm`, an hourly cron that sets the web function's `min_containers`), about $12 a month of the
  Modal credit; "15-1" would be 3 PM to 1 AM, empty turns it off.
* **AI keys and overload:** each request goes to the least-used key that is free (so one Google project's daily allowance
  isn't spent while others sit idle); refused requests count toward the daily tallies too (Google counts them); a 429 for a
  daily quota rests that key until Pacific midnight; a 503 (overloaded) skips that model on every key for 45 s, so the
  next model is tried at once.
* Usage meters (Turso, Modal billing via `modal.Workspace.from_context().billing.report`, whose items are objects with a
  Decimal `cost`; Volume) are refreshed in the background (`shared.cached`: an expired value is
  returned at once while a thread fetches the new one), so no request waits for outside APIs.

## People, codes, permissions

* Sign-in is a 10-character code (A–Z a–z 0–9), shown once, stored as SHA-256(pepper + code). The
  pepper is the Modal secret `roundshare-pepper`. The admin code is separate and only sees the admin dashboard.
* People belong to at most one school (or none: free-floating), are `captain` or `student`, have a
  username (3–10 lowercase letters), an optional grade (6–12 or `unc`), and captains have a Discord name.
  Grades go up when a captain starts the school's **new school year** (`/api/school/new-year`, `schools.new_year`: the
  People tab pulses from July 1 until a captain does it that calendar year): grades +1 (then graduates kept or removed),
  a graduating captain passing the captaincy to a student, unpublished packets' questions to the Dump, empty packets
  deleted, the Deleted and Dump packets' questions erased for good, a new join code. Nothing changes grades by date.
* Schools have a level (HS/MS) that all their packets take. The admin creates schools and captains,
  adds students, deactivates schools (their unpublished packets become community packets anyone can edit).
* Anyone in a school makes packets: a captain's starts shared with the school, a student's with just the student (so
  the school's captains manage it).
* Students join with the join code (captains no longer add people or see their codes); captains manage them; only the admin
  adds and manages captains (codes, demotion, deletion), and can make a student a captain. People can set their initials when joining.
* **Groups** (`people_groups`, `group_members`): per school, like tags (a captain types a name in a person's group box);
  every school also has a Captains group (its captains), and one all-captains group (`kind 'allcaptains'`, school 0) is
  the "Captains" audience when publishing (stored as `audience 'chosen'` with that group, so later captains see it too).
  Edit lists and audiences take groups (`group_id`); `auth.identify` loads a person's groups. People pickers list your
  school, its groups, captains, others; then each other school (its Captains group only); then people with no school.
  A person's group box has the tooltip "Groups (n)". Captains set everyone's initials in their school (`people.initials`: one to three letters, accented Latin letters allowed,
  periods dropped; unset prints as "NA").
* Each active school has a join code (`schools.join_code`, "JOIN" + 6 letters or digits, kept in plain text so captains and
  the admin can always see it, and either can replace it). Typed at sign-in it lets someone make their own student account
  (`/api/join`), throttled like sign-in. Personal codes never start with JOIN.
* Deleting a person freezes them (code voided, hidden everywhere, data kept); captains (for their
  school) and the admin can undelete, which issues a new code, or erase them for good (captains: students only).
* A packet can be transferred (`/api/packets/{id}/transfer`) to a school on its edit list (or a captain's school): the
  new school owns it and its captains manage it (its single-person entries are dropped for a school entry); the old
  school stays on the edit list as an editor. Not for published or Dump packets.
* **Packet access:** each packet has an edit list (schools and people), starting with its own school.
  Managers are the owning school's captains on that list, or all its captains if none is. Managers share,
  publish, tag, rename and delete; at least one captain must stay on the list. A published packet is
  read-only and visible to its audience (everyone, or chosen schools and people) plus its managers; published to
  "Captains" it is also visible to the publishing school's students (and never shows as Private to its own school).
* **Official packets** (`official.py`, migration 0013: `packets.official`, `official_date`, `name_detail`): roundshares
  are due every two weeks at 11:59 PM PT, counted from a season's first date (the first season starts 12/21/26, #1;
  `official.FIRST`); a season's last date is by default the latest due date on or before April 21, and the next season
  starts by default on Labor Day; the admin dashboard (Season) shows the first date and changes the other two
  (`/api/admin/official`, setting `official_seasons`). An official packet has a due date (any valid one, past ones too;
  the next one by default; it changes nothing about access) and is named "School (detail) M/D/YYYY" (no leading zeros).
  The editor's title is plain text; a manager's click opens the name window (`Editor.nameDialog`: rename, or the Official
  toggle with the detail and a date dropdown "1/4/2027 (#2)"; turning it off asks first; `PUT /api/packets/{id}/official`,
  renaming an official packet otherwise is refused). The new-packet window has Official too (every row the same date,
  each row's name its detail). Several official packets of a school for one date with one unnamed: "Name needed". It is always published to every
  school's captains (no choice), and never with a blank question or any error (`official.problems`: unfinished, missing
  or duplicate choices or items, invalid answers, visual bonuses without image or parts, toss-ups and bonuses not in
  pairs of one category). An official packet with problems doesn't get the publish window at all: "Cannot publish
  because of:" and the problems as pills ("TU1 BIO → TU2 MATH", "TU2 MATH → ?", "B3 CHEM · Duplicate choices"), each
  opening its question (`GET /api/packets/{id}/official/problems`). Cards and badges are green
  (`.pill.official`, `.card.official` with a green top); the PDF has a green "OFFICIAL #n" badge over the title and a
  green rule (`\PacketOfficial` in the class); the web version shows the badge. Official packets are not on the
  Published tab but on the **Official** tab (the leftmost tab; the shelf still opens on your school's; no level filters
  or order buttons there; everyone sees every packet; only those who may open it get a link, plus the web version, PDF
  and export buttons; an official packet unpublished after publishing stays as a disabled "(unpublished)" row, and its
  audience and releases come back when it's republished):
  seasons newest first and their dates ("1/4/27 #2", only dates with packets) as nested accordions, packets alphabetically ("Wayzata (B+C:1)")
  with their question count and a mark: released to your whole school (or your own school's); a captain's click
  releases it (whole school, or chosen groups and people, which doesn't fill the mark); a red pill on each accordion
  counts the unmarked (`/api/official`). On your own school's packets the mark is the number of schools that released it
  (`releases`); a click lists every school ("Released by": green whole school, amber part of it). The Published tab no longer has "Private".
* **Releases** (`packet_releases`): a captain who can read a packet another school published lets people of their own
  school read it (the whole school, its groups or people; `PUT /api/packets/{id}/release`, the Release button).
* Rosters are visible to all members of a school; the leaderboard has All / own school.
* Search: nothing for under two characters; a spinner until the newest search is in (older ones are aborted and never
  shown); "No questions match" under a big magnifier; the count of results; results drawn like the web version
  (`reader.questionList`, every customization on, usernames, plus each question's AI status and its packet), with the
  searched words marked and answers hidden until clicked (Answers shows them all); Export opens the export window for
  the results (`/api/export` with `question_ids`: one "Search results" packet). "sub:bio" gets no suggestion (it
  already works). Search and the plagiarism check go through while the page is still loading.
* Leaderboard: Week / Month / Season, people or schools, and the dates on their own line (placeholders until they load). On a
  phone: only the total (plus the category sorted by); a tap on a row opens its categories, the last heading picks the sort.

## Questions and packets

* Question object: `{id (8 chars), type TOSS-UP|BONUS, subject, subcategory, kind SA|MC|IDENTIFY|ORDER|VISUAL,
  stem, options, answer, answer_text (MC override), accept[], reject[], notes, image, parts[]}`.
  MC answer is a letter W–Z; IDENTIFY is ticked numbers ascending, NONE or ALL; ORDER is digits in order;
  VISUAL is a bonus with an image and parts A, B, C… (each SA/MC/IDENTIFY/ORDER; two to start with). "Single question?" (next
  to Visual) makes it one part with no text of its own (`single: true`; the question's text is the main one, printed with no
  "A)", `questions.single` / `text.singlePart`, checked as one question with `"visual": true`); removing every part gives a
  "No parts" lint whose bolt turns it on, and the checkbox pulses while there are no parts or one; "+" on a single question
  makes two parts with the text moved to A. The check never sees a visual bonus's own (empty) answer.
* Numbers are derived (each toss-up starts a number; bonuses take it). Positions are fractional; the
  server renumbers when two come within 1e-6.
* Authorship: the first person to save real content is the author (`first_edited_at`, used by the
  leaderboard); later savers are contributors. Saves carry the loaded version; a stale save is a conflict.
* No autosave: Save writes all changed questions (three round trips). Packet metadata (name, difficulty,
  tags, access, audience) saves immediately.
* Characters: only printable ASCII, tab, newline and accented Latin letters; curly quotes, dashes,
  ×, ±, ÷, ≤, °, Greek, arrows, set and logic symbols, vulgar fractions (½), ℃, … become LaTeX, and runs of Unicode
  subscripts or superscripts become one (H₂O → H$_{2}$O, 10⁻³ → 10$^{-3}$); math made next to other made math joins it
  (never "$$") (Python `questions.convert_text`, JS `text.convertText`, kept in step).
* House style lives in `backend/roundshare/prompts.py` (FORMATTING) and the local checks in `js/text.js`. The owner
  doesn't edit prompts: they ask for changes in chat. Every AI call stores its exact prompt (`ai_prompts`); the model
  pill on a check (and on a review) shows it.
* House-style exceptions every prompt shares (`prompts.LEAVE_ALONE`): never comment on flavor text (jokes, insults,
  meta-comments, whatever their taste), bracketed author initials at the end of a stem, spacing inside math or \ce, or
  answers that sound the same aloud (hyphenation, singular/plural, the answer plus units or plus a word the question names);
  mechanical fixes are phrased as instructions ("Format the answer in all capitals ..."), never described in the past tense.
* Local lint "Answer appears in question" fires only when every word of the answer is in the question.
* Dismissed suggestions (lint pills, AI pills) are saved with the question (`dismissed: [{k, s}]`) and come back when
  the text they were about changes a lot (`text.isDismissed`).
* Each active school has a **Dump** packet (`packets.kind = 'dump'`, made with the school): questions taken out of
  packets (the archive button under the rail), shown toss-ups then bonuses by subject; never renamed, shared, published or deleted.
* AI check: Groq models first (fast, streamed), Gemma on Google as fallback (it thinks silently for about
  a minute before answering). Gemini Decision 1 classifies subject, subcategory, difficulty and neg-bait (not toss-up/bonus:
  too often wrong). Out of budget, a check may still try Gemma only (`ai.GEMMA_TRY`, three tries; Gemma 4 31B answered
  3 of 30 test calls on 2026-12-13, mostly 503/429 for demand, 26B 6 of 12), and the button says "Try Gemma".
  Budgets: one check per person every `check_gap_seconds` (15 while testing), daily tokens per person and site-wide. Only a
  finished question is checked (`questions.unfinished`, JS `editor.unfinished`: text, answer, every choice or item, and a
  visual bonus's image and parts), since the AI never writes content. A check can be overridden
  (green, no check mark) by anyone who can edit it. When a check calls the key wrong, two other models of the check order
  solve the question independently (`prompts.VERIFY`); if either finds the key right the check shows "Key disputed" with
  their working (`check_dispute`), and if both do the answer suggestion is dropped and the verdict becomes Minor Issues.
  IDENTIFY/ORDER answers reach the AI with the selected items copied after them in square brackets (`ai.answer_items`,
  "213 [2) Planck Epoch; ...]"; the prompt says the copy is not printed and never to comment on it); feedback
  states scientific problems first and gives only the fix for mechanical slips (`prompts.CHECK`). An override keeps the
  verdict readable ("Major Issues (Overridden)"), with a green mark that takes it back. Managers can always edit their
  packets (a student's packet lists only the student).
* Packet review (Gemini 4 Hydrogen, or Gemini Helium with the same limits, whichever is free): the captain sets each kind of change (prompts.CAPS) to off, suggest or apply,
  plus their own instructions; the prompt is built from those choices. "Apply" edits are written at once (originals
  kept in the review, downloadable as CSV); suggestions wait for anyone with edit access to accept or reject them.
  The AI never writes new content or touches images. AI import (captains) also uses Hydrogen: it copies questions
  verbatim and fields not found in the source get the "Text changed" flag; it runs as a job (`import_job`, which
  answers with a token at once). The page polls `/api/import/ai/{token}` for its steps (`ai.report`: finding an AI,
  the models that were busy, retries left via `ai.with_retries`, generating, parsing) in a window that only its Cancel
  closes (`/cancel`). A running review shows how far the model has got (the furthest question it has named, "12/48", `rev:<id>` in the
  shared store, steps under Details); a failed one keeps its steps, error code and the model's reply as its result (Details), and its ×
  clears every failed attempt, which brings back the review before it. Google can fail in the middle of a stream (an
  error event, often a 503 after a minute of thinking, or a stream that ends with no answer): that counts as the model
  failing (`ai._fail_status`), so the next model or key is tried, instead of an empty reply that "couldn't parse". A reply
  cut off before its closing brace is still read leniently. Retries wait 20 s (the 45 s overload rest outlasts shorter waits). The import window also counts the questions written so far
  (`ai.counter`). After a review, every question it read loses earlier checks' feedback; a finished one with nothing left to suggest
  (its own applied changes included) and not unready or unusable becomes Verified. A field of a kind set to apply
  (subcategory, subject, notes, accept/reject) is applied even when bundled with a suggested change (`FIELD_KIND`). The
  rail's robot marks and "applied" pills show only while going through the suggestions, which turns on by itself after a
  review. The steps window is a forward-only timeline (busy AIs, then finding, generating, parsing) and closes when done.
  With several rows, each row has its own ✓ (the others stay pending, `keep_rest`). Suggestions are shown against the question as it is now: fields already changed to what they suggest are
  hidden, and a save drops them from the review (`ai.prune_review`);  Accept sends the values it showed (`seen`) and fails as stale if they changed; each
  suggestion copies as text; math diffs word by word (a math span is one word) and a changed list item is marked whole.
  Twenty "advanced AI" (Hydrogen/Helium) uses per captain per day while testing (`review_daily_person`)
  (reviews + imports), site-wide 20 per Google key. The review keeps the model's reasoning (download) and a `not_ready`
  list; when every suggestion for a question is accepted and it isn't on that list, the question is marked Verified.
* A review's permissions are separate per field: category and subcategory are each their own change under their own mode, and never
  named in another change's reason. Questions it can't fix are `result.flags` {qid: {level, reasons, ignored}} (they get
  Major/Minor Issues): only icons and question pills in the purple box; the words go under the question with Move to end,
  Delete question, Clear question and Ignore feedback (`Editor.flagBox`, `POST /api/reviews/{id}/flags/{qid}`). `cannot` keeps
  only general notes. Choices and their answer are accepted together (`suggestionBox`, `decide_suggestion`). Ctrl+Z after accepting
  or rejecting calls `/suggestions/{sid}/undo` (`undecideStep`); an applied change's pill undoes it, or shows the original question
  once its fields changed again (`appliedPop`). Missing subcategories, Energy placement and Energy moves are never issues
  (`ai.scrub_reason`, `without_non_issues`). The check prompt must fit Groq's 8,000 tokens: it's at the limit, so new wording replaces old.
* Import inputs: files and any number of paste boxes, each with "Skip AI parsing?" (Yes: the site's parser reads it;
  set automatically from whether the parser can read it; Yes pulses when the parser can read it but No is chosen). The parser also reads AI
  chats' JSON leniently (`roundshare/lenient.py`: LaTeX written with single backslashes, code fences, one object per
  line; also curly quotes, trailing commas, comments, Python literals, a missing comma between keys, a reply cut off
  mid-way; other key names and values such as "question", "choices", "Toss-up", "Multiple Choice", "W) TEXT" are mapped by
  `importer.normalize_item`). JSON that still can't be read is reported with line, column and reason (`lenient.explain`,
  the paste's "JSON 3:15" pill) instead of being guessed at as text. A piece of a reply whose start or end was cut off
  (anything with `"stem":` keys) is read for its complete question objects (`lenient.salvage`), with a "Cut off" pill. Copy prompt builds the parse prompt from the import window's AI Options (`prompts.parse_prompt`): with any
  kind of change on, the reply is an object with "changes" (suggestions, accepted or rejected in the import window like
  a review) and "applied" (made, with the old values). Create packet per round takes rounds from a CSV's round column,
  a ZIP, or the round headings an AI finds; AI feedback reviews every new packet. Authors come in too (captains): a CSV's
  author column or an AI-found "author" (clearly marked in the source); unknown usernames are settled in one window
  (existing person, new student deduplicated by username with a codes download, or none; `/api/people/lookup`), and the
  commit takes `author_id` per row. If Hydrogen can't be had, the import job falls back to the fast models.
* Sort (`Editor.sortDialog`, also used after a merge; `text.sortQuestions`): the subject sequence (shown for Random too),
  Complete pairs (a lone toss-up or bonus gets a blank partner), Fill gaps (blank pairs where a subject has run out, so the
  order holds; with Random the pairs, blanks included, are shuffled), Shuffle (within each subject; Keep pairs), delete
  blanks, a number of pairs to reach with blank pairs (red when fewer than the packet has); the summary shows each
  subject's change in blanks ("(+2)", "Created 2"); the result is computed in the browser and previewed (with
  a per-subject count and blanks) before it is applied; applying saves at once (blanks it removed are deleted on the
  server, new blanks and the order are saved). Scatter (with Fill gaps) spreads each subject's questions over the rounds
  instead of all first. The pairs box is red below the number of pairs the other choices make. Big reorders renumber positions (`Editor.positions`).
* Saving writes everything that doesn't conflict; questions someone else changed or deleted first open the conflicts
  window (`Editor.conflictDialog`: per question the server's version and mine field by field, Save my changes / Discard
  my changes, and both for all; it can't be closed until every one is settled; saving again can turn up "More
  conflicts arose"). The rail's question shows "ctimothy made edits first" (reopens it). While nothing is unsaved, the
  packet is refreshed quietly every 5 minutes and on coming back to the tab after 5 minutes (`Editor.poll`). Discard
  changes shows each question's saved and current fields side by side.
* The difficulty buttons start with none chosen (clicking the chosen one unchooses it; tooltip "Set difficulty",
  `seg(..., {none: true})`). Toss-ups have no Visual option. Accept and Reject boxes have no labels (their placeholders).
  The plagiarism check opens its window at once with a spinner. Published packets don't list Discord names in the topbar.
* **Paste questions** (the import icon under the rail, next to +TU/B): text in any format, parsed by the fast AI models (the import job, not Hydrogen),
  becomes unsaved questions after the current one (`Editor.dumpDialog`). **Plagiarism check** (a question's ⋯ menu,
  `/api/questions/similar`, `similar.py`): the outside bank's and visible packets' questions most like it (full-text search
  for candidates by rarer words, then the share of words in order they have in common; 80%+ red, 65%+ amber).
* **Ctrl+F / Ctrl+G** open the filter with the question "Do you want your browser's default find menu?" (pref `find`: "" asks,
  "filter", "browser"; a toggle in Settings); pressed again there, the browser's own search opens (a page can't open it itself).
* **Filter** (funnel in the topbar, `Editor.filterDialog`, `matchFilter`): words plus choices of category, subcategory,
  type, format, author, contributor, AI check state and written/blank; the rail turns blue with a bar (the filter, ×
  "Remove filter"), hidden runs fold into dashed "(3 questions hidden)" rows, and reordering is off while filtered.
* Moving questions into a packet (the drawer; not Move to's chosen place) replaces blank questions of the same type and
  category there (`replace_blanks`), each into its own blank (`split`) or together at the first; both on by default,
  in Settings → Editor ("Replace blanks", "Split up"; prefs `move_blanks`, `move_split`).
* Closing an AI check that says Verified keeps Verified (only its suggestions go). Ctrl+Z/Ctrl+Y open the question the
  step changed and put the cursor there, or select the text that came back (`textChange`). A redraw of the same question
  keeps the heights its boxes were dragged to. Accept/Reject chips: Shift+←/→ pick from the end, leaving the box clears
  the pick. Typing again before a "Saved" popup (Save, or `savedLater`) means no popup; edits made during a save stay
  unsaved. "Bare variable" skips abbreviations with periods (i.e., e.g.). Search Google (a question's ⋯ menu and the web
  version, `markdown.searchGoogle`): the text and choices only, in a new tab.
* Lint fixes can be taken back with Ctrl+Z before typing again (`Editor.undo`); Delete deletes the selected questions;
  Escape clears the selection; right-click on the rail opens the question menu with Delete, for the whole selection when
  the question is in it (Copy CSV rows, a multi-question AI prompt; `/api/questions/snippet` and `/api/prompt` take
  `questions`), else the selection moves to that question. **Move to** (`Editor.moveDialog`, also the rail's Move button): a packet list (this packet,
  the Dump, others, and New packet with a name and difficulty, made when moving; not Deleted) and Start | Middle (clickable gaps between questions) | End; within the packet an unsaved
  reorder, else `/api/questions/move` with `before`/`after`.
  Dragging several shows one row: the count, first ↔ last, and the least-ready status (`Editor.stackRow`). The rail's
  Sortable is recreated whenever `draw()` makes a new rail. The rail has one fixed height (`fitRail`): from where it starts
  on the page to the window's bottom, less what the page has below it, so it never makes the page scroll and doesn't
  change while scrolling (recomputed on resize and when the panel above it changes). In the Dump the rail shows each
  question's subject in a wider column. Leaving with unsaved changes lists them and offers Save.
* The rail shows each question's subject letter (B C E P M, Energy N, a custom subject's first letter in lowercase; tooltip
  subject and subcategory). The drag-to-packet drawer opens inside the rail from its foot (layer icon), with Move to.
  Touchscreens: a long press in the rail turns on select mode (taps pick, a 0.2 s hold drags, `Sortable` delay; the long
  press is off in select mode so it can't redraw the rail mid-drag; a bar with Done). Questions that go away (discarded,
  deleted, moved) leave the selection, and an empty selection ends select mode. Ctrl+Z/Ctrl+Y:
  the page keeps the last 60 states of the packet's questions (fields and order) in the browser (`noteChange`, typing within
  a second is one step); closing an AI check is a step that calls `/restore-ai` (the server keeps the erased check 30 min).
  Statistics (chart icon): each subject's questions and blanks by subcategory, the top three authors, the creation date.
  Import feedback (paste icon, captains): an AI chat's packet-review reply (the review window's copied prompt) pasted back
  becomes a review with everything as a suggestion (`/api/packets/{id}/review/import`, not a daily review). Changing an
  author makes the old author a contributor (and the new one stops being one); captains can remove contributors.
  Read-only cards use readOnly text (scrollable), not disabled fields.
* Published packets show lints, question statuses and AI feedback only to the owning school's captains (`Editor.advice`),
  and there lint pills are notes (no Fix). A question's ⋯ menu has Discard changes (its unsaved edits) and Clear question
  (empties it). Accept and Reject boxes are labelled at the left like Answer. An AI box with nothing to show is not drawn.
* School names never show on your own school's tab (official packets there are "(A:1) 1/4/2027"); the official badge is a
  line under the name.
* The shelf: new/import/offline/Dump/Deleted cards, then packets grouped Today, This week, This month, This year,
  then by school year (empty groups left out), ordered by last edit, your last edit (`edited_at`), or your last view
  (`packet_views`); the Published tab groups the same way by publishing date (official packets are on the Official tab).
  Published cards' PDF button is just the icon.
* Editor details: a subject typed in the custom box ("m", "Maths", "nrg": `text.subjectFor`) selects that pill; "W)" lines
  in a short answer pulse MC ("1)" lines Identify); switching kinds and back restores the first kind's fields; the MC
  answer text is edited without its letter; hovering a lint marks its text (`Editor.markLint`); "Missing count" puts the
  item count after "following"; the subcategory box and other suggestion lists use `dom.combo`, tags and groups `dom.tagEditor`;
  a few quick edits in a row show one "Saved" 5 s after the last (`dom.savedLater`).
* **Voice mode** (`js/voice.js`; the microphone in the topbar, a big round one at the bottom on phones): the current question
  fills the screen (TU/B, subject, subcategory, format on top; the editor's own card below, typeset preview on; heard words;
  suggestions; word buttons Pause/Resume, New question, Feed to AI, Finish; a belt of question pills to move around). The
  browser connects straight to Google's Gemini Live API (`voice_models`, gemini-4-live: free tier, no daily cap) with an
  ephemeral token from `/api/voice/session`, which locks the whole setup into the token (model, `prompts.voice_prompt`,
  `prompts.VOICE_TOOLS`, input transcription, turn detection, context compression, resumption); the server never sees audio
  or messages. The microphone is asked for first (refused: only a "Please allow microphone" window). It goes out as 16 kHz
  PCM from an AudioWorklet, and the page marks the turns itself (automatic activity detection off, `NO_INTERRUPTION`): a turn
  starts with speech and ends at a 0.4 s pause or at the first dip between words after 2 s (at most 4 s), so fields fill in
  while the person talks. Each turn re-reads the whole session (about 5–16k tokens); an 85 s test with 30 turns was never
  limited (the free tier's 65k is per minute). The model never speaks: it calls
  `update_question` (fields as they are heard), `command` (finish, new_question, accept, feed_to_ai, pause) and, when the page
  asks after Finish, `suggest_changes` (shown with Accept). Every function result carries the question as it is; typed or
  tapped changes go to the model as "[Editor]" notes (`clientContent`, no turn), and a field typed in during the last 2 s
  isn't overwritten. A question already written (there when voice mode opened or moved to it, or finished)
  whose type, category or format is said differently makes voice mode move to the next empty question first. The heard
  line shows everything heard for the question. Suggestions never include answers. Finish saves, outlines what's missing,
  asks for suggestions and disconnects after a 3 s countdown (the clock stops) (New
  question carries on, reconnecting if needed). A dropped connection is retried (resumed by handle when Google allows, else a
  fresh session told the current state), audio said meanwhile is replayed, and the question is saved. The Transcript button
  shows what was heard and called, as a table with Copy; it also goes to the Modal logs (`/api/voice/log`, "VOICE ..."). Live API notes: the
  setup must be in the token (a client's own setup is ignored), the token is `auth_tokens/...` used as `access_token` on
  `...BidiGenerateContentConstrained`, and sessions close after 120 s without input (paused, a moment of silence goes out).
* Packet-order problems (a toss-up with no bonus, a bonus with no toss-up, a pair with two subjects) show as a red star
  by the question number (`text.orderProblems`), with fixes and Ignore (once, "subject:<id>", or for the packet,
  "subject"; `packets.ignored`). Rate neg-bait (`/api/packets/{id}/negbait`) rates every toss-up with the Decisions API
  (a toss-up rated only that way has a check with just neg-bait). The × on a check (`/clear-ai`) or a packet review
  (`DELETE /api/reviews/{id}`) closes it for everyone who can edit: everything it said is erased.
* Deleted questions move to their school's **Deleted** packet (`packets.kind = 'deleted'`, made on first use, captains
  only; `questions.deleted_at`), newest first with how long ago ("3d"); blank questions are not kept (deleting them is for good); moving one out restores it (and drops its tombstone), deleting
  it there is for good. Deleting a packet sends its non-empty questions there too. Leaderboard and search skip them.
* **PDF presets** (`pdf_presets`, by school and tag name, '' for the school's own): captains set them in Settings (a dropdown:
  Mine, the school, any tag), in a tag's settings on the shelf (gear next to the chosen tag; it also renames the tag
  everywhere, merging into an existing name after asking, `PUT /api/tags/rename`), or with the preset row under any PDF
  settings (Site / Mine / School / #tags with Reset to default and Set as default). A packet starts from its first tag
  with a preset, else the school's, else your own. Publishing shows the PDF settings (kept as `packets.pdf_settings`, used
  for the snapshot and the web version) and Download? (on: the snapshot is made at once and downloaded); no export window
  opens afterwards.
* **Web version** (`js/reader.js`, `#/read/<id>`, signed in, for anyone who can see the published packet; the globe button
  and Copy link in the editor and on Published cards): the packet with its PDF settings as a page: per question a copy
  button (its icon turns into a check; no message) and details, answers shown or hidden (all, or one by clicking it; shown by default when the PDF shows them),
  Download PDF (the snapshot) and the export window. One row has Home, the buttons, and who is signed in; the title row (school,
  level, Discord names) stays at the top while scrolling. No export warnings on published packets. `renderPacket` is also for generated packets.
* Export: JSON (`exporter.json_bytes`: every field, numbered; for AI chats), CSV (standard columns + author, difficulty, neg_bait, check), plain TeX (one standard LaTeX document,
  `exporter.plain_tex_document`), Markdown (made in the browser by `js/markdown.js`), TeX ZIP (`Main.tex` + class +
  `Packets/*.tex` + images), PDF (compiled in the TeX image, cached on the Volume for published packets).
  PDF options: logo, info text, font (10), size, paper, toss-up and bonus colors, color on/off, Discord names,
  IDs, date (`\PacketDate`), difficulty, tags (`\PacketTags`), answers (under each question, `"end"`: `noanswers` plus an
  answer key after each packet's questions written by `exporter.answer_key`, or none: `noanswers`),
  subcategories (off by default; the question key `subcategory`, printed after the subject) and authors (`authors`: none,
  usernames or initials, initials by default; the question key `author`, printed at the right of the title line before the ID). The PDF's
  document properties (title, schools and authors, keywords, real creation and change dates) come from `exporter.pdf_meta`.
  Published packets' cards download their snapshot directly. The ZIP download is the TeX project (uploads to Overleaf as is). Publishing
  makes a PDF snapshot with the publisher's settings (`packets.snapshot`); viewers download it unless they change a
  setting for that download. Model pills' tooltips give the request's time ("Prompt (12/18/26 10:04 PM PT)", `editor.ptTime`). Copy plain TeX (standard LaTeX), Copy fancy TeX (the class's commands) and Copy Markdown (`js/markdown.js`: math as
  Unicode where it can be, read guides' words, or kept with "(Missing read guide)") per question.
* The admin's captains and students are listed by school, then username; one Edit window per person changes username,
  school, Discord (captains), grade and initials. Limits are a table.
* The admin sees every packet read-only (Packets tab, a thick line between schools), for troubleshooting, and the AI read-only
  (AI tab: usage, settings in force, each model's limits). AI settings, allowances, guards and warm hours come from the code
  only (`util.DEFAULT_SETTINGS`; migration 0010 removed the stored copies); the admin's Discord is the one dashboard setting. Question counts read "55/151"
  with the tooltip "55 written/151 total".

## Discord bot (`backend/roundshare/discordbot.py`, `js/discord.js`, migration 0014)

No live connection: Discord posts slash commands, buttons and popups to `/api/discord/interactions` (Ed25519-signed,
checked with the app's public key; PyNaCl), and the site calls Discord's REST API. Secrets: Modal secret
`roundshare-discord` (DISCORD_APP_ID, DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN). The server's IDs (guild, channels
verify/roundshare/admin, category packets, the roles the bot made, the admin captain, the open reminders) are the
setting `discord`, edited on the admin dashboard (Discord section: the admin is a dropdown of captains; channel and
category dropdowns). The bot's words are `docs/Discord.md` (the owner edits it; `## key` per message, `{name}` filled
in). Role and channel names are lowercase, categories all caps; "captain" is decorative (a separate "power" role has
the server's admin powers).
* Verification: `#verify` holds the bot's message with a Verify button (already verified: says so) → a popup for the login
  token (10–12 characters; spaces dropped) → (join codes,
  wrong codes and codes already linked are refused) "You're ctimothy (University)?" → Yes links `people.discord_id`
  (everyone's Discord username goes to `people.discord`: the People tab's Discord column, filled only for verified people;
  nobody types it), sets the nickname to the username and the roles verified, captain and the school's captains role
  ("university captains", mentionable by anyone), the school's and the grade's ("9th", "unc"; made when first needed). Any change to a person (grade, school,
  captaincy, username, deletion) syncs them (the timing middleware, `PERSON_PATH`); a new school gets its role.
* `/discuss packet:` (autocomplete: the published packets you can see) opens the packet's channel like the site's Discord
  button; it answers after a deferred reply, since making a channel can outlast Discord's 3 s. `discordbot.as_me` gives a
  Discord account's person with their groups, for permission checks.
* Every bot message is an embed (paragraphs on one line in Discord.md, always a blank line between two; a title is the
  embed's title; links are masked and shown without "https://"); pings go in the message's
  own text (mentions inside an embed never ping). Roles, top down: the bot (goudabot), "admin" (Administrator, purple;
  follows the admin chosen on the dashboard, `discordbot.set_admin`), "power" (the first captains, every permission),
  "captain", "verified", schools, school captains, grades, subjects. Only admin, the bot and school captains roles are
  mentionable by anyone; the rest only by roles with Mention @everyone (power and above). A bot can't grant permissions
  it lacks: Administrator and power's permissions were set by hand.
* Subject roles (biology, chemistry, energy, ess, math, physics; no colors): buttons under the #info message (energy on its own line) toggle them,
  each with a channel in the SUBJECTS category only its role sees. #info lists the features and commands (`info` in Discord.md).
* `/scrim create` opens a popup (schools, people, when it opens in Pacific time, hours until deleted, invite only or
  anyone), numbered "scrim-17"; its embed goes in #scrims (read-only; a Join button when anyone may join); the voice
  channel "scrim-17" (only those in it see it) is made up to 10 minutes before it opens (never late) and deleted when it
  closes, with a reminder a day in (`scrims`, migrations 0015–0016; the `ticks` cron every 10 minutes). `/scrim add`
  (a popup) and `/scrim cancel` (before it opens) work for anyone in the scrim (by school role or as a person).
* `/stats` (timeframe or `from`/`to` dates, count 1–25, category, school with suggestions, `by` people or schools; title
  like "This month (12/1/26–12/31/26) · Physics", footer "(non-blank questions authored)"; visible to everyone), `/token reset` (a new login
  code, shown privately), `/invite @user [give_access]` in a packet channel (anyone may add someone who can see the
  packet; a captain may also give them view access).
* `/destroy` (power only, `channel_ends`, migration 0017): this channel is deleted at a time rounded up to the next ten-minute
  mark (the `ticks` cron), with a message that has a Cancel button (power only). Refused in channels the bot needs.
* SCHOOLS category: one channel per school, seen by its role and the admin (`school_channel`, setting `discord.school_channels`),
  made when a school is added. Channels, categories and roles are found by ID, so renaming and moving them is fine;
  deleted categories and roles are made again, a deleted packet channel on its next click, a deleted school channel never.
  A packet channel's topic is the packet's name and web version link; its welcome message is silent.
* Files for the owner to review (plans, lists) go in `share/docs/review/` (gitignored), not the Downloads folder.
* Packet channels (`packet_channels`): the Discord button on the web version, published cards, the Official tab and the
  editor, and the PDF's "(discuss on Discord)" link next to the date (`#/discuss/<id>`), make the packet's channel
  (named its slug, `exporter.packet_slug`; `discussion_access`: the captains of the school that wrote it see it from the
  start, by role; everyone else, other captains and that school's members too, opts in with the button or is invited); the page stays and
  a popup says "Created channel #… in PACKETS" with Open.
  Not linked yet: the server invite.
* #roundshare (read-only): the day after each due date, the tracker for the next roundshare (an embed titled
  "Roundshare #3 (1/18/27)" linking the Official tab; per school "❌ Arcadia", "✅ [University](web version)", "✅ Wayzata
  ([A](…), [(no name)](…))"), edited whenever a school publishes; two days before the due date, a reply to it pinging the
  captains role of each school still missing (no embed), edited as schools publish and deleted when none are left
  (evening cron, 6 PM PT; `refresh_ping` on publishing or making a packet official). Channels quiet for a month get a warning, and are deleted
  a month later unless someone posted; after a season's last date every channel is warned and deleted a month on.
* Errors (500s) go to the admin channel, pinging the admin captain (the same one at most every 10 minutes).
* On the site: unlinked people get the server's invite next to the tutorial button; Settings shows your Discord name
  (or Join) and resets your login token (`POST /api/me/code`; this browser keeps working). Captains add one student at
  a time on the People tab (username, initials, grade); making someone a captain takes no Discord name. The People tab's
  join-code button is "Reset join code". The web version's top row has the packet's own link (Open packet) and the
  account at the right.

## Generate (`#/gen`, not linked from the tabs)

Practice packets from an outside public question bank (a GitHub repository whose owner allows this and asks for no
attribution: the site never names or links it). Kept apart from Roundshare: its questions never enter the editor or a
Roundshare packet. `backend/roundshare/gen.py` (the bank, filters, generating), `genapi.py` (routes `/api/gen/...`,
imported at the end of api.py), `js/gen.js`; migration 0012.
* The bank: the repository's CSV files fetched into `gen/bank.sqlite` on the Volume (`gen.sync`, nightly and on first
  use; queried with sqlite3, no Turso reads), with each question's round stage (the bank's own rule: RR, early/mid/late
  DE, other), style and difficulty. Visual bonus pictures are fetched when needed and kept as PNG (`gen/img`).
* Generating: pairs (24 by default), TU/B/VB, the six categories (each on its own line, on by default; when on, its
  subcategories), filters (sets, whose box also takes whole banks, listed first: a question of any chosen bank or set;
  level, round stage, style) and the people it is for (listed your school's
  captains, your school, other schools' captains, everyone else: `gen.peopleOptions`), each with "Unread only" (their read
  list is left out). Categories always come in random order, balanced (each once per round of categories). A toss-up
  takes its own bonus from the same round when it can. The packet's questions go on everyone's read list. The gear is
  "PDF settings". No wand icons here (the wand means AI elsewhere).
* Generate and both web versions are pages of their own (`app.bareShell`, `body.bare`): white, full width, no tabs or panel
  card; who is signed in and Sign out sit among the page's own top buttons (`panel.account`). On a web version Ctrl+P
  downloads the PDF instead of printing. Questions sit in the PDF's toss-up and bonus colored boxes. A generated
  packet's web version names who made it and whom it is shared with (no school). Its files are named like other exports
  (`util.slugify`).
* Generated packets (`gen_packets`): web version (`#/gen/read/<id>`, `reader.renderPacket`, details with set and round),
  PDF (same TeX pipeline, cached in `gen/pdf`, dropped each new season by `genapi.season_cleanup`), other exports, shared
  with anyone by the owner; deleting can take its questions off the read lists ("Mark unread"). In the web version the
  owner's Return rest on a question (`POST /api/gen/packets/{id}/unread`) removes it and every later question from the
  packet (count, web version, PDFs) and from the read lists the packet put them on, so they can come up again.
* The bank's text is made safe for LaTeX when read (`gen.texsafe`): Unicode converted, and a math span with unbalanced
  braces, a command outside `gen.SAFE_CMDS` or a stray $ prints as plain text; if a PDF still fails to compile, it is
  compiled again with all math as plain text. Identify/Order questions are read from their numbered items and answers
  like "1 and 3 only" or "3, 2, 1" (`importer.row_to_question`, with the bank's style as a hint). The bank file has a
  full-text table (`qfts`, `gen.BANK_V` 2) for the plagiarism check.
* Generated packets are visible to their owner, the people they were made for, and whom they are shared with.
* Sets can be copied as one line ("MIT 2025; Texas 2025") and pasted back (names matched loosely, unknown ones listed).
* Read lists (`gen_batches`, `gen_read_items`): additions of whole rounds of a set or question IDs (typed or a file; any
  table's first column, quotes and headers fine, only IDs the bank has are kept), for
  yourself, anyone, or (captains) the school or a group; each shows who added it and when, and can be removed whole or
  in part (by the person whose list it is, or whoever added it).

## UI rules (from the owner)

* Visible text says "category" (the code's `subject`) and "subcategory". On phones (700 px and less) the card shows the
  category and subcategory as dropdowns, Identify/Order/Visual as icons only, and no ANSWER/ACCEPT/REJECT labels (their
  boxes' placeholders, in capitals, hidden once they have content).

* Theme colors #674ea7 (purple) and #0b5394 (blue); Bricolage Grotesque and JetBrains Mono; rounded
  corners and pills; no gradients, glass or decorative animation (a loading spinner, the pulse of a running check and the red
  shake of a refused button are fine). Links are never underlined; external links carry the up-right arrow icon.
  Names with a school read "ctimothy (University)", never with a middle dot. American English.
* **As little text as possible.** Any visible string longer than two words must be approved by the owner:
  the approved strings are listed below. Ask the owner in chat before shipping a new one (there is no
  pending list), then add it below once approved.
* Dialogs close with Escape or a click on the backdrop (`dialog()` in dom.js); an open menu closes first. A popover's own
  button closes it again. A window with work in progress (`data-sticky`) closes only with its own buttons; a window with
  unsaved changes (`d.guard`, e.g. sharing) refuses the first Escape or outside click by shaking its confirm button and
  showing "Unsaved changes".
* Messages are popups in the middle of the window (`message()`/`toast()` in dom.js), never lines at the bottom: good
  news closes itself, errors stay and say what to do (`fail(e, {fix})`): the admin's Discord (admin setting
  `admin_discord`, also filled into the tutorial's `<b data-admin-discord>`) for server errors, the external-AI route for AI errors, and the error code (`ref`, also
  printed with the request in the Modal logs as `ERR <ref> ...`).
* Tooltips: every `title` becomes `data-tip` as soon as it reaches the page (a MutationObserver in dom.js) and shows as
  a small ink pill, never the browser's own; only the innermost one shows. A tooltip says more than the
  label or isn't there (`btn`, `seg` and `toggle` drop a title equal to the label; never a tooltip that repeats text on the
  page, e.g., none on the web version's ANSWER button; the Discord icon's is "Discord"); a count's tooltip names it ("39 suggestions").
  A wide element's tip (a full-width row or button) is centered over its content, not over the element.
* Dropdowns on new screens are `dom.dropdown` (the pickers' list, with the choice in the box), not `<select>`; the preset
  dropdowns use it too. Picker lists keep their scrollbar inside the rounded corners.
* AI at work shows a pulsing purple dot (`span.pulse`); the spinner is for everything else. Hints (`hint()`) are off for
  the admin and on read-only screens (`hints.off`).
* Refused input: the button shakes red and the fields at fault get a red outline (`shake(button, fields)`).
* AI: every check records its model and reasoning (shown behind a button); the check also suggests an answer.
  A question's ⋯ menu, the export window and the import window copy the site's own prompt (`/api/prompt`)
  for use in any AI chat; the import box accepts that chat's JSON reply.
* Every button with an async action turns purple with a spinner and blocks the page until it finishes
  (`busy()` in `js/dom.js`); refused client-side input shakes the button red (`shake()`). Only windows open before the
  running job are frozen (`dialog.frozen`); a window the job opened (a confirmation) keeps taking clicks. An unexpected
  server error still answers with CORS headers (the timing middleware), so the page never mistakes it for being offline.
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

* Things that go somewhere are real links (`a[href]`), so Ctrl- and middle-click work; Shift-click opens a new tab (app.js).
* Nothing runs off the side of the screen, at any width: long names wrap; a button group (`.seg`) or table wider than its box
  scrolls sideways inside it; nothing is silently cut off. Check new screens and windows at 360 px.

### Approved strings (former spec §14)

`Report errors to … on Discord` (PDF) · `Probability of interrupting incorrectly due to atypical question wording` ·
`Estimated round` · `{username} edited this question after you opened it` · `{username} deleted this question` ·
`Will not be shown again` · `The old code stops working` · `AI budget resets at midnight` · `Wait {n}s` ·
`Not available for visual bonuses` · `Packet review` · `{n} reviews per day` · `Reviews resume at midnight` ·
`Storage almost full` · `Save first` · `Export first?` · `Unpublish to allow editing?` · `Paste questions (any format)` ·
`Search` · `Invalid packet order` · `No questions yet` · `Code not recognized` · `Wrap chemical formula in \ce` ·
`Add pronunciation guide` · `Number of items doesn't match question text` · `Answers use capitals` ·
`Write units in words` · `Unsupported character removed` · `Couldn't parse` · `Daily tokens per student` ·
`Daily tokens site-wide` · `Copy CSV row` · `Moved to {packet}` · `Set as default` · `Reset to default` ·
`Remove from school` · `Captain reviews used` · `Save before checking` · `Not available in demo mode` · `Copy plain TeX` ·
`Copy fancy TeX` · `Go through all AI suggestions` · `Override AI result?` · `Answer appears in question` ·
`Write as Identify` · `Write as Order` · `Remove question number` · `Move to Dump` · `Insert at start` ·
`Delete blank questions` · `Move to end` · `New packet` · `Custom instructions` ·
`No questions match` · `Download original` · `Typos, formatting` · `Existing packet` ·
`Create packet per round (AI)` · `Differing format?` · `AI will parse` · `Will parse automatically` ·
`AI feedback, customizable` · `Will copy verbatim` · `Apply (without asking)` · `AI Options` · `PDF or other file?` · `Copy prompt` ·
`Copy prompt to parse using external AI` · `End questions with proper punctuation` ·
`Doesn't seem to follow website format (AI parsing needed)` · `Automatically reorder questions` · `Discard inputs` ·
`Answer text (if autocapitalization fails)` · `Download original packet` · `Accept all like this` · `Edit access shared with you` ·
`Show Discord usernames of captains` · `Show in color` · `Show question IDs` · `Show date published` · `Show packet difficulty` ·
`Show packet tags` · `Missing read guide` · `Try Gemma` · `Remove unc(s)` · `{n} suggestions` (and other counts with their noun) · `Leave anytime` · `Key disputed` · `Unused questions` ·
`Skip AI parsing?` · `Finding AI` · `Generating` · `Parsing response` · `{n} retries left` · `Error code {code}` · `DM {discord} on Discord` ·
`Use external AI instead:` · `Then paste reply (with Skip AI parsing: Yes)` ·
`Copied prompt with {n} AI customizations ({a} suggest, {b} apply, {c} off)` · `Paste to your favorite AI (add or upload raw questions)` ·
`Edit answer text (if autocapitalization fails)` · `Clear AI output` · `Rate neg-bait` · `Transfer ownership` · `Transfer {packet} to {school}?` ·
`Make TU{n} {subject}` · `Make B{n} {subject}` · `Add bonus` · `Add toss-up` · `Ignore` · `Ignore in this packet` ·
`Discard inputs and reset settings` · `Select all (Ctrl+A)` · `Add packet` · `Same layout` · AI option tooltips: `Change question type (e.g., SA → Identify)` ·
`Fix spelling, grammar, LaTeX, and house style` · `Reword for reading aloud` · `Remove clues that give answer away` · `Reword to reduce neg-bait` ·
`Add or fix pronunciation guides` · `Rewrite broken or ambiguous questions` · `Add correct alternatives and common wrong answers` ·
`Shuffle choices so answer isn't predictable` · `Change values of numerical choices` · `Fix wrong or missing answers` · `Add or fix moderator notes` ·
`Set aside unsalvageable questions` · `Estimate packet/question difficulty` · `Copy AI prompt` · `Reset question?` · `Delete permanently?` ·
`Still loading` · `Prompt ({time})` · `Put fractions in math mode` · `Empty read guide` · `Lowercase start` · `Saved to this device` ·
`Replace blanks` · `Shuffle again` · `{verdict} (Overridden)` · `Existing person` · `New person` · `Unsaved changes` (leave window) · `{n} blank` · `Copy CSV rows` · `Move to` ·
`{n} written/{m} total` · `Questions (written/total)` · `Show subcategories` · `Hide authors` · `Author usernames` ·
`Author initials` · `Invalid initials` · `Check gap` · `Captain reviews` · `{n} advanced AI calls left today` ·
`New school year` · `Complete pairs with blank questions` · `Fill gaps with blank pairs` · `Created {n}` · `Removed {n}` ·
`Most recently viewed by you` · `Most recently edited by you` · `Most recently edited` · `This week` · `This month` ·
`This year` · `{n} empty questions` · `3–10 lowercase letters` (username tooltip) · `Groups ({n})` · `Import feedback` ·
`Please allow microphone` · `Single question?` · `Download?` · `Web version` · `Copy link` · `Return rest` · `PDF settings` · `Plagiarism check` · `Search Google` · `Remove filter` · `({n} questions hidden)` · `Replace blanks` · `Split up` · `{n} unreleased` · `Cannot publish because of:` · `Publishing to captains only` · `More conflicts arose` · `Save my changes` · `Discard my changes` · `Server's version` · `My version` · `{username} made edits first` · `Created channel` · `Reset join code` · `Detect style/formatting errors` · `Replace blanks when importing/moving questions` · `Split up question pairs if needed when importing/moving questions` · `Set difficulty` · `Name needed` · `Open packet` · `Login token` · `Created {n} blanks` · `Removed {n} blanks` · `{n} retries left` (`1 retry left`) · `Feed to AI` · `New question` (voice mode) · `Do you want your browser's default find menu?` · `Yes, and never show this again` · `Move to end` · `Delete question` · `Clear question` · `Ignore feedback`. Style: no articles, "e.g.,", Oxford commas.

## Working on it

* Local: `python share/backend/dev.py` (SQLite, prints a dev admin code; `ROUNDSHARE_FAKE_AI=1` for canned
  AI) and serve the repo root; open `/share/?api=http://localhost:8787`.
* Tests: `python -m pytest -q share/backend/tests` (PDF tests run in CI inside the TeX image).
* Schema changes: add `roundshare/migrations/000N_name.sql`; CI applies it after deploying.
* Commands for the owner are in `docs/Commands.md` (PowerShell).
