# Open questions

My recommendation for each question is in **[brackets]**. Reply only where you disagree; anything left unanswered gets the bracketed default.

> My answers are in these blockquotes; if a question doesn't have answers, take the default.

## A. Free-tier findings (checked against the live pages on 2026-12-11)

1. **Modal needs a card.** Modal's billing guide says: "you must have a payment method on file in order to use Modal." That conflicts with spec §1.2, "No billing account or payment method is attached to any service." The $30 monthly credit is unchanged, and the backend guards (95% trip) would still keep spending at $0. Options: (a) put a card on Modal and rely on the guards plus a Modal workspace spend limit set to $0 or the lowest value allowed; (b) replace Modal (for example with a different host for the endpoints and TeX). **[a]** If you choose (a), I'll reword §1.2.
2. **Modal Volumes now include 1 TiB of storage free each month.** That makes the 20 GiB storage allowance and the `Storage almost full` banner almost moot. Keep the allowance setting and banner anyway, with the default raised to 1000 GiB? **[yes]**
3. **Modal Starter allows only 5 deployed crons.** The nightly backup, the image clean-up and the July 1 rollover will run as a single nightly cron. **[ok]**
4. **Gemini 4 Hydrogen shows no free-tier limits.** The rate-limits page lists it only under the paid Batch tiers. The spec's 5 RPM, 250k TPM and 20/day may be a free quota shown only inside AI Studio, or there may be no free quota at all. Before building, could you open AI Studio → Rate limits for your project and tell me the Hydrogen row and the `gemma-4-31b-it` row? Gemma is also missing from the public page. If Hydrogen isn't free, what should packet review do? (a) hide the button; (b) run review on Gemma 4 31B, splitting the packet across several requests to fit 16k TPM; (c) run it on Groq. **[b]**

> My numbers are right for the free tier: Gemini 4 Hydrogen is (RPM, TPM, RPD) 5, 250K, and 20, while Gemma 4 31B is 30, 16K, and 14.4K. I successfully ran both, and since it might help, I provided what the responses look like. (Note that this is in a separate terminal, and I still need to use PowerShell for everything you give me.)
> $ curl "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent" \
>   -H 'Content-Type: application/json' \
>   -H 'X-goog-api-key: ...' \
>   -X POST \
>   -d '{
>     "contents": [
>       {
>         "parts": [
>           {
>             "text": "..."
>           }
>         ]
>       }
>     ]
>   }'
> {
>   "candidates": [
>     {
>       "content": {
>         "parts": [
>           {
>             "text": "...",
>             "thoughtSignature": "..."
>           }
>         ],
>         "role": "model"
>       },
>       "finishReason": "STOP",
>       "index": 0
>     }
>   ],
>   "usageMetadata": {
>     "promptTokenCount": 44,
>     "candidatesTokenCount": 2124,
>     "totalTokenCount": 3406,
>     "promptTokensDetails": [
>       {
>         "modality": "TEXT",
>         "tokenCount": 44
>       }
>     ],
>     "candidatesTokensDetails": [
>       {
>         "modality": "TEXT",
>         "tokenCount": 2124
>       }
>     ],
>     "thoughtsTokenCount": 1238,
>     "serviceTier": "standard"
>   },
>   "modelVersion": "gemini-4-hydrogen",
>   "responseId": "..."
> }
> $ curl "https://generativelanguage.googleapis.com/v1beta/models/gemma-4-31b-it:generateContent"   -H 'Content-Type: application/json'   -H 'X-goog-api-key: ...'   -X POST   -d '{
>     "contents": [
>       {
>         "parts": [
>           {
>             "text": "..."
>           }
>         ]
>       }
>     ]
>   }'
> {
>   "candidates": [
>     {
>       "content": {
>         "parts": [
>           {
>             "text": "...",
>             "thought": true
>           },
>           {
>             "text": "..."
>           }
>         ],
>         "role": "model"
>       },
>       "finishReason": "STOP",
>       "index": 0
>     }
>   ],
>   "usageMetadata": {
>     "promptTokenCount": 10,
>     "candidatesTokenCount": 1200,
>     "totalTokenCount": 1692,
>     "promptTokensDetails": [
>       {
>         "modality": "TEXT",
>         "tokenCount": 10
>       }
>     ],
>     "thoughtsTokenCount": 482,
>     "serviceTier": "standard"
>   },
>   "modelVersion": "gemma-4-31b-it",
>   "responseId": "..."
> }


