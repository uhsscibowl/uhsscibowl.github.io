# Setup and maintenance (PowerShell)

Run everything from the repository root (`bowl`).

## First time

1. Create three keys. None of these services asks for a card.
   * **Turso**: turso.tech → sign up → Settings → API Tokens → Create. This is a *Platform API token*.
   * **Google AI Studio**: aistudio.google.com → Get API key.
   * **Groq**: console.groq.com → API Keys → Create.
2. **Modal**: modal.com, on the Science Bowl account. Add a card to unlock the $30 monthly credit, then Settings → Usage & Billing → set the workspace budget to **$30**.
3. Run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File share\backend\setup.ps1
   ```
   It opens a browser to sign in to Modal in a **temporary** login (choose the Science Bowl account; your usual Modal login is left alone and the temporary one is forgotten at the end). Then it asks for the three keys and:
   * creates the Turso database `roundshare`;
   * creates the Modal secrets `roundshare` and `roundshare-pepper`;
   * deploys the backend;
   * creates the tables and prints the **admin code** once. Keep it somewhere safe.
4. If it says so, commit `share/config.js`:
   ```powershell
   git add share/config.js; git commit -m "Set roundshare API"; git push
   ```
5. If it prints `MODAL_TOKEN_ID` / `MODAL_TOKEN_SECRET`, add them as repository secrets (GitHub → Settings → Secrets and variables → Actions). After that, every push that changes `share/backend/`, `AIPrompts.md`, `Subcategories.json` or `WebsiteSpecification.md` tests and redeploys the backend by itself.

The script is safe to run again at any time. It never recreates the database, overwrites a secret, or makes a new admin code or pepper.

## Later

Modal commands run against the Science Bowl account through `share\backend\modal.ps1`, which signs in temporarily the same way (a browser window opens each time). Below, `msb` stands for `powershell -ExecutionPolicy Bypass -File share\backend\modal.ps1`.

| Task | Command |
|---|---|
| Edit prompts or subcategories | Edit `share/docs/AIPrompts.md` or `Subcategories.json`, then push. CI redeploys. |
| New admin code | `msb run share/backend/manage.py::reset_admin_code` |
| List nightly backups | `msb run share/backend/manage.py::backups` |
| Restore a backup | `msb run share/backend/manage.py::restore --name 2026-12-11.sql --confirm roundshare` |
| Wipe the database | `msb run share/backend/manage.py::reset_database --confirm roundshare` |
| Rotate the pepper (voids **every** code) | `msb secret create roundshare-pepper ROUNDSHARE_PEPPER=<new random text> --force`, then `msb deploy share/backend/app.py`, then `msb run share/backend/manage.py::reset_admin_code` |
| Change an API key | `powershell -ExecutionPolicy Bypass -File share\backend\setup.ps1 -Rekey` (asks for the keys again; the database is untouched) |
| Re-render the font pills | `msb run share/backend/ci.py::previews` |
| Run locally | `pip install -r share/backend/requirements-dev.txt`, `python share/backend/dev.py`, `python -m http.server 8000`, then open `http://localhost:8000/share/?api=http://localhost:8787` |
