# Decisions beyond the spec

These came out of the questions round (December 2026) and are built into the site. Where one conflicts with `WebsiteSpecification.md`, this file describes what the code does.

## People and access
* **Packet access lists.** Each packet has an edit-access list of schools and people. A new packet starts with its own school. Captains can narrow it to chosen members (including chosen captains) and add other schools or people. People who are not on the list don't see the packet at all.
* **Managers.** The captains of the owning school who are on the list manage the packet: they share, publish, rename, delete and tag it. The list must always include at least one captain. If the last listed captain loses access (removed, demoted or deleted), every captain of the owning school becomes a manager.
* **Published audience.** A "chosen" audience doesn't automatically include the owning school. The packet's managers always see it.
* **Deleting a person freezes them.** Their code stops working and they disappear from lists and the leaderboard, but every row and grant is kept. A captain (for former members of their school) or the admin can undelete them, which shows a fresh code once.
* **Rosters are visible to all members** of a school: username, captain star and grade. Captains manage students. Only the admin manages captains (codes, demotion, deletion).
* The leaderboard has **All / own school** pills.

## Packets and editor
* A new question takes the subject of the question above it (Biology if the packet is empty) and is placed after the selected question.
* A published packet must be unpublished before it can be deleted.
* Tags are global. A tag is deleted automatically once no packet uses it.
* The rail has **no subject colours**.
* Packet metadata (name, level, difficulty, tags, access, audience) is saved as soon as it is changed. Question edits wait for Save, as the spec says.
* Moving questions to another packet needs them saved first (tooltip `Save first`).

## Import
* Pasting rich text keeps bold and italic as `**…**` / `*…*`, so the local parser can find guides like `**[f of t]**`.
* Files: CSV, TeX, ZIP, `.docx` (converted in the browser), `.txt`, `.md`.
* The staging area uses the normal editor (rail and card) with flag pills.

## AI
* Google models are called through the native `generateContent` / `streamGenerateContent` API, which is what you tested. Groq uses its OpenAI-compatible endpoint. The prompts are unchanged.
* The Decisions API uses Google's actual field names: `input`, and `criteria` (a map from choice to description). Each choice string is its own key.
* Groq limits ship as 10 requests/minute and 100/day per model (the announced 14 December numbers). The admin can raise them.
* Packet reviews of published packets are allowed.

## PDF fonts
`share/backend/ScienceBowl.cls` (the copy the backend uses) loads matching maths with each font:

| | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| serif | Inria Serif + Palatino maths (default, unchanged) | Linux Libertine | Palatino | Times | Charter |
| sans | Fira Sans | Source Sans | Lato | CM Bright | Iwona |

The backend copy also fixes a bug in the default font. The Inria Serif loader passed `##` parameters through `\IfFileExists`, which the LaTeX kernel rejects, so it now lives in its own `\sb@loadinria` macro and behaves the same. `\compile{}` needs TeX Live 2023 or later (it uses `\clist_set:Ne`), so the Modal image is Debian trixie (TeX Live 2024). `share/docs/ScienceBowl.cls` is still the file you supplied. Copy the backend version over it if you want them to match.

## Hosting
* Setup signs in to Modal in a temporary login (`setup.ps1`, `modal.ps1`) so another Modal account on the same computer is never used.
* Modal workspace budget: $30 (spec §1.2, updated). Modal Volumes now include 1 TiB a month free, so the storage allowance defaults to 1000 GiB.
* The nightly backup, image clean-up and July 1 rollover run as one scheduled job, because Modal's free plan allows five.
