# Science Bowl Roundshare: Website Specification

This document specifies how the roundshare website stores, edits, checks, imports and exports Science Bowl questions. It is the reference for building the site. Where it disagrees with `Prompt.md`, this document wins.

Companion files:

| File | What it is |
|---|---|
| `AIPrompts.md` | Every AI instruction: the question check, paste parsing, classification (Decisions API) and packet review, with samples. The backend loads it at deploy time. It carries its own condensed house style. |
| `ScienceBowl.py` | CSV ⇄ TeX converter, imported by the backend (§10.6). |
| `ScienceBowl.cls` | LaTeX class that typesets packets (§10.7). |
| `Subcategories.json` | The subcategory list for each subject (§3.4). |

Contents:

1. [Architecture](#1-architecture)
2. [People, codes and permissions](#2-people-codes-and-permissions)
3. [Questions](#3-questions)
4. [House style for question text](#4-house-style-for-question-text)
5. [The editor](#5-the-editor)
6. [Packets](#6-packets)
7. [Search and leaderboard](#7-search-and-leaderboard)
8. [Import](#8-import)
9. [AI question check](#9-ai-question-check)
10. [Export](#10-export)
11. [Images](#11-images)
12. [Admin dashboard](#12-admin-dashboard)
13. [Database schema](#13-database-schema)
14. [Approved UI text](#14-approved-ui-text)
15. [Appendix: complete CSV and TeX example](#15-appendix-complete-csv-and-tex-example)

---

## 1. Architecture

```
 Browser (GitHub Pages, /share/ — static HTML/CSS/JS, KaTeX + mhchem, Font Awesome Free)
    │  every request carries the person's 10-character code
    ▼
 Modal (Python web endpoints)  ── SQL ──▶  Turso (libSQL): all text data
    │   │
    │   ├── Modal Volume: images (§11) and cached PDFs (§10.5)
    │   ├── TeX Live in the Modal image: ScienceBowl.py + ScienceBowl.cls → PDF
    │   └── HTTPS ──▶  Google AI Studio: Gemma 4 31B (check, paste parsing), Gemini Decision 1
    │                  (classification), Gemini 4 Hydrogen (packet review); Groq: fallback for check and parsing
```

* **Nothing is public.** Every page except the sign-in box requires a valid code. Endpoints check the code on every request. Images and PDFs live on a Modal Volume, which only the backend can read, and are served only through authenticated endpoints.
* **Free AI tiers and privacy.** Google may use content sent on its free tier to improve its products, so questions sent for checks may be seen by Google. That is acceptable for practice questions; nothing else (names, codes, Discord usernames) is ever sent to an AI model.
* **No autosave and no realtime editing.** Changes stay in the browser until the person clicks Save (§5.6).
* **Free tiers only.** The numbers below were current in December 2026. Re-check every one before building and record the live values in the admin dashboard's configuration.

| Service | Free allowance (Dec 2026) | Expected use |
|---|---|---|
| Turso | 5 GB storage, 500 M rows read/month, 10 M rows written/month | Text only; tiny. |
| Modal | $30 of compute credit per month once a card is on file ($5 without). Set the workspace budget to $30. Volumes are billed at about $0.09 per GiB per month, from the same credit. | A PDF compile takes a few CPU-seconds, so thousands per month fit. A few GB of images and PDFs costs pennies. |
| Google AI Studio (Gemini API) | Per project: `gemma-4-31b-it` 30 requests/minute, 16,000 input tokens/minute, 14,400/day; `gemini-decision-1` 200 requests/minute, 50,000 tokens/minute, 10,000/day; `gemini-4-hydrogen` 5 requests/minute, 250,000 tokens/minute, 20/day. Daily limits reset at midnight Pacific. | See §9.4. |
| Groq (fallback) | Per model: 30 requests/minute, 1,000/day, 8,000 tokens/minute, 200,000 tokens/day. Groq has announced that from **14 December 2026** free models drop to **10 requests/minute and 100 requests/day each**. | Only when Gemma is saturated. |

### 1.1 Repository layout and deployment

The site lives inside a larger GitHub repository that also hosts other projects:

```
share/
├── index.html, *.css, *.js, fonts/, fontawesome/   ← static site, served by GitHub Pages at /share/
├── backend/                                        ← Modal app (Python): endpoints, ScienceBowl.py, ScienceBowl.cls, schema.sql, manage.py
└── docs/                                           ← WebsiteSpecification.md, AIPrompts.md, Subcategories.json
```

* **Static site:** deployed by the existing `pages-build-deployment`; nothing else is needed.
* **Backend:** deployed by a workflow `.github/workflows/share-backend.yml` that runs `modal deploy` with the Modal token stored as repository secrets. It runs only when that project changes:

```yaml
on:
  push:
    branches: [main]
    paths:
      - 'share/backend/**'
      - 'share/docs/AIPrompts.md'
      - 'share/docs/Subcategories.json'
      - 'share/docs/WebsiteSpecification.md'
  workflow_dispatch:
```

  Future projects get their own workflows with their own `paths`. A subdomain is not needed.
* **Prompts:** at deploy time the backend bundles `AIPrompts.md`, assembles the prompts as its top table describes, and replaces `{{SUBCATEGORY_CHOICES}}` with one `"Subject: Subcategory"` string per entry of `Subcategories.json` (e.g. `"Energy: Computing"`). `Subcategories.json` stays its own file so the owner can edit it directly. Editing either file and pushing redeploys. The prompts' house style is a condensed copy of §4; if §4 changes, update `AIPrompts.md` by hand.
* **Browser storage:** every `localStorage` key starts with `share.` (e.g. `share.code`), because all projects on the same domain share one `localStorage`.


### 1.2 Staying free, and safe to redeploy

* **Never paid.** Turso, Google AI Studio and Groq need no card, and none is added; their free tiers stop at the limit instead of billing. Modal needs a card on file to unlock the $30 monthly credit (without one it gives $5), so its **workspace budget is set to $30** in Modal's usage settings, which stops workloads rather than billing past it. On top of that, the backend tracks each allowance (Turso rows read and written this month, Turso storage, Modal credit used this month including Volume storage, each AI model's limits) and **refuses operations that would exceed it** instead of going over: AI checks, PDF compiles, image uploads or writes are disabled with an icon and tooltip until the allowance resets. Each guard trips at 95% of the allowance, so a burst cannot overshoot. The thresholds are admin settings.
* **Storage banner.** The admin sets how much Volume storage the Modal credit should cover (default 20 GiB, about $1.80 a month at December 2026 prices, leaving the rest of the $30 for compute). At 80% a banner `Storage almost full` appears at the top of every captain's page; at 100% uploads and new PDF caching stop (cached PDFs are still served, and uncached ones compile without being stored).
* **Failed deploys.** `modal deploy` only replaces the running app when the new version builds and starts, so a failed deploy leaves the previous version serving. The CI workflow runs the backend's tests (including a CSV ⇄ TeX round trip and a one-packet PDF compile) before deploying, and stops on failure.
* **Idempotent setup.** The setup script can be run any number of times. It detects existing resources and leaves them alone: it never recreates or wipes the Turso database, never overwrites an existing secret or setting, and never regenerates the admin code or pepper. Schema changes run as numbered migrations recorded in a `migrations` table, each inside a transaction. Destructive actions (resetting the database, rotating the pepper, which voids every code) are separate commands that require typing the database name to confirm.
* **Admin code reset.** A command-line command (`modal run manage.py::reset_admin_code`) prints a new admin code and changes nothing else.
* **Backups.** Deletions are permanent by design, so a nightly job writes a SQL dump of the database to the Volume and keeps the last 7. This protects against bugs and bad migrations; restoring is a documented command-line procedure.

---

## 2. People, codes and permissions

### 2.1 Codes

* Everyone signs in with a **code**: exactly 10 characters from `A–Z a–z 0–9`, generated by a cryptographic RNG and shown **once** when created, with the note `Will not be shown again`. A wrong code shows `Code not recognized`. The database stores only `SHA-256(pepper + code)`. The pepper is a Modal secret.
* The browser keeps the code in `localStorage` and sends it as `Authorization: Bearer <code>`. A sign-out button clears it.
* Failed sign-ins are throttled per IP (for example 10 failures per 10 minutes).
* Codes stay valid indefinitely, until regenerated or the person is deleted.
* **Admin code.** Generated the first time the setup script initializes the database, and printed once. It is separate from any person's code. Whoever signs in with it sees only the admin dashboard (§12). It can be rotated from the dashboard, which prints the new code once.
* **Lost codes.** A captain regenerates a student's code, and the admin regenerates a captain's code, after the confirmation `The old code stops working`. Regenerating voids the old code at once.

### 2.2 People

* Each person belongs to **at most one school** and is either a **captain** or a **student**. "Students" below includes captains. A school can have any number of captains, including none.
* **Grade:** `6`–`12`, set by whoever adds the person (optional), or `unc` for people past high school (§2.4).
* **Username:** 3–10 lowercase letters (`^[a-z]{3,10}$`), unique site-wide. It is the only name shown anywhere: author, contributors, leaderboard. Real names are not stored.
* **Captains** must have a Discord username, checked against Discord's username rules: 2–32 characters, lowercase letters, digits, `_` and `.`. It is shown next to packets their school publishes and, by default, printed on the PDF (§10.4), so readers know whom to message about problems. There is no reporting feature and no inbox.

### 2.3 What each role can do

| Action | Student | Captain (own school) | Admin |
|---|---|---|---|
| Create schools; create, rename, delete captains; regenerate captain codes | | | ✓ |
| Add students to own school; regenerate their codes; set grades; rename them; remove them from the school (one at a time, or all `unc` at once); delete them; promote a student to captain | | ✓ | ✓ |
| Deactivate and reactivate schools; move a person into a school | | | ✓ |
| Create a packet (owned by own school) | | ✓ | |
| Rename, set level and difficulty (and whether it is printed), delete a packet of own school | | ✓ | |
| Duplicate a packet of own school **as a template** (§6.4) | | ✓ | |
| Request a packet review of a packet they can edit (§9.5) | | ✓ | |
| Grant or revoke edit access to a packet (to schools or people) | | ✓ | |
| Publish or unpublish, and choose or change the audience (also while published) | | ✓ | |
| Create tags; tag and untag own school's packets | | ✓ | |
| Edit questions in a packet: write, delete, reorder, move between packets | if own school or granted | ✓ | |
| Run the AI check | ✓ | ✓ | |
| Import (CSV, TeX, pasted text) into an editable packet | ✓ | ✓ | |
| Export (CSV, TeX, PDF; one or many) | packets they can edit or see published | same | |
| View published packets | if in the audience | same | |
| Search | published + editable questions | same | |
| Leaderboard | ✓ | ✓ | |
| Set own export defaults (logo, top text, font, …) | ✓ | ✓ | |

* **Edit access** for a packet is: its own school's members, plus every person and every member of every school it was granted to. Packets of a deactivated school are **community packets**: everyone can edit them (§2.4). A grant is edit-only: grantees cannot publish, tag, rename, delete or grant.
* **Moving a question** needs edit access to both packets.
* **Deleting** a packet or a question first offers a one-click export (CSV or TeX) of what is about to be deleted, under `Export first?`, then asks for confirmation. If everything selected is empty (e.g. untouched preloaded questions), the export offer is skipped. Deletion cannot be undone.
* A **published packet is archived**: nobody can edit its content. Its captains can still change the audience. They can unpublish it (confirmation `Unpublish to allow editing?`) to allow editing again, and republish later.

### 2.4 Lifecycle of people and schools

Everything here is reversible except deleting a person.

* **Season rollover.** At the start of each season (July 1, 00:00 Pacific; §6.5) a job adds one to every grade: `12` becomes `unc`, and `unc` stays `unc`. It records the season it last ran, so it never runs twice. People are not removed from their school by this.
* **Removing from a school.** A captain can remove a person from their school, one at a time or, with one button, every `unc` member at once. A removed person becomes a **free-floating** student (a removed captain loses the captain role): they keep their code, username, questions and leaderboard history, can still be granted edit access to packets as a person, and no longer get access through the school. The admin can move any free-floating person into a school.
* **Deleting a person.** Their code stops working, and they disappear from every list of people (sharing pickers, audience pickers, leaderboard, rosters). Questions they authored or contributed to keep showing their username. The username stays reserved.
* **Renaming.** Captains (for their school) and the admin can change a username. Authors and contributors are stored by id, so the new name shows everywhere at once. Already compiled or exported PDFs keep the old name; nothing is recompiled.
* **Deactivating a school.** The admin can deactivate a school that has no members. It disappears from pickers and lists. Its published packets stay published and keep showing the school's name. Its unpublished packets become community packets that every signed-in person can edit; only the admin can rename, delete, publish or unpublish them while the school is inactive. Reactivating the school (admin) restores everything as it was.

---

## 3. Questions

A **question** is one TOSS-UP or one BONUS. Questions are stored individually and ordered within a packet. Pairing happens only at export (§6.3).

### 3.1 Kinds

The database distinguishes five kinds. Each maps to a CSV `format` (§10.2):

| Kind | Editor | Stored `options` | Stored `answer` | CSV format |
|---|---|---|---|---|
| `SA` Short Answer | stem + answer box | `[]` | the answer text | Short Answer |
| `MC` Multiple Choice | stem + four boxes W X Y Z + a correct-choice radio | exactly 4 strings | `W`, `X`, `Y` or `Z` | Multiple Choice |
| `IDENTIFY` ("identify all of the following …") | stem + item boxes (add/remove) + a tick per item | ≥ 2 strings | ticked item numbers ascending, e.g. `13`; `NONE`; `ALL` | Short Answer |
| `ORDER` ("order the following …") | stem + item boxes + a drag-to-order answer strip | ≥ 2 strings | item numbers in order, e.g. `231` | Short Answer |
| `VISUAL` (bonuses only) | image (any shape) + lead-in stem + parts A, B, C…, each one of the four kinds above | `[]` | `""` | Short Answer + `image` |

Item and part counts are unlimited. `IDENTIFY`/`ORDER` answers use digits, so the exporter warns above 9 items, because the CSV list-answer convention is one digit per item.

### 3.2 The question object

The same JSON shape is used by the API, the editor, the import staging table and the AI prompts (`AIPrompts.md`):

```json
{
  "id": "k3m9x2qa",
  "type": "TOSS-UP",
  "subject": "Chemistry",
  "subcategory": "Periodic trends",
  "kind": "MC",
  "stem": "Which of the following species will have the largest radius?",
  "options": ["$\\ce{Mg^2+}$", "$\\ce{Na+}$", "$\\ce{F-}$", "$\\ce{O^2-}$"],
  "answer": "Z",
  "answer_text": "",
  "accept": [],
  "reject": [],
  "notes": "",
  "image": null,
  "parts": []
}
```

| Field | Rules |
|---|---|
| `id` | 8 characters `[a-z0-9]`, random, permanent. It becomes the CSV `id`. |
| `type` | `TOSS-UP` or `BONUS`. A `VISUAL` question is always `BONUS`. |
| `subject` | One of `Biology`, `Chemistry`, `Earth and Space`, `Physics`, `Mathematics`, `Energy`, or any text the person types. |
| `subcategory` | Free text. The editor suggests entries from `Subcategories.json` for the subject. |
| `stem` | The question text (house style, §4). For `IDENTIFY`/`ORDER`, the stem does not include the items. |
| `options` | See §3.1. Each option has no label (`W)`, `1)`), no trailing period, and a capital first letter. |
| `answer` | See §3.1. |
| `answer_text` | `MC` only: an optional override of the exported answer text. By default export writes `L) ` + the chosen option in capitals, leaving math and `\ce{}` unchanged. Fill this field only when that would be wrong, e.g. `rRNA` would become `RRNA`. Cleared when the chosen option's text changes. |
| `accept`, `reject` | Lists of strings, written in capitals by house style. |
| `notes` | Moderator-only instructions in sentence case, e.g. `Read slowly and carefully.` |
| `image` | `VISUAL` only: the image id (§11). |
| `parts` | `VISUAL` only: `[{label, kind, stem, options, answer, answer_text, accept, reject}]`. `label` is `A`, `B`, `C`… in order and is renumbered automatically. `kind` is `SA`, `MC`, `IDENTIFY` or `ORDER`. |

### 3.3 Author, contributors, time

* A question created empty (by packet preloading, §6.1, or the add button) has **no author** until someone first saves real content into it (a non-empty stem, options or answer). That person becomes the **author**, and that moment is `first_edited_at`, which the leaderboard uses (§7.2).
* A question created by **import** is authored by the importer at import time.
* Anyone else who later saves a change to the question (any field, including subject or subcategory) is added to **contributors** (once each). Opening and saving without changing anything does not count: the server compares the saved content with the stored content and ignores no-op saves (no version change, no contributor).
* Captains can change a question's author to any member of the owning school or a granted school.

### 3.4 Subcategories

`Subcategories.json` maps each of the six subjects to a list of subcategory names:

```json
{"Mathematics": ["Algebra", "Geometry", "…"], "Physics": ["Mechanics", "…"], "Chemistry": ["…"], "Biology": ["…"], "Earth and Space": ["…"], "Energy": ["Energy", "Materials", "Computing", "Biology", "Chemistry", "Physics"]}
```

It feeds the classification request (`AIPrompts.md` §3, via `{{SUBCATEGORY_CHOICES}}`). The editor offers its entries as suggestions but always accepts typed text. Questions keep their subcategory text if the file later changes.

---

## 4. House style for question text

These rules describe what a finished question looks like. They are applied or checked in three places:
* the **local checks** (§5.7): instant, in the browser, shown as small pills, most with one-click fixes;
* the **paste-parsing prompt** (`AIPrompts.md` §2), which applies them when converting raw text;
* the **AI question check** (`AIPrompts.md` §1), which reports violations.

Both prompts carry a condensed version of these rules in `AIPrompts.md`; keep the two in step.

### 4.1 Wording

* Imported questions are kept **verbatim**. Do not rewrite, paraphrase, shorten, simplify or improve them, even if the wording is odd or joking. The only allowed changes are:
  * punctuation (add a missing `?`, turn a colon before a list into a period, add hyphens like `U-shaped`);
  * obvious misspellings (`parantheses` → `parentheses`);
  * capitalization (a capital first letter on each choice and list item);
  * pronunciation guides (§4.5);
  * the notation of §4.4 and the characters of §4.6.
* Text that is not a question (packet headers, editors' notes) is never stored as a question.
* The stem of a list question does not contain its items, and an MC stem does not contain its choices. Choices and items have no label (`W)`, `1)`).

### 4.2 List questions (`IDENTIFY`, `ORDER`)

* The stem states **how many items** there are, **as a word**: "Identify all of the following **three** …", "Order the following **four** …". Other numbers in the stem stay as written ("What 2 planets …").
* Items: capital first letter (unless it must be lowercase, like `mRNA`, `pH`, or math), no trailing period.

### 4.3 Answers

* Short answers, accepts and rejects are in **capitals**, except math (`$x - 20$`, `$sp^2$`), `\ce{}` formulas (`$\ce{NaCl}$`) and terms that keep their case (`rRNA`, `IgG`, `pH`). A pronunciation guide is allowed in an answer: `CHITIN (read: KAI-TIN)`.
* An optional part stays in parentheses: `(SALIVARY) AMYLASE`. An order-free answer keeps its remark: `VENUS AND URANUS (IN ANY ORDER)`.
* Multiple choice answers are just the letter (`W`–`Z`). Export writes `Z) STRIKE-SLIP` (§3.2 `answer_text`).
* `IDENTIFY` answers: the selected item numbers in increasing order with no separators (`13`), or `NONE` or `ALL`. `ORDER` answers: the item numbers in order (`231`). For example, `2, 3, 1` → `231`, `1 AND 3` → `13`, `3 ONLY` → `3`, `NONE OF THEM` → `NONE`.
* Accept and reject are lists of alternatives (`DO NOT ACCEPT` means reject). Moderator instructions that are neither, like "Read slowly and carefully", go in notes, written in sentence case.

### 4.4 Notation

* **Math** goes inside single dollar signs: `$x^2 - 17x + 23 = 0$`. Never `$$…$$`, `\(…\)` or `\[…\]`.
* **Bare numbers** are plain text (`83`, `0.2`, `-1`, `10,000`, `27%`).
* **Single letters used as variables, points, constants or sets are math**: `$x$`, `$q$`, point `$A$`, the `$x$`-axis, triangle `$ABC$`, `$AB = 2$`. Letters that are labels are not math: `Figure A`, `vitamin C`, `p-type`, `s orbital`, `R-group`, `X-ray`.
* Math spoken in words stays words: "4 pi times the permittivity of free space". Its single-letter variables still go in `$`: "`$f$` of `$x$` equals `$x$` squared".

| Meaning | Write |
|---|---|
| fraction / mixed number | `$\frac{3}{16}$`, `$1\frac{1}{2}$` |
| scientific notation | `$6.0 \times 10^{23}$` |
| power, polynomial | `$4t^2 + 12t - 36$`, `$3^{1000}$` |
| root | `$4\sqrt{2}$` |
| unit vectors | `$3\hat{\imath} + 5\hat{\jmath}$`, `$8\hat{k}$` |
| Greek, degrees | `$\Delta H^\circ$`, `$\theta(t)$`, `$\angle CAD = 53^\circ$` |
| functions | `$\log 3$`, `$\ln|x+3| + C$`, `$\sin(x)$`, `$2\operatorname{cis}\left(\frac{\pi}{4}\right)$` |
| combinations | `$\binom{48}{3}$` |
| intervals, points | `$(1, 17)$`, `$[1, 4]$`, `$(5, 3)$` |
| subscripts | `$K_c$`, `$d_{xy}$`, `$\mathrm{p}K_\mathrm{a}$` |
| electron configuration | `$1s^2$`, `$[\mathrm{Ar}]\,4s^2\,3d^6$` |
| chemistry | `$\ce{H2SO4}$`, `$\ce{Fe(CN)6^3-}$`, `$\ce{O^2-}$`, `$\ce{Fe2O3 + 3Zn -> 2Fe + 3ZnO}$`, `$\ce{A + B -> C}$` |
| money | `\$2` |

* **Chemical names** stay words (`copper(II) sulfate`). Abbreviations that are not formulas stay plain (`NBS`, `DMSO`, `EDTA`, `ATP`, `SN2`).
* **Units are written in words**: `4 meters per second squared`, `a 100 liter container`, `500 milliliters`, `0.8 atmospheres`, `1 molar`, `1000 kelvin`, `70 degrees Celsius`, `joules per kelvin per mole`, `astronomical units`.
* **Characters:** see §4.6.

### 4.5 Pronunciation guides

* Every guide is written `(read: …)` directly after the word or expression it explains: `Io (read: eye-oh)`, `succinate (read: suck-suh-nate)`.
* Every math expression has a guide, **except**: bare numbers, single letters, scientific notation, `\ce{}` formulas, fractions, square roots, polynomials/simple powers, and expressions whose spoken form is just their symbols read left to right (`$\log 3 = 0.5$`, `$(1, 2)$`, `$t = 8$`).

| Expression | Guide |
|---|---|
| `$f(x)$` | `(read: f of x)` |
| `$f(1) = 2$` | `(read: f of 1 equals 2)` |
| `$(1, 17)$` as an interval | `(read: the open interval from 1 to 17)` |
| `$f'(x) > 0$` | `(read: f prime of x is greater than 0)` |
| `$y = |x-3|$` | `(read: the absolute value of the quantity open parenthesis x minus 3 close parenthesis)` |
| `$3\hat{\imath} - 2\hat{\jmath}$` | `(read: 3 i hat minus 2 j hat)` |
| `$12\sin^3(x) - 34\sin(x)$` | `(read: 12 sine cubed of x minus 34 sine of x)` |
| `$\Delta H^\circ = -144$` | `(read: delta H naught equals negative 144)` |
| `$\frac{x^3}{3!}$` | `(read: x cubed over 3 factorial)` |
| `$\ln(2) = 0.693$` | `(read: natural log of 2 equals 0.693)` |
| `$K_c$` | `(read: K c)` |

### 4.6 Characters

Question text is plain text. Every character must be printable by pdfLaTeX:

* **Allowed:** printable ASCII, TAB (only at the start of a visual-bonus sub-line), newline, and accented Latin letters (U+00C0–U+017F, e.g. `é ñ ö`).
* **Converted automatically** on paste and on save:

| Character | Becomes |
|---|---|
| `“ ” ‘ ’` | `" " ' '` |
| `–` (en dash) | `-` |
| `—` (em dash) | `--` |
| `…` | `...` |
| non-breaking space | a normal space |
| `×` | `$\times$` |
| `±` | `$\pm$` |
| `≤` | `$\le$` |
| `≥` | `$\ge$` |
| `≠` | `$\ne$` |
| `→` | `$\rightarrow$` |
| `°` | `$^\circ$` |
| `²` | `$^2$` |
| `³` | `$^3$` |
| `√` | `$\sqrt{}$` |
| Greek letters | `$\alpha$` … `$\Omega$` |

  Inside an existing `$…$`, the conversions drop the added `$`.
* **Removed:** everything else (zero-width characters, emoji, other symbols). Each removal shows the `Unsupported character removed` pill (§5.7).

---

## 5. The editor

General look: follow the main site's style (theme colours `#674ea7` purple and `#0b5394` blue, same favicon). Use rounded corners and pills, with no gradients, glass or animation, and as little text as possible. Every control is a **Font Awesome Free** icon (self-hosted) or a pill whose meaning is clear from where it sits, with an icon tooltip naming it. The approved strings longer than two words are in §14. Any new one must be submitted for approval (see `Prompt.md`). Icons named below are suggestions, e.g. `fa-floppy-disk`.

### 5.1 Screens

| Screen | Contents |
|---|---|
| Sign-in | One code box. Enter submits. |
| Packets | A shelf of packet cards in tabs: own school, shared with me, published (published grouped by season, newest first). A card shows name, level pill, difficulty pill, tags, question count, school, and a lock if published. Checkboxes on cards drive bulk export. Captains get a ➕ card. |
| Packet editor | Left: the **question rail**. Centre: the **question card** being edited. Top bar: packet name, level, difficulty, tags (captains), share/publish (captains), export, Save. |
| Search | One search bar (placeholder `Search`) with an ⓘ that opens the list of search keys (§7.1), and key chips. Results are question cards: editable if the person has access, otherwise read-only. |
| Leaderboard | A table of usernames × subjects with week / month / year toggles (§7.2). |
| Settings | Export defaults (§10.4) and the **Lint** toggle (§5.7). |
| Admin | §12. |

### 5.2 Question rail

A vertical list, one row per question in packet order. Each row shows:
* a **type pill**: `TU` in purple or `B` in blue;
* the derived **number** (§6.3);
* a **subject dot**, one colour per subject (six fixed colours; custom subjects grey);
* the first few words of the stem (or a dashed outline if empty);
* a **check badge**: ✓ green (Verified), ! amber (Minor), !! red (Major), hollow circle (unchecked or stale);
* an "edited, unsaved" dot.

Rows reorder by drag and drop. Dragging a row onto another packet in a "move to" drawer moves it there. The rail's footer has **+ TU** and **+ B** buttons and an "add pair" button. Pairing warnings (§6.3) appear as thin amber lines between the offending rows.

### 5.3 Question card

```
┌───────────────────────────────────────────────────────────────┐
│ [TU|B]  [Bio Chem ESS Phys Math Energy ✎]  [subcategory ▾]    │  ← type toggle, subject pills (✎ = type a custom one)
│ [SA  MC  ☰ Identify  ⇅ Order  🖼 Visual]                      │  ← kind segmented control (Visual only for B)
│ ┌───────────────────────────────────────────────────────────┐ │
│ │ stem text area                       [toolbar: $ ⚗ ⅟ √ xⁿ  │ │
│ │                                       ×10ⁿ î ĵ k̂ ° π Δ 🔊]  │ │
│ └───────────────────────────────────────────────────────────┘ │
│  kind-specific area (§5.4)                                      │
│  ANSWER [ ............ ]   + accept chips   − reject chips  📝 │
│  lint pills ·· ·· ··                     [👁 preview] [✨ check] │
│  AI result (§9.3)                                               │
└───────────────────────────────────────────────────────────────┘
```

* Switching kind keeps the stem. Options carry over between `MC`, `IDENTIFY` and `ORDER` where possible. Nothing is discarded until Save.
* **📝 Notes:** a small icon that opens a single-line notes field. The icon fills when notes exist.
* **Neg bait and difficulty** (after a check, §9.1) sit at the card's corner: the neg-bait value as a bare number (`0.35`, toss-ups only) with an ⓘ tooltip, and a difficulty pill with an ⓘ tooltip (texts in §14).
* **👁 Preview** toggles a rendered view of the whole card. It uses KaTeX with the mhchem extension, shows `(read: …)` in grey italics, shows `\$` as `$`, and shows list items numbered, choices lettered, and the exported answer. Preview is optional and is never required to save.

### 5.4 Kind-specific areas

* **SA:** the answer box. Accept and reject are chip inputs: Enter adds a chip, × removes it, chips can be dragged to reorder.
* **MC:** four rows labelled W, X, Y, Z, each with a text box and a radio button. The ticked radio is the answer. Under them is an **answer pill** showing the exported text (`Z) STRIKE-SLIP`); clicking it edits `answer_text` (§3.2).
* **IDENTIFY:** item rows numbered 1, 2, 3…, each with a text box and a checkbox, plus a ➕ row. Ticking none means `NONE` and ticking all means `ALL`, so the answer pill reads `NONE` or `ALL`. Items reorder by drag, and the ticks move with them.
* **ORDER:** item rows numbered 1, 2, 3… (text boxes, ➕ row, drag to change the numbering). Under them is an **answer strip**: chips showing each item's number and text, which the author drags into the required order. The answer pill shows `231`. There is also a three-digit box that stays in sync with the strip, for people who prefer typing.
* **VISUAL:** an image drop zone (any shape, §11), a lead-in stem, then part cards A, B, C… (➕ adds a part, drag reorders, labels renumber). Each part card has its own kind control (SA / MC / Identify / Order), stem, kind-specific area, answer, accept and reject.
* **Switching kind** keeps the stem and keeps whatever carries over (MC choices become list items and back; SA ↔ others keeps accept and reject). If anything would be erased (choices or items going to SA, parts or the image leaving VISUAL), a small confirmation lists what will go, with 📋 to copy it to the clipboard as text and, for an image, ⬇ to download it first. Nothing is erased without that confirmation.

### 5.5 Writing math and chemistry

* Typing `$` inserts a pair `$|$` with the cursor inside.
* Toolbar buttons insert a template at the cursor, or wrap the selection, with the cursor at the first blank:

| Button | Inserts |
|---|---|
| `$` | `$…$` |
| ⚗ | `$\ce{…}$` |
| ⅟ | `\frac{…}{}` |
| √ | `\sqrt{…}` |
| xⁿ / xₙ | `^{…}` / `_{…}` |
| ×10ⁿ | `\times 10^{…}` |
| î ĵ k̂ | `\hat{\imath}`, `\hat{\jmath}`, `\hat{k}` |
| ° π Δ θ λ | `^\circ`, `\pi`, `\Delta`, `\theta`, `\lambda` |
| 🔊 | wraps the selection: appends ` (read: …)` after it, with the cursor in the guide |

* Math and chemistry are inserted with `$` delimiters automatically when the cursor is outside math.
* **Chemistry popover:** clicking ⚗ with nothing selected opens a small box with live preview. People type naturally (`H2SO4`, `Cu^2+`, `Fe2O3 + 3Zn -> 2Fe + 3ZnO`, `<=>`) and see H₂SO₄ and so on. Enter inserts `$\ce{…}$`.
* **Shortcuts** inside math: typing `->` shows an arrow in preview (`\rightarrow`), `*` becomes `\times` after a digit, and `sqrt(` becomes `\sqrt{`.

### 5.6 Saving and conflicts

* **No autosave.** Edits mark the card and its rail row as unsaved. An "Unsaved changes" pill sits next to the Save button. Leaving the page with unsaved changes triggers the browser's leave prompt.
* **Save is disabled** until something differs from the loaded content, and becomes disabled again if the edits are undone back to it (compare canonical JSON).
* **Save** sends every changed question in the packet. Each question carries the `version` it was loaded at. The server writes it only if the stored version is unchanged, then increments the version.
* **Conflict:** if someone else saved first, that question is not written and its card shows a red pill, `{username} edited this question after you opened it`, with two buttons: **Overwrite**, which saves anyway, and **Reload**, which discards local edits. The person who saves last is responsible for merging by hand.
* **Deleted meanwhile:** if the question was deleted after it was opened, the card shows a red pill `{username} deleted this question` with **Restore** (saves the local copy back as a new question at the same place, keeping its author and contributors) and 📋 **Copy** (the local copy as TeX).
* **Access lost meanwhile** (grant revoked, packet published, removed from the school): Save is refused for those questions, and their cards show a red lock pill with 📋 **Copy** (TeX of each unsaved question) and ⬇ CSV of all unsaved questions, so no work is lost.
* **Never fail silently.** Every refused or failed operation shows a pill or dialog saying what did not happen; nothing is dropped, merged or deduplicated without showing it.
* **Keyboard shortcuts:** `Ctrl+S` saves, `Alt+↑`/`Alt+↓` moves to the previous or next question, and `Ctrl+Enter` starts the AI check. They are shown only in the buttons' tooltips.

### 5.7 Local checks (lint pills)

These run as the person types, with no network calls. Each appears as a small pill; clicking it highlights the spot and, if marked ⚡, fixes it. None of them block Save or export. Each person can turn all of them off with the **Lint** toggle in Settings. The character conversions of §4.6 are not lint and always apply. Pill texts are in §14.

| Check | Fix |
|---|---|
| Unbalanced `$` (ignoring `\$`) | |
| `$` before a digit that looks like money (`$2 to`) | ⚡ `\$` |
| A character was removed (§4.6) | |
| Chemical formula outside `\ce` (pattern like `CO2`, `H2SO4`, `Na+`) | ⚡ wrap |
| Abbreviated unit after a number (`m/s`, `kg`, `mL`, `L`, `atm`, `K`, `°C`, `J`, `N`) | ⚡ words |
| Possible bare variable: an isolated single letter other than `a`, `A`, `I` that is outside math | ⚡ `$…$` (can be dismissed) |
| Math without a guide that needs one (§4.5 heuristics: `\int`, `\sum`, `\lim`, `|`, function notation like `f(`, `\hat`, `\binom`, trig and log functions with complex arguments) | 🔊 |
| List count word missing or not matching the number of items | |
| Item or choice with a trailing period, or a lowercase first letter | ⚡ |
| Short answer, accept or reject with lowercase letters outside math | ⚡ capitalize (keeps `rRNA`-type words if the person undoes it) |
| MC: empty or duplicate choices; no choice ticked | |
| IDENTIFY/ORDER: no answer; ORDER answer missing an item | |
| VISUAL: no image; a part with no answer | |

### 5.8 Moving, copying, deleting

* Moving questions: drag rows to the move drawer, or select rows (shift-click) and use the ⇄ button with a packet picker.
* Order is stored as a fractional `position`, so a move updates one row. When a new position would fall within 10⁻⁶ of a neighbour, the server renumbers that packet's positions (1024, 2048, …) in the same transaction.
* Deleting questions: select rows, press 🗑, and a dialog offers ⬇ CSV / ⬇ TeX before ✓ / ✕.
* Copying a question's TeX: the `⋯` menu on a card has **Copy TeX** (§10.6, `question_tex`) and **Copy CSV row**.

### 5.9 Captain-only controls

* **Create packet (➕ card):** name (unique within the school), level `HS`/`MS`, difficulty pill (`RR`, `Early DE`, `Mid DE`, `Late DE`, or none) with a print toggle (`fa-print`, off by default; on prints it on the packet's first page), and optional **preload** (§6.1).
* **Duplicate as template (`fa-clone`):** §6.4.
* **Share (👥):** add schools or people who may edit. Pills with × remove them.
* **Publish (📣):** audience is **everyone** or **chosen**. Chosen means picking any number of schools and people. Publishing locks the packet. Unpublishing (🔓) unlocks it.
* **Tags (#):** type to pick an existing tag or create a new one.

---

## 6. Packets

### 6.1 Preloading

When creating a packet, a captain may enter a number of pairs **N** and a subject plan:
* **Sequence:** the captain arranges subject chips in an order, e.g. `Bio Chem ESS Phys Math Energy`. Pair *i* gets subject *i* mod length.
* **Random:** the captain ticks a set of subjects. Each pair's subject is drawn uniformly and independently from the set.

Preloading creates 2N empty questions (TOSS-UP then BONUS), each with its subject set, no author and kind `SA`.

### 6.2 Fields

A packet has a name, an owning school, a level (`HS`/`MS`, applying to all its questions), an optional difficulty label (cosmetic; printed on the PDF only if its captains turn that on), tags, edit grants, publish state, audience, and timestamps. Packet names are unique **within a school**. Questions within a packet have no level of their own.

### 6.3 Numbering and pairing

Questions are stored in any order. Numbers are **derived**, never stored: walk the packet in order; each TOSS-UP starts a new number; each BONUS takes the current number (number 1 if no toss-up came before it). The rail, the exports and the PDF all use these numbers.

On export, and live as amber lines in the rail, the site warns about:

| Situation | Warning |
|---|---|
| A toss-up followed by another toss-up, or the packet ending on a toss-up | `TOSS-UP 3 MATH` → `TOSS-UP 4 MATH` |
| A bonus followed by a bonus, or the packet starting with a bonus | `BONUS 5 BIO` → `BONUS 5 CHEM` |
| A toss-up and its bonus with different subjects | `TOSS-UP 1 MATH` → `BONUS 1 PHYS` |
| An empty question (no stem) | it is skipped in the export, with a warning |
| A question with a Major Issues verdict, or an unchecked one | a count |

Warnings never block an export.

### 6.4 Duplicating as a template

A captain can duplicate any packet of their own school **as a template**. They are asked for a new name. The copy keeps level, difficulty, the print-difficulty toggle, tags and edit grants, plus one **empty** question for each question of the original, in the same order and with the same type and subject. It keeps no content: stems, choices, answers, images, authors and checks are all empty, and the copy is unpublished. There is no way to duplicate a packet with its content.

### 6.5 Seasons

A season runs from **July 1 to June 30** and is labelled `2026–27`. A packet's season is the season of its first publication. The published tab groups packets by season. Nothing is ever reset between seasons.

---

## 7. Search and leaderboard

### 7.1 Search

Search covers every question the person can see: published packets in their audience plus packets they can edit. Free text matches stem, options, answer, accepts and part texts, using SQLite FTS5 if Turso supports it, or `LIKE` otherwise. Keys narrow the search and can be combined. Prefix a key with `-` to negate it, and use quotes for phrases.

| Key | Example |
|---|---|
| `author:` | `author:kieran` |
| `contributor:` | `contributor:ana` |
| `subject:` | `subject:chem` (prefix match) |
| `sub:` | `sub:"organic chemistry"` |
| `type:` | `type:tu`, `type:b` |
| `kind:` | `kind:mc`, `kind:sa`, `kind:identify`, `kind:order`, `kind:visual` |
| `packet:` | `packet:"Dec 3"` |
| `school:` | `school:hunter` |
| `tag:` | `tag:practice` |
| `season:` | `season:2026-27` |
| `level:` | `level:ms` |
| `check:` | `check:verified`, `check:minor`, `check:major`, `check:none` |
| `published:` | `published:yes` |

The ⓘ next to the search box lists the keys, each with its example from this table. Typing a key shows chips for its values. Results show the question card, its packet and school, and its check badge.

### 7.2 Leaderboard

A table with one row per username and one column per subject (the six subjects plus "Other" for custom ones), and a total. A cell counts the questions **authored** by that person whose `first_edited_at` falls in the window. The toggles are **Week** (Monday to Sunday), **Month** (calendar month) and **Year** (the current season). All times are America/Los_Angeles. There are no other statistics.

---

## 8. Import

Import always lands in a **staging table** first: one row per parsed question, each editable with the normal card, with flags shown as pills, a target packet picker and an **Import** button. Nothing is written to a packet until Import is pressed. Imported questions are appended to the target packet in order, and the importer becomes their author.

* **Duplicates are never removed silently.** A row whose content matches a question already in the target packet, or another staged row, gets a pill; the person decides.
* **Conflicting settings** (a CSV `level` or `set` that differs from the target packet, an unknown subject) are shown as pills. The target packet's settings win by default.

### 8.1 CSV

Accepts the CSV format of §10.2, including the extra columns. Each row maps back to the question object:
* `Multiple Choice` → `MC`. `answer` `"L) …"` → `answer = L`. If the text after `L) ` differs from the automatic uppercase of the choice, it becomes `answer_text`.
* `image` non-empty → `VISUAL`. The question text splits into the lead-in, parts (`A) Short Answer: …`, `B) Multiple Choice: …`) and tab-indented sub-lines. Tab-indented `W) …` lines are a part's choices; tab-indented `1) …` lines are a part's items. The answer splits on `; ` by part label, and so do accept and reject.
* Otherwise, if the question ends with lines `1) … 2) …` numbered from 1 and the answer is digits, `NONE` or `ALL` → `ORDER` when the stem starts with *Order*, *Rank*, *Arrange* or contains *in order*, else `IDENTIFY`.
* Otherwise → `SA`.
* `round`/`set` group rows. Students import everything into one chosen packet. Captains may instead create one new packet per `round`, named after `set`.
* Images: import a **ZIP** containing the CSV and its `vb/` folder, and the `image` paths are matched inside the ZIP. Without the ZIP, visual questions get an empty image slot.

### 8.2 TeX

Accepts TeX written by `ScienceBowl.py` (§10.3): uploaded `.tex` files, a ZIP from a TeX export (with images), or **pasted** text. A pasted fragment may be a whole packet or just one or more question commands. The backend runs `ScienceBowl.tex_to_rows()`, then proceeds as for CSV. TeX in any other format is sent to the text parser (§8.3).

### 8.3 Pasted text (any format)

The paste box's placeholder is `Paste questions (any format)`.

1. **Local parser** (deterministic, in the backend):
   * Split at markers: `TOSS-UP`, `TOSSUP`, `TU`, `BONUS`, `VISUAL BONUS`, in any case, bold or as a heading.
   * Read `n) Subject – Format` lead-ins.
   * Read `W) … X) … Y) … Z) …` choices (also on one line).
   * Read `1) … 2) …` items.
   * Read `ANSWER:` with `(ACCEPT: …)`, `(REJECT: …)`, `(DO NOT ACCEPT: …)`.
   * Convert `[“…”]`, `**[…]**`, `*[…]*` guides to `(read: …)`.
   * Map `2, 3, 1` → `231`, `1 AND 3` → `13`, `NONE OF THEM` → `NONE`.
   * Drop lines outside questions.
   * It then applies the simple house-style fixes of §5.7 that are safe automatically: curly quotes, `\$`, units in words for common patterns, `\ce` for obvious formulas.

   A question it cannot parse cleanly (no answer found, choices missing, an unknown structure, math-like text it cannot convert) is marked **needs AI**.
2. **AI parser:** chunks marked "needs AI" (or the whole paste, if the person presses ✨ on the staging table) are sent to the paste-parsing prompt (`AIPrompts.md` §2) in chunks of at most about 4,000 input tokens (1,200 on the Groq fallback), split at question boundaries. Its JSON output replaces those rows, and its `flags` become pills. AI parsing uses the person's daily AI budget (§9.4).
3. **Never drop a question.** Unparseable text becomes an `SA` row holding the raw text, flagged `Couldn't parse`.

---

## 9. AI question check

### 9.1 What it does

The ✨ button on a question sends the question object (plus the packet's `level`, and for a visual bonus its image) to the backend, which starts two requests at once:

* the **check** (`AIPrompts.md` §1), streamed from Gemma 4 31B: accuracy and ambiguity problems first, then LaTeX and house-style problems (§4), plus any extra accepts. It never praises.
* the **classification** (`AIPrompts.md` §3), from Gemini Decision 1 through the Decisions API: type, subject, subcategory, difficulty and, for toss-ups, neg bait. It returns probabilities in well under a second, so its pills usually appear before the feedback.

A check runs on the **saved** version: ✨ is disabled (tooltip `Save first`) while the card has unsaved changes. **While a check is streaming, that question cannot be edited**; the rest of the packet can.

**Visual bonuses** go to the same model with the image attached, resized to at most 1280 px on its long side. If neither image-capable model is available (§9.4), ✨ is disabled on visual bonuses with the tooltip `Not available for visual bonuses`.

| Key | Source | Use in the UI |
|---|---|---|
| `verdict` | check | `Verified` / `Minor Issues` / `Major Issues` → the card's badge and the rail badge |
| `feedback` | check | criticism only, as long as the problems require (often one or two paragraphs; empty if Verified), rendered with KaTeX |
| `also_accept` | check | one pill per answer, e.g. `+ 4:1`; clicking adds it to accept |
| `type` | classification | only when confident it is wrong (`AIPrompts.md` §3.2): a pill `TOSS-UP → BONUS` that applies the change on click |
| `subject` | classification | when different: a pill `Phys → Chem` |
| `subcategory` | classification | when different or empty: a pill with the suggested subcategory |
| `difficulty` | classification | a small pill (`RR`, `Early DE`, …) with an ⓘ tooltip |
| `neg_bait` | classification | toss-ups only: the number alone, e.g. `0.35`, with an ⓘ tooltip; never affects the verdict |

If the classification fails, the check still shows; if the check fails, the classification pills still show.

### 9.2 Staleness

The result is stored with a hash of the question's content (type, kind, stem, options, answer, answer_text, accept, reject, parts, image). If the content later changes, the badge becomes the hollow "stale" circle and the old feedback greys out until the question is checked again. Pills already applied stay applied. Subject or subcategory edits alone do not make it stale.

### 9.3 Streaming

* The prompt fixes the key order (`verdict`, `feedback`, `also_accept`). The backend forwards the token stream to the browser over SSE or a streamed fetch. The browser runs an incremental JSON parser:
  * as soon as `"verdict": "…"` is complete, the badge appears;
  * `feedback` is rendered as it grows;
  * the accept pills appear when the object closes.
* With low thinking, the first visible token arrives within a few seconds, and a typical result finishes in under about 10 seconds. Long feedback takes longer.
* If the final JSON does not parse, the backend retries once without streaming (this counts against the budget), then shows an error pill.
* The request runs in a Modal function that does not depend on the browser connection. If the person closes the page or navigates away, it finishes and the result is saved; the card shows it next time, or a spinner if it is still running.

### 9.4 Budgets and capacity

**Target:** 30 students each writing 3 questions a day, all using AI, on free tiers. The free-tier numbers are in §1.

**Cost of one check.** Gemma on the Gemini API has no prompt caching, so every request counts in full: about 2,400 tokens of system prompt, a few hundred of question, and up to 1,500 of output (including thinking), so roughly **3,500 tokens**, plus the image for a visual bonus. The classification costs about 1,500 Decisions tokens and needs no budget of its own.

**Capacity.** Gemma's binding limit is 16,000 input tokens per minute, about **six checks per minute site-wide**. Its 14,400 requests a day are far above demand (about 180 checks a day). Bursts beyond six a minute overflow to Groq.

**Rules:**
1. **One check per person per minute** (tooltip `One check per minute`).
2. **Daily token budget per person**, default **60,000 tokens** (about 17 checks), editable by the admin. It counts what the provider reports for each check and paste-parsing request: uncached input plus output, including thinking. Cached tokens (on Groq) are not counted. Classification and packet reviews are not counted. There is no separate allowance for visual bonuses. The ✨ button shows a small ring for the remaining budget and, when it is empty, a clock with the tooltip `AI budget resets at midnight` (Pacific).
3. **Model order:** `gemma-4-31b-it`; when it returns HTTP 429 or the backend's own per-minute tally says the next request would exceed its token limit, `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, then `qwen/qwen3.8-27b` on Groq. Visual bonuses: `gemma-4-31b-it`, then `qwen/qwen3.8-27b`. Before falling back, the backend may wait up to 10 seconds for Gemma's minute window to clear. If every model is exhausted, the button shows the clock.
4. **Usage records:** each model's requests and tokens for the current minute and day, and the last rate-limit information, go in `ai_model_usage`.
5. **Global guard:** a site-wide daily token ceiling, default **2,000,000**. Above it, checks pause for everyone until midnight Pacific.

**If the free tier proves too tight**, the admin dashboard shows it. Options then: lower the per-person budget, or move a provider to pay-as-you-go; at December 2026 prices this workload costs a few dollars a month. The model order and provider list are configuration, not code.

### 9.5 Packet review

A captain can ask Gemini 4 Hydrogen to read a whole packet at once (`AIPrompts.md` §4). It reports what single-question checks cannot see:
* duplicates within the packet, and against questions already in other packets (published ones and those the captain can edit, sent as answers plus the first words of each stem);
* one question giving away another's answer;
* the packet's overall difficulty and the questions far from it;
* serious accuracy problems in single questions.

UI and limits:
* **Button:** `fa-list-check` on the packet's header, for captains with edit access. The tooltip is `Packet review`, or `One review per day` once the captain has used today's review, or `Reviews resume at midnight` once the site-wide daily limit (20, Hydrogen's free tier) is reached.
* **Running:** the review runs as a background Modal function and usually takes under two minutes. The button shows a spinner and the captain can keep working or leave the page.
* **Results:** stored in `packet_reviews` with the packet's content hash. A panel at the top of the packet lists the summary, duplicates, giveaways and difficulty. Each item that names questions also appears as a small purple-outlined pill on those question cards; clicking a ref (`B7`, or another packet's question) jumps to it, if the captain can open it. Results go stale (greyed out) when the packet's content changes, like single checks (§9.2).
* **Limits:** one review per captain per Pacific day, and at most 20 site-wide. Reviews do not use the token budgets.

---

## 10. Export

### 10.1 What can be exported

| From | Formats |
|---|---|
| One question (card `⋯` menu) | TeX snippet (copied), CSV row (copied) |
| One packet (top bar ⬇) | CSV, TeX (ZIP), PDF |
| Many packets (tick cards, ⬇) | one ZIP: CSV (one combined file, or one per packet), TeX (one project), or PDF (one file per packet) |
| Search results | CSV of the results |

Export is available for any packet the person can edit or can see published. Exports run the pairing warnings (§6.3) first and show them in the dialog under the heading `Invalid packet order`, with a ⬇ anyway button.

### 10.2 Database → CSV

**Columns.** The standard header is followed by four extra columns:

```
id,set,year,level,round,num,type,subject,format,question,w,x,y,z,answer,accept,reject,notes,subcategory,image,author,difficulty,neg_bait,check
```

| Column | Value |
|---|---|
| `id` | question id |
| `set` | packet name |
| `year` | end year of the packet's season (first publication date, or today if unpublished): a packet published in December 2026 → `2027` |
| `level` | packet level |
| `round` | packet code: `<school-slug>-<packet-slug>`, from lowercase ASCII letters, digits and hyphens, at most 60 characters, made unique within the export by appending `-2`, `-3`… |
| `num` | derived number (§6.3) |
| `type` | `TOSS-UP` / `BONUS` |
| `subject` | as stored |
| `format` | `Multiple Choice` for `MC`, otherwise `Short Answer` |
| `question` | composed as below |
| `w`–`z` | the four options (`MC` only) |
| `answer` | composed as below |
| `accept`, `reject` | list joined with `; ` (visual: each prefixed with its part label, `A) …`) |
| `notes` | as stored |
| `subcategory` | as stored |
| `image` | visual only: `vb/r<R>vb<Q>.png`, where R is the packet's 1-based position in this export and Q is its number |
| `author` | author's username |
| `difficulty` | the AI check's difficulty, if any |
| `neg_bait` | the AI check's neg bait (toss-ups), if any |
| `check` | `Verified` / `Minor Issues` / `Major Issues` if the check is current, else empty |

Empty values are empty (never `N/A`). Encoding is UTF-8 with standard CSV quoting; newlines and tabs inside fields are real characters. Rows are in packet order, then question order; empty questions are skipped.

**Composing `question` and `answer`:**

| Kind | `question` | `answer` |
|---|---|---|
| SA | stem | answer |
| MC | stem | `answer_text`, or else `L) ` + the chosen option in capitals (math and `\ce{…}` unchanged) |
| IDENTIFY / ORDER | stem, then one line per item: `1) Item`, `2) Item`, … | the digit string, `NONE` or `ALL` |
| VISUAL | lead-in stem, then for each part a line `A) Short Answer: <part stem>` (or `Multiple Choice:` for an MC part), then the part's choices as TAB + `W) …` lines or its items as TAB + `1) …` lines | the parts joined with `; `, each `A) <part answer>` composed as above, e.g. `A) IgA, IgM (IN ANY ORDER); B) W) IgG` |

Example, an `ORDER` question:

```json
{"type":"BONUS","subject":"Biology","kind":"ORDER","stem":"Order the following three phases of mitosis from earliest to latest.","options":["Telophase","Prophase","Anaphase"],"answer":"231"}
```

becomes `question`:

```
Order the following three phases of mitosis from earliest to latest.
1) Telophase
2) Prophase
3) Anaphase
```

with `answer` `231`.

### 10.3 CSV → TeX

The backend passes the CSV rows (without the extra columns) to `ScienceBowl.csv2tex(rows, outdir, wanted=[], titles={round: school name}, contacts={round: [captains' Discord usernames]}, difficulties={round: label, only if the packet's print toggle is on}).` This produces one `Packets/<round>.tex` per packet and `Packets/PacketList.tex`. The generated TeX format is:

```latex
% <set> -- <round>.  Generated by ScienceBowl.py from the CSV; edit the CSV and regenerate rather than editing this file.
\PacketContacts{<username>, <username>}     % only if contacts were given
\PacketDifficulty{<label>}                  % only if a difficulty was given
\Packet[<printed title>]{<set>}{<year>}{<level>}{<round>}

\TossUp[keys]{num}{subject}{question}{answer}
\Bonus[keys]{num}{subject}{question}{answer}
\TossUpMC[keys]{num}{subject}{question}{W}{X}{Y}{Z}{answer}
\BonusMC[keys]{num}{subject}{question}{W}{X}{Y}{Z}{answer}
\BonusVisual[keys]{num}{subject}{question}{image path}{answer}
```

* `[keys]` lists only the non-empty fields among `id`, `accept`, `reject`, `notes`, in that order, each in braces: `[id={k3m9x2qa}, accept={ELUVIATION}]`.
* After the two leading arguments, each argument goes on its own line, indented two spaces.
* Text encoding inside arguments:

| CSV | TeX |
|---|---|
| newline between question lines | ` \NL` + newline + 4 spaces |
| TAB at the start of a line | `\Tab ` |
| trailing lines `1) a`, `2) b`… numbered from 1 | `\Options{a}{b}…` |
| `(read: …)` | `\Read{…}` |
| `"quoted"` | ` ``quoted'' ` |
| `%` `&` `#` `_` `~` `^` `\` outside math | `\%` `\&` `\#` `\_` `\textasciitilde{}` `\textasciicircum{}` `\textbackslash{}` |
| `-` before a digit at the start of a word | `\textminus{}` |
| `\$`, and math `$…$` | unchanged |

* `ScienceBowl.tex_to_rows(text)` reverses this exactly, so CSV → TeX → CSV is lossless. It also accepts bare question commands without `\Packet`; set, year, level and round are then empty.
* `PacketList.tex` contains `\allpackets{<round>, <round>, …}`.

### 10.4 Export settings and `Main.tex`

Each person has export defaults, set on the Settings screen. An export dialog can override them for one export. Each setting is a single control with no explanation text:

| Setting | Control | Effect in `Main.tex` |
|---|---|---|
| Logo | image drop (none by default; any shape) | `\iconfile{logo.png}` and the file goes into the ZIP / compile folder |
| Discord | toggle (on by default) | when off, class option `nocontacts`. When on, each packet's first page reads "Report errors to `user1`, `user2` on Discord", listing every captain of that packet's school |
| Top text | one line | `\toptext{…}` (printed small under the title on each packet's first page) |
| Font | 10 pills, each rendered in its own font (serif 1–5, sans 1–5) | `\FontFamily{…}\FontNumber{…}` |
| Size | `11` / `12` | class option `11pt` / `12pt` |
| Paper | white / cream swatch | `papered` |
| Greyscale | toggle | `uncolored` |
| IDs | toggle | `showids` |
| Highlight answers | toggle | `highlighted` |

The generated `Main.tex`, with the defaults (Inria Serif, 11 pt, white, colour, no IDs, no highlighting, Discord line on, no logo, no top text):

```latex
\documentclass[unbolded]{ScienceBowl}
\FontFamily{serif}\FontNumber{1}\LoadFonts
\compile{}
```

With every setting changed:

```latex
\documentclass[unbolded, 12pt, papered, uncolored, showids, highlighted, nocontacts]{ScienceBowl}
\FontFamily{sans}\FontNumber{2}\LoadFonts
\iconfile{logo.png}
\toptext{For practice only}
\compile{}
```

The top text is escaped with `ScienceBowl.tex_text()`. A **TeX export ZIP** contains `Main.tex`, `ScienceBowl.cls`, `Packets/*.tex`, `Packets/PacketList.tex`, `vb/*.png` and `logo.png` (if any). It compiles anywhere with `pdflatex Main.tex` run twice.

### 10.5 PDF compile and caching

* **Compile:** a Modal function with TeX Live (pdfLaTeX plus `inriafonts`, `newpx`, `tcolorbox`, `needspace`, `mhchem` and the other fonts of the class) writes the TeX export folder, runs `latexmk -pdf Main.tex` (or `pdflatex` twice), then `qpdf --object-streams=generate --compress-streams=y` to shrink the file further. pdfLaTeX already compresses text and images, so zipping a PDF gains little. The function returns one PDF per packet, and bulk exports are zipped on Modal.
* **Cache:** PDFs of **published** packets are kept on the Modal Volume at `pdf/<packet_id>/<settings_hash>.pdf`, keyed by `settings_hash` (a hash of the export settings, including the logo's SHA-256 and the captains' Discord names) and `content_hash` (a hash of the packet's content). When a packet is published, the backend compiles it once with the default settings, so the first download is instant. Later requests with other settings compile once and are then cached too. Unpublished packets always compile fresh.
* **Invalidation:** unpublishing deletes the packet's cached files and rows. A changed `content_hash` (which cannot happen while published) or a changed captain list makes the cached file stale, so it is recompiled.
* Cached PDFs are served only through the authenticated download endpoint. They are never deleted for reasons of age: questions and packets live forever, and so do their cached PDFs.

### 10.6 `ScienceBowl.py` functions used by the backend

| Function | Purpose |
|---|---|
| `tex_text(s)` | CSV text → TeX text (§10.3 table) |
| `question_tex(row)` | one CSV row → its TeX command (Copy TeX) |
| `packet_tex(round, rows, title, contacts, difficulty)` | rows of one packet → the `.tex` file text |
| `csv2tex(rows, outdir, wanted, titles, contacts, difficulties)` | writes `Packets/*.tex` + `PacketList.tex` |
| `tex_to_rows(text, source)` | generated TeX (packet or bare commands) → rows |
| `read_csv(path)`, `write_csv(path, rows)` | CSV I/O; `write_csv` keeps extra columns after the standard ones |

It also runs as a command-line tool (`python3 ScienceBowl.py csv2tex|tex2csv …`), which is useful for testing.

### 10.7 `ScienceBowl.cls` reference

Output: per packet, a first page with the optional logo, the set name in purple (`#674ea7`), the printed title in blue (`#0b5394`), a rule, then (each only if present) the printed difficulty, the Discord line and the top text. Later pages have a running header, and every page has "Page n of N" counting within the packet.

Each question is a box:
* a coloured title bar, e.g. `TOSS-UP 3 • Physics • Short Answer` (purple for toss-ups, blue for bonuses);
* the question, then choices or numbered items, or the image (any shape, at most 80% of the line width and 45% of the page height; a dashed box if the image is missing);
* a tinted answer area with **ANSWER**, **ACCEPT**, **DO NOT ACCEPT** and a **NOTE**.

List answers are spelled out (`2 (PROPHASE), 3 (ANAPHASE), 1 (TELOPHASE)`). A question never splits across pages unless it is taller than a page. Several packets in one PDF restart page numbering.

| Item | Default |
|---|---|
| Options `showids`/`hideids`, `papered`/`unpapered`, `highlighted`/`unhighlighted`, `colored`/`uncolored`, `contacts`/`nocontacts`, `bolded`/`unbolded`, `11pt`/`12pt` | `hideids, unpapered, unhighlighted, colored, contacts, unbolded, 11pt` |
| `\PacketContacts{a, b}`, `\PacketDifficulty{…}` (before `\Packet`) | none |
| `\FontFamily{serif|sans}\FontNumber{1–5}\LoadFonts` | serif 1 = Inria Serif |
| `\iconfile{…}`, `\iconheight{…}` | none, `1.3in` |
| `\toptext{…}` | none |
| `\compile{}` / `\compile{a, b}` / `\allpackets{…}` | builds `PacketList.tex` |
| Text macros: `\tossupname`, `\bonusname`, `\visualbonusname`, `\shortanswername`, `\multiplechoicename`, `\answername`, `\acceptname`, `\rejectname`, `\notename`, `\idname`, `\readname`, `\pagename`, `\ofname`, `\titlesep`, `\orderedsep`, `\reportprefix` (`Report errors to`), `\reportsuffix` (`on Discord`), `\contactsep`, `\difficultyname` (`Difficulty`), `\subjectBiology` … `\subjectEnergy`, `\visualwidth`, `\visualheight`, `\packetdir` | as in the class file |

---

## 11. Images

* Only visual bonuses and logos have images. **Any shape** is allowed.
* **Upload:** files up to 20 MB are accepted (larger ones are refused with a pill). They are scaled in the browser so the long side is at most 1920 px (logos: 600 px) and stored as PNG, or as JPEG (quality 85) when the PNG would exceed 400 KB, which keeps a typical image well under 1 MB.
* **Replacing** an image shows a one-click ⬇ for the previous one, named `<packet name> B<number> original.<png|jpg>`.
* **Storage:** on the Modal Volume at `images/<sha256>.<png|jpg>`, deduplicated by SHA-256, with metadata in the `images` table (§13). They are served by an authenticated endpoint, and the browser shows them through object URLs. After writing, the backend commits the Volume, and readers reload it before reading new files, following Modal's Volume rules.
* **Export:** written as `vb/r<R>vb<Q>.png` (§10.2) and `logo.png`. JPEGs are converted to PNG on Modal so the `.png` paths are always correct.
* **AI check:** a copy resized to at most 1280 px on the long side is sent with visual-bonus checks (§9.1).
* **Clean-up:** a nightly job deletes images that no question or person has referenced for 7 days.
* Python code never alters images except for this resizing and format conversion.

---

## 12. Admin dashboard

Signed in with the admin code. Pills and meters, minimal text.

* **Schools:** add, rename, deactivate and reactivate (§2.4), delete (only when the school has no people and no packets).
* **Captains:** add (school, username, Discord), rename, delete, regenerate code (shown once), demote to student.
* **People without a school:** list, move into a school, delete.
* **Community packets:** rename, delete, publish or unpublish.
* **Limits:** each guard threshold (§1.2) and the Volume storage allowance.
* **Usage meters** (used / limit, this period):
  * Turso: storage, rows read this month, rows written this month (from the Turso Platform API).
  * AI: per model (Gemma, Decision, Hydrogen, each Groq model), requests and tokens this minute and today against limits (from `ai_model_usage`), and packet reviews today.
  * Modal: compile seconds and estimated credit this month (from `compile_log`; plus Modal's own usage API if available), and Volume size (images, PDFs).
* **AI settings:** `Daily tokens per student` (default 60,000), `Daily tokens site-wide` (default 2,000,000), the model order for checks and for visual bonuses, the reasoning settings, and each model's limits (§1).
* **Admin code:** rotate.

---

## 13. Database schema

SQLite/libSQL. Times are ISO-8601 UTC strings. JSON columns hold the arrays and objects of §3.2.

```sql
CREATE TABLE settings (                -- admin_code_hash, ai_user_daily_tokens, ai_global_daily_tokens, ai_models, guard thresholds, volume_allowance_gib, last_rollover_season, ...
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE schools (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  slug       TEXT NOT NULL UNIQUE,      -- for CSV round codes
  active     INTEGER NOT NULL DEFAULT 1, -- 0 = deactivated (§2.4)
  created_at TEXT NOT NULL
);

CREATE TABLE migrations (
  id         INTEGER PRIMARY KEY,       -- migration number
  applied_at TEXT NOT NULL
);

CREATE TABLE images (                  -- files live on the Modal Volume
  id          INTEGER PRIMARY KEY,
  sha256      TEXT NOT NULL UNIQUE,
  path        TEXT NOT NULL,            -- images/<sha256>.png or .jpg on the Volume
  mime        TEXT NOT NULL,
  width       INTEGER NOT NULL,
  height      INTEGER NOT NULL,
  size        INTEGER NOT NULL,
  uploaded_by INTEGER,
  created_at  TEXT NOT NULL
);

CREATE TABLE people (
  id              INTEGER PRIMARY KEY,
  school_id       INTEGER REFERENCES schools(id), -- NULL = free-floating (§2.4)
  username        TEXT NOT NULL UNIQUE
                  CHECK (length(username) BETWEEN 3 AND 10 AND username NOT GLOB '*[^a-z]*'),
  role            TEXT NOT NULL CHECK (role IN ('captain', 'student')),
  discord         TEXT,                 -- required when role = 'captain'
  grade           TEXT CHECK (grade IN ('6', '7', '8', '9', '10', '11', '12', 'unc')),
  code_hash       TEXT UNIQUE,          -- NULL once deleted
  deleted_at      TEXT,                 -- deleted people keep their row so names stay on questions
  prefs           TEXT NOT NULL DEFAULT '{}', -- export defaults (§10.4) and {"lint": true}
  logo_image_id   INTEGER REFERENCES images(id),
  created_at      TEXT NOT NULL,
  last_seen_at    TEXT
);

CREATE TABLE packets (
  id                 INTEGER PRIMARY KEY,
  school_id          INTEGER NOT NULL REFERENCES schools(id),
  name               TEXT NOT NULL,
  level              TEXT NOT NULL CHECK (level IN ('HS', 'MS')),
  difficulty         TEXT CHECK (difficulty IN ('RR', 'Early DE', 'Mid DE', 'Late DE')),
  print_difficulty   INTEGER NOT NULL DEFAULT 0,
  created_by         INTEGER REFERENCES people(id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  published_at       TEXT,              -- NULL = not published (editable)
  first_published_at TEXT,              -- fixes the season
  audience           TEXT CHECK (audience IN ('everyone', 'chosen')),
  UNIQUE (school_id, name)
);

CREATE TABLE packet_editors (           -- edit grants: exactly one of school_id / person_id
  packet_id INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  school_id INTEGER REFERENCES schools(id),
  person_id INTEGER REFERENCES people(id),
  CHECK ((school_id IS NULL) <> (person_id IS NULL))
);

CREATE TABLE packet_audience (          -- who may view a 'chosen' publication
  packet_id INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  school_id INTEGER REFERENCES schools(id),
  person_id INTEGER REFERENCES people(id),
  CHECK ((school_id IS NULL) <> (person_id IS NULL))
);

CREATE TABLE tags (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES people(id),
  created_at TEXT NOT NULL
);

CREATE TABLE packet_tags (
  packet_id INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  tag_id    INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (packet_id, tag_id)
);

CREATE TABLE questions (
  id              TEXT PRIMARY KEY,     -- 8 chars [a-z0-9]
  packet_id       INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  position        REAL NOT NULL,        -- order in packet; fractional so a move touches one row
  type            TEXT NOT NULL CHECK (type IN ('TOSS-UP', 'BONUS')),
  subject         TEXT NOT NULL,
  subcategory     TEXT NOT NULL DEFAULT '',
  kind            TEXT NOT NULL CHECK (kind IN ('SA', 'MC', 'IDENTIFY', 'ORDER', 'VISUAL')),
  stem            TEXT NOT NULL DEFAULT '',
  options         TEXT NOT NULL DEFAULT '[]',
  answer          TEXT NOT NULL DEFAULT '',
  answer_text     TEXT NOT NULL DEFAULT '',
  accept          TEXT NOT NULL DEFAULT '[]',
  reject          TEXT NOT NULL DEFAULT '[]',
  notes           TEXT NOT NULL DEFAULT '',
  image_id        INTEGER REFERENCES images(id),
  parts           TEXT NOT NULL DEFAULT '[]',
  author_id       INTEGER REFERENCES people(id),
  first_edited_at TEXT,                 -- leaderboard time
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  updated_by      INTEGER REFERENCES people(id),
  version         INTEGER NOT NULL DEFAULT 1,
  -- latest AI check
  check_hash        TEXT,               -- content hash the check applies to (§9.2)
  check_verdict     TEXT CHECK (check_verdict IN ('Verified', 'Minor Issues', 'Major Issues')),
  check_feedback    TEXT,
  check_type        TEXT,
  check_subject     TEXT,
  check_subcategory TEXT,
  check_also_accept TEXT,               -- JSON array
  check_neg_bait    REAL,
  check_difficulty  TEXT,
  checked_at        TEXT,
  checked_by        INTEGER REFERENCES people(id)
);
CREATE INDEX questions_packet ON questions(packet_id, position);
CREATE INDEX questions_author ON questions(author_id, first_edited_at);

CREATE TABLE deleted_questions (       -- tombstones, so open editors can say who deleted it (§5.6)
  id         TEXT PRIMARY KEY,
  packet_id  INTEGER,
  deleted_by INTEGER REFERENCES people(id),
  deleted_at TEXT NOT NULL
);

CREATE TABLE contributors (
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  person_id   INTEGER NOT NULL REFERENCES people(id),
  first_at    TEXT NOT NULL,
  PRIMARY KEY (question_id, person_id)
);

CREATE TABLE pdf_cache (               -- published packets only; files on the Modal Volume
  packet_id     INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  settings_hash TEXT NOT NULL,
  content_hash  TEXT NOT NULL,
  path          TEXT NOT NULL,          -- pdf/<packet_id>/<settings_hash>.pdf
  size          INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (packet_id, settings_hash)
);

CREATE TABLE ai_usage (                 -- per person per Pacific day
  person_id     INTEGER NOT NULL REFERENCES people(id),
  day           TEXT NOT NULL,          -- YYYY-MM-DD, America/Los_Angeles
  tokens        INTEGER NOT NULL DEFAULT 0,
  requests      INTEGER NOT NULL DEFAULT 0,
  last_check_at TEXT,
  PRIMARY KEY (person_id, day)
);

CREATE TABLE ai_model_usage (
  provider     TEXT NOT NULL,           -- google, groq
  model        TEXT NOT NULL,
  day          TEXT NOT NULL,
  requests     INTEGER NOT NULL DEFAULT 0,
  tokens       INTEGER NOT NULL DEFAULT 0,
  last_limits  TEXT,                    -- JSON of the latest rate-limit headers or 429 details
  PRIMARY KEY (provider, model, day)
);
-- Per-minute token tallies for pacing (§9.4) live in a modal.Dict shared by all containers, not in Turso.

CREATE TABLE packet_reviews (
  id           INTEGER PRIMARY KEY,
  packet_id    INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  requested_by INTEGER NOT NULL REFERENCES people(id),
  day          TEXT NOT NULL,           -- Pacific day, for the one-per-captain limit
  status       TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
  content_hash TEXT NOT NULL,           -- hash of the packet's questions when requested
  result       TEXT,                    -- the JSON from AIPrompts.md §4
  created_at   TEXT NOT NULL,
  finished_at  TEXT
);

CREATE TABLE compile_log (
  id        INTEGER PRIMARY KEY,
  person_id INTEGER REFERENCES people(id),
  at        TEXT NOT NULL,
  packets   INTEGER NOT NULL,
  seconds   REAL NOT NULL,
  cached    INTEGER NOT NULL            -- 1 if served from cache
);

CREATE TABLE signin_failures (ip_hash TEXT NOT NULL, at TEXT NOT NULL);
```

Full-text search, if libSQL on Turso supports FTS5:

```sql
CREATE VIRTUAL TABLE question_fts USING fts5(id UNINDEXED, body);
-- body = stem + options + answer + accept + part texts, kept in sync on every save
```

---

## 14. Approved UI text

These strings were approved by the site owner. Use them exactly. Any other visible text longer than two words needs approval. `{…}` marks values filled in at run time.

| # | Where | Text |
|---|---|---|
| T1 | PDF, each packet's first page (class default) | `Report errors to {\texttt{captain}, \texttt{captain}, …} on Discord` |
| T2 | ⓘ next to the neg-bait number | `Probability of interrupting incorrectly due to atypical question wording` |
| T3 | ⓘ next to the difficulty pill | `Estimated round` |
| T4 | Conflict pill on a question | `{username} edited this question after you opened it` |
| T5 | Next to a newly generated code | `Will not be shown again` |
| T6 | Confirm before regenerating a code | `The old code stops working` |
| T7 | ✨ tooltip, out of AI budget | `AI budget resets at midnight` |
| T8 | ✨ tooltip, within a minute of the last check | `One check per minute` |
| T9 | ✨ tooltip, visual bonus, vision model unavailable | `Not available for visual bonuses` |
| T25 | Packet review button tooltip (two words) | `Packet review` |
| T26 | Packet review tooltip, captain's review used today | `One review per day` |
| T27 | Packet review tooltip, site-wide limit reached | `Reviews resume at midnight` |
| T28 | Pill on a question deleted by someone else | `{username} deleted this question` |
| T29 | Banner on captains' pages | `Storage almost full` |
| T30 | ✨ tooltip on an unsaved card (two words) | `Save first` |
| T10 | Delete dialog, above the export buttons | `Export first?` |
| T11 | Unpublish confirmation | `Unpublish to allow editing?` |
| T12 | Pasted-text import box placeholder | `Paste questions (any format)` |
| T13 | Search box placeholder (with an ⓘ listing the keys of §7.1) | `Search` |
| T14 | Export dialog, above the list of pairing warnings | `Invalid packet order` |
| T15 | Empty question rail | `No questions yet` |
| T16 | Sign-in error | `Code not recognized` |
| T17 | Lint: chemical formula outside `\ce` | `Wrap chemical formula in \ce` |
| T18 | Lint: math needs a guide | `Add pronunciation guide` |
| T19 | Lint: list count | `Number of items doesn't match question text` |
| T20 | Lint: lowercase answer | `Answers use capitals` |
| T21 | Lint: units | `Write units in words` |
| T22 | Removed character | `Unsupported character removed` |
| T23 | Staging row the parser couldn't read | `Couldn't parse` |
| T24 | Admin: budget inputs | `Daily tokens per student`, `Daily tokens site-wide` |

---

## 15. Appendix: complete CSV and TeX example

The CSV below is what the site exports for one packet (shown without the four extra columns). The TeX after it is exactly what `ScienceBowl.csv2tex` writes for it. The last row's indented lines begin with a real TAB.

```csv
id,set,year,level,round,num,type,subject,format,question,w,x,y,z,answer,accept,reject,notes,subcategory,image
,Example Tournament 2027,2027,HS,RR1,1,TOSS-UP,Biology,Short Answer,What polymer is most responsible for strengthening the cell walls of fungi and the exoskeletons of arthropods?,,,,,CHITIN (read: KAI-TIN),,,,,
,Example Tournament 2027,2027,HS,RR1,1,BONUS,Biology,Short Answer,"Order the following three phases of mitosis from earliest to latest.
1) Telophase
2) Prophase
3) Anaphase",,,,,231,,,,,
,Example Tournament 2027,2027,HS,RR1,2,TOSS-UP,Earth and Space,Multiple Choice,Which of the following moons of Jupiter is most volcanically active?,Io (read: eye-oh),Europa,Ganymede (read: gan-ih-meed),Callisto,W) IO,,,,,
,Example Tournament 2027,2027,HS,RR1,2,BONUS,Earth and Space,Short Answer,"Tropical rainforests, despite having high biological productivity, have very nutrient-poor soil because heavy rainfall causes what process, in which minerals are washed into deeper horizons?",,,,,LEACHING,ELUVIATION,,,,
,Example Tournament 2027,2027,HS,RR1,3,TOSS-UP,Physics,Short Answer,"Two charged particles of charge $q$ are a distance $r$ apart. If the distance is increased to $3r$, by what factor is the force between the particles multiplied?",,,,,$\frac{1}{9}$,,,,,
,Example Tournament 2027,2027,HS,RR1,3,BONUS,Physics,Short Answer,"Kieran and Max are running with velocities of $3\hat{\imath} + 5\hat{\jmath}$ (read: 3 i hat plus 5 j hat) and $2\hat{\imath} - 6\hat{\jmath}$ (read: 2 i hat minus 6 j hat), respectively. In Kieran's frame of reference, what is Max's velocity?",,,,,$-\hat{\imath} - 11\hat{\jmath}$,$-1\hat{\imath} - 11\hat{\jmath}$,,,,
,Example Tournament 2027,2027,HS,RR1,4,TOSS-UP,Chemistry,Multiple Choice,Which of the following species will have the largest radius?,$\ce{Mg^2+}$,$\ce{Na+}$,$\ce{F-}$,$\ce{O^2-}$,Z) $\ce{O^2-}$,,,,,
,Example Tournament 2027,2027,HS,RR1,4,BONUS,Chemistry,Short Answer,"Identify all of the following three changes that would likely increase the entropy of a closed gaseous system.
1) Condensing the gas
2) Increasing the temperature of the system
3) Decreasing the volume",,,,,2,,,,,
,Example Tournament 2027,2027,HS,RR1,5,TOSS-UP,Mathematics,Multiple Choice,"Consider a continuous function, $f(x)$ (read: f of x). Given that $f(1) = 2$ (read: f of 1 equals 2), $f(17) = 8$ (read: f of 17 equals 8), which of the following values is guaranteed to be taken on by $f(x)$ for some value of $x$ in $(1, 17)$ (read: the open interval from 1 to 17)?",-2,-8,3,29,Y) 3,,,,,
,Example Tournament 2027,2027,HS,RR1,5,BONUS,Mathematics,Short Answer,"Camille and Ana are setting up rock decorations. If it takes Camille 30 minutes to set up 25 rock decorations and takes Ana 45 minutes to set up 30 rock decorations, how many hours will it take for both of them to put out 135 rock decorations?",,,,,$1\frac{1}{2}$,1.5; $\frac{3}{2}$,,,,
,Example Tournament 2027,2027,HS,RR1,6,TOSS-UP,Energy,Short Answer,"Which of the following three statements are true for a wooden block on an inclined concrete surface?
1) The coefficient of kinetic friction is larger than the coefficient of static friction
2) In equilibrium, the normal force on the block must equal the force of friction on the block
3) When the block is moving, the net force on the block must be nonzero",,,,,NONE,,,,,
,Example Tournament 2027,2027,HS,RR1,6,BONUS,Energy,Short Answer,"Order the following three integers by increasing amount of positive integer factors.
1) 12
2) 48
3) 49",,,,,312,"49, 12, 48",,Read slowly and carefully.,,
,Example Tournament 2027,2027,HS,RR1,7,TOSS-UP,Mathematics,Short Answer,"A certain game costs \$2 to play. If the sum of a pair of dice is 7, the player earns a certain amount of money; otherwise the player earns \$0. What payout for rolling a sum of 7 would make the game fair?",,,,,\$12,,,,,
,Example Tournament 2027,2027,HS,RR1,7,BONUS,Energy,Short Answer,"Baby Ferris was very hot. The early universe was also very hot. Answer the following two questions about the two figures.
A) About how many times higher is the minimum temperature in kelvin of the contents of Figure B compared to the temperature of the contents of Figure A?
	W) $10^{5}$
	X) $10^{10}$
	Y) $10^{20}$
	Z) $10^{40}$
B) What is the name of the third panel in Figure B, which is blotted out?",,,,,A) X) $10^{10}$; B) QUARK-GLUON PLASMA,,B) PLASMA,,,vb/r1vb7.png
```

```latex
% Example Tournament 2027 -- RR1.  Generated by ScienceBowl.py from the CSV; edit the CSV and regenerate rather than editing this file.
\Packet[Round Robin 1]{Example Tournament 2027}{2027}{HS}{RR1}

