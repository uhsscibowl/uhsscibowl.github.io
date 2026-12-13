# Roundshare setup (Windows PowerShell).  Safe to run any number of times: it finds what
# already exists and leaves it alone.  It never recreates or wipes the database, never
# overwrites a Modal secret, and never regenerates the admin code or the pepper.
#
#   powershell -ExecutionPolicy Bypass -File share\backend\setup.ps1
#
# Modal: by default it signs in to Modal in a temporary, separate login (a browser window
# opens: choose the Science Bowl account), and forgets that login when it finishes.  Your
# usual Modal login (~/.modal.toml) is not read or changed.  Pass -UseCurrentModal to use
# the account you are already signed in to instead.
#
# Keys are read from shareackend\keys.env if it exists (never committed; one KEY=value per line:
# TURSO_PLATFORM_TOKEN, GROQ_API_KEY, GEMINI_API_KEY_1 ... GEMINI_API_KEY_10, one per Google project).
# It asks only for what it cannot find:
#   - a Turso Platform API token  (turso.tech -> Settings -> API Tokens -> Create)
#   - a Google AI Studio API key  (aistudio.google.com -> Get API key)
#   - a Groq API key              (console.groq.com -> API Keys)
param(
  [string]$Database = "roundshare",
  [string]$Location = "aws-us-east-1",
  [string]$Origins  = "https://bowl.uhsscienceclub.org",
  [switch]$Rekey,          # re-enter the API keys: rebuilds the `roundshare` secret (the database is untouched)
  [switch]$UseCurrentModal # use the Modal account already signed in, instead of a temporary login
)
$ErrorActionPreference = "Stop"
$env:PYTHONIOENCODING = "utf-8"
$Backend = $PSScriptRoot
$Share   = Split-Path $Backend -Parent
$Repo    = Split-Path $Share -Parent
Set-Location $Repo

