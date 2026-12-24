# Scoop212 - upload local files to GitHub without drag & drop
# Usage:  powershell -ExecutionPolicy Bypass -File .\push-to-github.ps1
# The token is asked in secret (nothing shows while you paste) and is never saved.

Set-Location $PSScriptRoot

Write-Host ""
Write-Host "=== Scoop212 -> GitHub ===" -ForegroundColor Cyan
Write-Host "Paste your GitHub token (github_pat_... or ghp_...), then press Enter."
Write-Host "Nothing appears while you paste: that's normal." -ForegroundColor DarkGray
$sec = Read-Host "Token" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
$token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
$token = $token.Trim()

if (-not $token) {
  Write-Host "No token given. Nothing was sent." -ForegroundColor Red
  exit 1
}

$remote = "https://x-access-token:$token@github.com/aimanelahroussi-wq/lefil-site.git"

function Run-Git([string[]]$gitArgs) {
  $output = & git @gitArgs 2>&1 | ForEach-Object { ($_ -replace [regex]::Escape($token), "***") }
  return $output
}

git config user.name "aimanelahroussi-wq"
git config user.email "aimanelahroussi-wq@users.noreply.github.com"
Run-Git @("checkout", "main") | Out-Null

Write-Host ""
Write-Host "1/3 - Preparing local files..."
git add -A
Run-Git @("diff", "--cached", "--quiet") | Out-Null
if ($LASTEXITCODE -ne 0) {
  Run-Git @("commit", "-m", "chore: update Scoop212 site and automation") | Out-Null
  Write-Host "      Changes committed."
} else {
  Write-Host "      Nothing new to commit."
}

Write-Host "2/3 - Merging with GitHub (keeps articles posted by the bot)..."
$fetchOut = Run-Git @("fetch", $remote, "main")
if ($LASTEXITCODE -eq 0) {
  $rebaseOut = Run-Git @("rebase", "FETCH_HEAD")
  if ($LASTEXITCODE -ne 0) {
    Write-Host "      CONFLICT while merging. Aborting to keep everything safe." -ForegroundColor Red
    Run-Git @("rebase", "--abort") | Out-Null
    $rebaseOut | ForEach-Object { Write-Host "      $_" -ForegroundColor Yellow }
    exit 1
  }
  Write-Host "      OK, merged on top of GitHub."
} else {
  Write-Host "      No remote main yet (first upload). Continuing."
}

Write-Host "3/3 - Uploading to GitHub..."
$pushOut = Run-Git @("push", $remote, "main")
$pushOut | ForEach-Object { Write-Host "      $_" }

if ($LASTEXITCODE -eq 0) {
  Write-Host ""
  Write-Host "OK! Everything is online: https://github.com/aimanelahroussi-wq/lefil-site" -ForegroundColor Green
  Write-Host "Delete the token when you are done (Settings > Developer settings > Personal access tokens)." -ForegroundColor DarkGray
} else {
  Write-Host ""
  Write-Host "UPLOAD FAILED." -ForegroundColor Red
  Write-Host "Check: token pasted completely, permission 'Contents: Read and write' (+ 'Workflows: Read and write' if you edited a workflow file), token not expired, repo 'lefil-site'." -ForegroundColor Yellow
}
Write-Host ""