\TossUp{1}{Biology}
  {What polymer is most responsible for strengthening the cell walls of fungi and the exoskeletons of arthropods?}
  {CHITIN \Read{KAI-TIN}}

\Bonus{1}{Biology}
  {Order the following three phases of mitosis from earliest to latest.
    \Options
      {Telophase}
      {Prophase}
      {Anaphase}}
  {231}

\TossUpMC{2}{Earth and Space}
  {Which of the following moons of Jupiter is most volcanically active?}
  {Io \Read{eye-oh}}
  {Europa}
  {Ganymede \Read{gan-ih-meed}}
  {Callisto}
  {W) IO}

\Bonus[accept={ELUVIATION}]{2}{Earth and Space}
  {Tropical rainforests, despite having high biological productivity, have very nutrient-poor soil because heavy rainfall causes what process, in which minerals are washed into deeper horizons?}
  {LEACHING}

\TossUp{3}{Physics}
  {Two charged particles of charge $q$ are a distance $r$ apart. If the distance is increased to $3r$, by what factor is the force between the particles multiplied?}
  {$\frac{1}{9}$}

\Bonus[accept={$-1\hat{\imath} - 11\hat{\jmath}$}]{3}{Physics}
  {Kieran and Max are running with velocities of $3\hat{\imath} + 5\hat{\jmath}$ \Read{3 i hat plus 5 j hat} and $2\hat{\imath} - 6\hat{\jmath}$ \Read{2 i hat minus 6 j hat}, respectively. In Kieran's frame of reference, what is Max's velocity?}
  {$-\hat{\imath} - 11\hat{\jmath}$}