5. Gemini Decision 1: free tier 200 RPM, 50k TPM, 10k RPD. This matches the spec.
6. Turso: 5 GB, 500 M reads, 10 M writes and 100 databases. This matches the spec. The page also says free-plan databases are **blocked** once any limit is exceeded, rather than billed, which helps.
7. **Groq:** the docs currently show 30 RPM, 1k RPD, 8k TPM and 200k TPD for `gpt-oss-120b`, `gpt-oss-20b` and `qwen/qwen3.8-27b`, which matches the spec. I found **no official notice** of the 14 December drop to 10/min and 100/day; the only source is a third-party blog. Should the defaults ship with the post-Dec-14 numbers anyway, to be safe? The admin can raise them. **[yes]**

## B. Look and structure

8. `/NASTI1/style.css` doesn't exist. Which should I copy from: `/index.html`'s inline style (Bricolage Grotesque, JetBrains Mono, paper `#f7f3ea`, 2px ink borders), `NASTI1/info/styles.css`, or `NASTI1/tournament.css`? All three share the same tokens. **[index.html + NASTI1/info/styles.css]**
9. Should the fonts be self-hosted, copying `NASTI1/fonts/*.woff2` into `share/fonts/`, rather than loaded from Google Fonts? KaTeX would be self-hosted too. **[self-host everything]**
10. What does "2010s vibe" mean to you? (a) early-2010s flat/Metro: solid colour tiles, hard edges softened by rounding, big icon tiles; (b) Bootstrap 2/3 era: segmented button groups, badges, tabbed panels and wells; (c) Web 2.0 stickers: thick outlines, tab folders and a ribbon-like shelf. **[a mix of b's segmented controls and tabs with c's folder tabs and "shelf" for packets]**
11. Should I support dark mode? **[no]**
12. Phones: the editor (drag-and-drop rail, toolbar) is designed for desktop and tablet. On phones, should everything work in a stacked, less comfortable layout, or should phones be view/export/leaderboard only? **[everything works, stacked]**
13. Routing: should the site use hash URLs (`/share/#/p/42`, `/share/#/q/k3m9x2qa`) so links to a packet or question can be pasted in Discord and survive GitHub Pages without a 404 trick? **[yes]**
14. Should a top-level nav strip carry icon tabs for Packets, Search, Leaderboard and Settings, with the username and sign-out on the right? Captains would also get a People icon (roster). **[yes]**

## C. People and permissions

15. Roster screen for captains: should usernames be addable in bulk (paste several, one per line) with the codes shown once in a table plus a ⬇ CSV of username,code? Or one at a time? **[bulk + ⬇ CSV]**
16. Can a captain demote another captain of their school, or themselves? The spec gives demotion to the admin only. **[admin only, as spec]**
17. Spec §3.3: captains can reassign the author to members of the owning school or a granted school. Should individually granted people also be eligible? **[yes]** And free-floating people? **[only if individually granted]**
18. Can students see their own school's roster (usernames only)? **[no; the roster is captain-only]**

> Wouldn't students be able to see it anyway through the leaderboard? The leaderboard has appropriate filtering, right? And I think it's safe for this to be public.