function Step($t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Cyan }
function Done($t) { Write-Host "   ok  $t" -ForegroundColor Green }
function Note($t) { Write-Host "   ..  $t" -ForegroundColor Yellow }
function Ask-Secret($prompt) {
  $s = Read-Host -AsSecureString $prompt
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

$KeysFile = Join-Path $Backend "keys.env"
if (Test-Path $KeysFile) {
  foreach ($line in Get-Content $KeysFile) {
    if ($line -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$') { Set-Item -Path "Env:$($Matches[1])" -Value $Matches[2] }
  }
}

# ------------------------------------------------------------------ 1. tools and Modal login
Step "Tools"
if (-not (Get-Command python -ErrorAction SilentlyContinue)) { throw "Install Python 3.11+ from python.org first (tick 'Add to PATH')." }
python -m pip install --quiet --upgrade "modal>=1.1" | Out-Null
Done "python + modal client"

$saved = @{}
foreach ($v in "MODAL_CONFIG_PATH", "MODAL_PROFILE", "MODAL_TOKEN_ID", "MODAL_TOKEN_SECRET") { $saved[$v] = [Environment]::GetEnvironmentVariable($v, "Process") }
$TempConfig = $null
if ($UseCurrentModal) {
  $ConfigPath = if ($env:MODAL_CONFIG_PATH) { $env:MODAL_CONFIG_PATH } else { "$HOME\.modal.toml" }
  if (-not (Test-Path $ConfigPath)) { python -m modal setup }
} else {
  $TempConfig = Join-Path ([IO.Path]::GetTempPath()) ("roundshare-modal-" + [guid]::NewGuid().ToString("N") + ".toml")
  $env:MODAL_CONFIG_PATH = $TempConfig
  foreach ($v in "MODAL_PROFILE", "MODAL_TOKEN_ID", "MODAL_TOKEN_SECRET") { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  $ConfigPath = $TempConfig
  Note "Sign in to the Science Bowl Modal account in the browser window that opens"
  python -m modal setup
  if (-not (Test-Path $TempConfig)) { throw "Modal sign-in did not finish" }
}

try {
$Workspace = (python -m modal profile current).Trim()
Done "Modal workspace: $Workspace"
$answer = Read-Host "   Is '$Workspace' the Science Bowl Modal account? [y/N]"
if ($answer -notmatch '^(y|yes)$') { throw "Stopped: wrong Modal account (nothing was changed)" }

# ------------------------------------------------------------------ 2. Modal secrets (created once, never overwritten)
Step "Secrets"
$secrets = (python -m modal secret list --json | ConvertFrom-Json) | ForEach-Object { $_.Name }

if ($secrets -contains "roundshare-pepper") { Done "roundshare-pepper exists (unchanged)" }
else {
  $bytes = New-Object byte[] 36; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $pepper = [Convert]::ToBase64String($bytes)
  python -m modal secret create roundshare-pepper "ROUNDSHARE_PEPPER=$pepper" | Out-Null
  Done "roundshare-pepper created"
}

if ($secrets -contains "roundshare" -and -not $Rekey) { Done "roundshare exists (unchanged)" }
else {
  # --- Turso, through its Platform API (no Turso CLI needed on Windows)
  $tursoToken = $env:TURSO_PLATFORM_TOKEN
  if (-not $tursoToken) { $tursoToken = Ask-Secret "Turso Platform API token" }
  $H = @{ Authorization = "Bearer $tursoToken" }
  $T = "https://api.turso.tech/v1"
  $orgs = @(Invoke-RestMethod -Headers $H "$T/organizations")
  $org = ($orgs | Select-Object -First 1).slug
  if ($orgs.Count -gt 1) {
    Write-Host "   Turso organizations: $(($orgs | ForEach-Object slug) -join ', ')"
    $pick = Read-Host "   Organization to use [$org]"; if ($pick) { $org = $pick }
  }
  Done "Turso organization: $org"
  $groups = (Invoke-RestMethod -Headers $H "$T/organizations/$org/groups").groups
  if (-not $groups) {
    Invoke-RestMethod -Method Post -Headers $H -ContentType "application/json" -Body (@{ name = "default"; location = $Location } | ConvertTo-Json) "$T/organizations/$org/groups" | Out-Null
    $group = "default"; Done "Turso group 'default' created in $Location"
  } else { $group = @($groups)[0].name; Done "Turso group: $group" }
  try {
    $db = (Invoke-RestMethod -Headers $H "$T/organizations/$org/databases/$Database").database
    Done "database '$Database' exists (unchanged)"
  } catch {
    $db = (Invoke-RestMethod -Method Post -Headers $H -ContentType "application/json" -Body (@{ name = $Database; group = $group } | ConvertTo-Json) "$T/organizations/$org/databases").database
    Done "database '$Database' created"
  }
  $hostname = $db.Hostname
  $dbToken = (Invoke-RestMethod -Method Post -Headers $H "$T/organizations/$org/databases/$Database/auth/tokens?expiration=never&authorization=full-access").jwt

  # every Google key (one per project: the free limits are per project)
  $geminiArgs = @(Get-ChildItem Env: | Where-Object { $_.Name -match '^GEMINI_API_KEY(_\d+)?$' -and $_.Value } |
    ForEach-Object { "$($_.Name)=$($_.Value)" })
  if (-not $geminiArgs) { $geminiArgs = @("GEMINI_API_KEY=" + (Ask-Secret "Google AI Studio API key")) }
  $groq   = $env:GROQ_API_KEY;   if (-not $groq)   { $groq   = Ask-Secret "Groq API key" }

  python -m modal secret create roundshare --force `
    "TURSO_DATABASE_URL=libsql://$hostname" "TURSO_AUTH_TOKEN=$dbToken" "TURSO_DATABASE_NAME=$Database" `
    "TURSO_ORG=$org" "TURSO_PLATFORM_TOKEN=$tursoToken" `
    @geminiArgs "GROQ_API_KEY=$groq" "ROUNDSHARE_ORIGINS=$Origins" | Out-Null
  Done "roundshare secret created ($($geminiArgs.Count) Google key(s))"
}

# ------------------------------------------------------------------ 3. deploy, migrate, admin code
Step "Deploy (the first one builds the TeX image: about 20 minutes)"
python -m modal deploy share/backend/app.py
if ($LASTEXITCODE -ne 0) { throw "modal deploy failed (the previous version, if any, keeps serving)" }
$Url = "https://$Workspace--roundshare-web.modal.run"
Done "API: $Url"
python -m modal run share/backend/manage.py::init
if ($LASTEXITCODE -ne 0) { throw "database init failed" }

# ------------------------------------------------------------------ 4. the site's config
Step "Site"
$config = "// Written by share/backend/setup.ps1: the address of the Modal backend.`nwindow.SHARE_API = `"$Url`";`n"
$path = Join-Path $Share "config.js"
if ((Get-Content $path -Raw -ErrorAction SilentlyContinue) -ne $config) {
  [IO.File]::WriteAllText($path, $config)
  Note "share/config.js updated: commit and push it (git add share/config.js; git commit -m 'Set API'; git push)"
} else { Done "share/config.js already points at $Url" }

# ------------------------------------------------------------------ 5. CI token
Step "GitHub Actions"
$toml = Get-Content $ConfigPath -Raw
$section = [regex]::Match($toml, "(?ms)^\[$([regex]::Escape($Workspace))\](.*?)(^\[|\z)").Groups[1].Value
if (-not $section) { $section = $toml }
$tid = [regex]::Match($section, 'token_id\s*=\s*"([^"]+)"').Groups[1].Value
$tsec = [regex]::Match($section, 'token_secret\s*=\s*"([^"]+)"').Groups[1].Value
if (Get-Command gh -ErrorAction SilentlyContinue) {
  $have = (gh secret list 2>$null) -join "`n"
  if ($have -match "MODAL_TOKEN_ID" -and $have -match "MODAL_TOKEN_SECRET" -and -not $TempConfig) { Done "repository secrets exist (unchanged)" }
  else { $tid | gh secret set MODAL_TOKEN_ID; $tsec | gh secret set MODAL_TOKEN_SECRET; Done "repository secrets set" }
} else {
  Note "Set these two repository secrets (GitHub -> repository -> Settings -> Secrets and variables -> Actions)."
  Note "If they already exist, replace them: this login's token is the one that stays valid."
  Write-Host "      MODAL_TOKEN_ID     = $tid"
  Write-Host "      MODAL_TOKEN_SECRET = $tsec"
}

Step "One manual step"
Note "Modal dashboard -> Settings -> Usage & Billing: set the workspace budget to `$30 (stops work instead of billing)."
Write-Host ""
Done "Setup finished."
}
finally {
  # forget the temporary Modal login; restore whatever was set before
  if ($TempConfig -and (Test-Path $TempConfig)) { Remove-Item -Force $TempConfig; Done "temporary Modal login forgotten" }
  foreach ($v in $saved.Keys) { [Environment]::SetEnvironmentVariable($v, $saved[$v], "Process") }
}
