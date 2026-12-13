# Commands (PowerShell)

Run these from the repository root (`bowl`).

`msb` below stands for:

```powershell
powershell -ExecutionPolicy Bypass -File share\backend\modal.ps1
```

That runs one Modal command on the Science Bowl account through a temporary login: a browser window opens, and the login is forgotten afterwards. If your usual Modal login already is the Science Bowl account, you can type `modal` instead.

## Everyday

| To | Run |
|---|---|
| Change the AI prompts | Ask Claude in chat (the prompts are built in `share/backend/roundshare/prompts.py`). |
| Change the subcategories | Edit `share/docs/Subcategories.json`, then commit and push. CI tests and redeploys. |
| Change the tutorial | Edit `share/tutorial.md`, then commit and push. GitHub Pages rebuilds the site. |
| Change site code | Commit and push. Pages serves `share/`; CI redeploys the backend when `share/backend/` changes. |
| New admin code (prints it once) | `msb run share/backend/manage.py::reset_admin_code` |

## Setup and keys

| To | Run |
|---|---|
| First setup, or check that everything exists (safe to rerun) | `powershell -ExecutionPolicy Bypass -File share\backend\setup.ps1` |
| Replace the Gemini, Groq or Turso keys | Edit `share\backend\keys.env` (see "The keys file" below), then `powershell -ExecutionPolicy Bypass -File share\backend\setup.ps1 -Rekey` |
| Deploy by hand (CI normally does it) | `msb deploy share/backend/app.py` |
| Apply database migrations by hand | `msb run share/backend/manage.py::migrate` |

## Backups and recovery

| To | Run |
|---|---|
| List the nightly backups (the last 7 are kept) | `msb run share/backend/manage.py::backups` |
| Restore a backup (replaces the database) | `msb run share/backend/manage.py::restore --name 2026-12-11.sql --confirm roundshare` |
| Wipe the database and start over | `msb run share/backend/manage.py::reset_database --confirm roundshare` |
| Void every code at once (new pepper) | `msb secret create roundshare-pepper ROUNDSHARE_PEPPER=<any long random text> --force`, then `msb deploy share/backend/app.py`, then `msb run share/backend/manage.py::reset_admin_code` |

## Checking things

| To | Run |
|---|---|
| Which AI models answer, and how fast | `msb run share/backend/diag.py::ai` |
| Database and shared-state round-trip times | `msb run share/backend/diag.py::db` |
| Run the backend tests in the TeX image | `msb run share/backend/ci.py::selftest` |
| Re-render the font buttons in Settings | `msb run share/backend/ci.py::previews` |
| Run the site locally | `pip install -r share/backend/requirements-dev.txt`, then `python share/backend/dev.py` and, in a second terminal, `python -m http.server 8000`. Open `http://localhost:8000/share/?api=http://localhost:8787`. |

## The keys file

`share\backend\keys.env` holds every key in one place. Git ignores it, so it is never committed. Write one `NAME=value` per line, with no quotes or spaces around `=`:

```
TURSO_PLATFORM_TOKEN=...
GROQ_API_KEY=...
GEMINI_API_KEY_1=...
GEMINI_API_KEY_2=...
GEMINI_API_KEY_10=...
MODAL_PROFILE=tmthychn527
```

Use one Google key per Google Cloud project, numbered from 1. Google's free limits are per project, so each key adds its own allowance (Gemini 4 Hydrogen: 20 requests a day per project). `setup.ps1 -Rekey` reads the file and stores every key in the Modal secret.