\TossUpMC{4}{Chemistry}
  {Which of the following species will have the largest radius?}
  {$\ce{Mg^2+}$}
  {$\ce{Na+}$}
  {$\ce{F-}$}
  {$\ce{O^2-}$}
  {Z) $\ce{O^2-}$}

\Bonus{4}{Chemistry}
  {Identify all of the following three changes that would likely increase the entropy of a closed gaseous system.
    \Options
      {Condensing the gas}
      {Increasing the temperature of the system}
      {Decreasing the volume}}
  {2}

\TossUpMC{5}{Mathematics}
  {Consider a continuous function, $f(x)$ \Read{f of x}. Given that $f(1) = 2$ \Read{f of 1 equals 2}, $f(17) = 8$ \Read{f of 17 equals 8}, which of the following values is guaranteed to be taken on by $f(x)$ for some value of $x$ in $(1, 17)$ \Read{the open interval from 1 to 17}?}
  {\textminus{}2}
  {\textminus{}8}
  {3}
  {29}
  {Y) 3}

\Bonus[accept={1.5; $\frac{3}{2}$}]{5}{Mathematics}
  {Camille and Ana are setting up rock decorations. If it takes Camille 30 minutes to set up 25 rock decorations and takes Ana 45 minutes to set up 30 rock decorations, how many hours will it take for both of them to put out 135 rock decorations?}
  {$1\frac{1}{2}$}

