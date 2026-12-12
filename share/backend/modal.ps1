# Run one Modal command against the Science Bowl account, with a temporary login that is
# forgotten afterwards (your usual ~/.modal.toml is not read or changed).  Run from the repo root:
#
#   powershell -ExecutionPolicy Bypass -File share\backend\modal.ps1 run share/backend/manage.py::reset_admin_code
#
# A browser window opens to sign in.  Everything after the script name is passed to `modal`.
$ErrorActionPreference = "Stop"
$env:PYTHONIOENCODING = "utf-8"
$saved = @{}
foreach ($v in "MODAL_CONFIG_PATH", "MODAL_PROFILE", "MODAL_TOKEN_ID", "MODAL_TOKEN_SECRET") { $saved[$v] = [Environment]::GetEnvironmentVariable($v, "Process") }
$temp = Join-Path ([IO.Path]::GetTempPath()) ("roundshare-modal-" + [guid]::NewGuid().ToString("N") + ".toml")
try {
  $env:MODAL_CONFIG_PATH = $temp
  foreach ($v in "MODAL_PROFILE", "MODAL_TOKEN_ID", "MODAL_TOKEN_SECRET") { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  python -m modal setup
  $ws = (python -m modal profile current).Trim()
  if ((Read-Host "Run on Modal workspace '$ws'? [y/N]") -notmatch '^(y|yes)$') { throw "Stopped (nothing was run)" }
  python -m modal @args
  exit $LASTEXITCODE
} finally {
  if (Test-Path $temp) { Remove-Item -Force $temp }
  foreach ($v in $saved.Keys) { [Environment]::SetEnvironmentVariable($v, $saved[$v], "Process") }
}