19. Admin publishing a community packet: same audience picker as captains? **[yes]**
20. When a person is deleted, should their pending edit grants and audience entries be removed? **[yes, silently: they're gone from every list anyway]**

> Wait, pending edit grants? I thought it would just be immediate, like they instantly see it on their dashboard. But no, don't delete: deletion pretty much just removes their login token and freezes their account, but to make sure it's possible to undelete them, then keep all information. (This only applies if it's individually shared with them, and so that won't be much.)

21. When the owning school's captains change the audience of a published packet, does the owning school always keep view access? **[yes, always]**

> Oh one thing I forgot to make clear: captains can also restrict edit access (or view access of a published packet) so that not everyone in their school has access, and even not every captain (as long as one captain has access, they can remomve each other). For instance, they're writing a practice.

## D. Packets

22. Can a captain delete a **published** packet, or must they unpublish it first? **[must unpublish first; then delete is the normal flow with `Export first?`]**
23. Tags: global across schools (spec schema) and visible to everyone who can see the packet? Should a tag be deleted automatically once no packet uses it? Can captains rename tags? **[global; auto-delete when unused; no rename]**
24. Which subject does a new question (+TU, +B, add pair) get? **[the subject of the question above it; Biology if the packet is empty]** Which kind? **[SA]**
25. Should "add pair" add a TU+B with the same subject, appended at the end of the packet or after the selected row? **[after the selected row; at the end if none is selected]**
26. Preload: is there any cap on N? **[none]** Is the random subject drawn per pair (spec) rather than balanced? **[per pair, as spec]**
27. Should the packet shelf have sort and filter controls beyond the tabs, such as by tag, level or season? **[filter chips for tag and level only; search covers the rest]**
28. "Shared with me" tab: does it include packets whose access comes through a school grant as well as a personal grant? **[yes, both]**

## E. Editor

29. Leaving a packet within the site (in-app navigation) with unsaved changes: should a small two-button dialog appear (✓ discard / ✕ stay, icon-only)? **[yes]**
30. Should the move-to drawer list only packets you can edit and that are unpublished? **[yes]**
31. Subject dot colours: Bio green, Chem orange, ESS brown, Phys blue (distinct from `#0b5394`), Math purple-red, Energy yellow-amber, custom grey. **[ok, I'll pick accessible shades]**

> Wait actually I'd prefer to have no subject dot colours (too confusing and cluttered).

32. Should there be a per-question "who wrote this" display on the card (author and contributors as small pills)? **[yes, small, in the card footer]**
33. Streaming check locks the question. While the stream runs, can the person still navigate away from the card? **[yes]**
34. Should the Lint toggle default to on for new people? **[on]**

## F. Import

35. Should pasting rich text (from Google Docs or Word) keep bold/italic as `**…**`/`*…*` so the local parser can find bold guides like `**[f of t]**`? A plain-text paste loses them. **[yes]**
36. Should file upload be allowed for the text parser, beyond paste? (a) none, paste only; (b) `.txt`/`.md`; (c) also `.docx`, converted in the browser; (d) also `.pdf`. **[c]**
37. Where does Import live: a ⬆ button in the packet editor's top bar (importing into that packet), plus a ⬆ card on the shelf for captains' "one new packet per round" CSV/TeX import? **[yes]**

## G. AI

38. Per-person daily token budget: same for captains and students? **[same]**
39. Should the check also run when the person has no budget left but Groq still has free capacity? **[no; the personal budget applies to every provider]**
40. If the classification suggests a subcategory that is already set, should the pill be hidden? **[hidden]**
41. Is a packet review allowed on a published packet? It can't be edited, but its captains might still want to see the review. **[yes]**

## H. Export, PDF, settings

42. Font pills (§10.4): should each pill show **"Aa"** in its font, or the font's name? These are web subsets of Inria Serif, Gentium, Libre Caslon, Almendra, Venturis Old, Gillius, Biolinum, Go Sans, Libre Franklin and Comic Neue. Several of them are not on Google Fonts, so I'd self-host tiny subsets. **["Aa"; name in the tooltip]**

> Those were just available fonts that I found on LaTeX/CTAN, so feel free to get your own list of fonts if you cannot find them. I like Inria Serif, so make sure that that font or something very similar to it is available; for the other ones, feel free to choose whatever as long as it has good math support and wouldn't just look weird.

43. Venturis Old and Gillius: if I can't find a web-licensed file, may the pill fall back to an image rendered from the PDF? **[yes]**
44. Should the export dialog's override controls be the same set as Settings, collapsed behind a ⚙ in the dialog? **[yes]**
45. PDF filename: `<school-slug>-<packet-slug>.pdf` (the CSV `round`)? **[yes]** Bulk ZIP name: `packets-<YYYY-MM-DD>.zip`? **[yes]**
46. Copy the bundled `ScienceBowl.py` and `.cls` into `share/backend/` as-is. If I find a bug in them while testing, should I tell you rather than fix it? **[tell you, and fix only with your OK]**

## I. Setup and CI

47. The frontend must know the Modal URL (`https://<workspace>--<app>.modal.run`), which includes your Modal workspace name and will be public in the static site. Is that ok? **[yes]** What app name? **[`roundshare`]**
48. CORS: allow only `https://bowl.uhsscienceclub.org` plus `http://localhost:*` for local testing? **[yes]**
49. Turso database name **[`roundshare`]** and region **[closest to Modal's default, us-east]**.
50. The setup script writes `share/config.js` (the API URL) and asks you to commit it. Should it instead commit and push by itself? **[asks you; the script never pushes]**
51. GitHub secrets: should the script set `MODAL_TOKEN_ID`/`MODAL_TOKEN_SECRET` with the `gh` CLI (which you'd need installed and logged in), or print them for you to paste into repository settings? **[`gh` if present, else print]**
52. Do you already have Python 3.11+, `gh`, the Turso CLI (on Windows it runs in WSL, or I'd use the Turso Platform API from Python instead) and the Modal CLI? **[I'll assume only Python; the script installs `modal` with pip and talks to Turso through its HTTP API, so no WSL is needed]**

> I'd prefer to just use the PowerShell terminal (like the one built into VS Code). You're free to run anything and look at anything as well (so in theory you can install and set up anything not there), even my API keys (there's nothing stopping you from looking at the environment variables, right?).

## J. Process

53. Commits: my saved note says to commit and push finished work to `main` without asking. For something this large, should I instead work on a branch (`share-roundshare`) and leave merging to you? **[branch]**

> No, you can do everything.

54. Testing: I'll run the backend tests (CSV ⇄ TeX round trip, one PDF compile) in CI and locally where possible. Should I also add a local "dev mode" that runs the frontend against a local backend and a local SQLite file? **[yes; no extra setup for you]**