\TossUp{6}{Energy}
  {Which of the following three statements are true for a wooden block on an inclined concrete surface?
    \Options
      {The coefficient of kinetic friction is larger than the coefficient of static friction}
      {In equilibrium, the normal force on the block must equal the force of friction on the block}
      {When the block is moving, the net force on the block must be nonzero}}
  {NONE}

\Bonus[accept={49, 12, 48}, notes={Read slowly and carefully.}]{6}{Energy}
  {Order the following three integers by increasing amount of positive integer factors.
    \Options
      {12}
      {48}
      {49}}
  {312}

\TossUp{7}{Mathematics}
  {A certain game costs \$2 to play. If the sum of a pair of dice is 7, the player earns a certain amount of money; otherwise the player earns \$0. What payout for rolling a sum of 7 would make the game fair?}
  {\$12}

\BonusVisual[reject={B) PLASMA}]{7}{Energy}
  {Baby Ferris was very hot. The early universe was also very hot. Answer the following two questions about the two figures. \NL
    A) About how many times higher is the minimum temperature in kelvin of the contents of Figure B compared to the temperature of the contents of Figure A? \NL
    \Tab W) $10^{5}$ \NL
    \Tab X) $10^{10}$ \NL
    \Tab Y) $10^{20}$ \NL
    \Tab Z) $10^{40}$ \NL
    B) What is the name of the third panel in Figure B, which is blotted out?}
  {vb/r1vb7.png}
  {A) X) $10^{10}$; B) QUARK-GLUON PLASMA}
```

(In a site export, `set` would be the packet name, `round` a slug such as `hunter-dec-3`, the printed title the school's name, and the visual part would read `A) Multiple Choice: …`.)
