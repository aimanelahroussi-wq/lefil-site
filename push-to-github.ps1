# LE FIL — envoi des fichiers vers GitHub sans glisser-déposer
# Usage :  powershell -ExecutionPolicy Bypass -File .\push-to-github.ps1
# Le token est demandé en secret (rien ne s'affiche quand tu le colles) et n'est jamais enregistré.

Set-Location $PSScriptRoot

Write-Host ""
Write-Host "=== Envoi LE FIL vers GitHub ===" -ForegroundColor Cyan
Write-Host "Colle ton token GitHub (github_pat_... ou ghp_...), puis appuie sur Entree."
Write-Host "Rien ne s'affiche pendant que tu colles : c'est normal." -ForegroundColor DarkGray
$sec = Read-Host "Token" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
$token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
$token = $token.Trim()

if (-not $token) {
  Write-Host "Aucun token fourni. Rien n'a ete envoye." -ForegroundColor Red
  exit 1
}

$remote = "https://x-access-token:$token@github.com/aimanelahroussi-wq/lefil-site.git"

function Run-Git([string[]]$gitArgs) {
  $output = & git @gitArgs 2>&1 | ForEach-Object { ($_ -replace [regex]::Escape($token), "***") }
  return $output
}

git config user.name "aimanelahroussi-wq"
git config user.email "aimanelahroussi-wq@users.noreply.github.com"

Write-Host ""
Write-Host "1/3 - Recuperation du contenu deja en ligne..."
$fetchOut = Run-Git @("fetch", $remote, "main")
if ($LASTEXITCODE -eq 0) {
  Run-Git @("reset", "--soft", "FETCH_HEAD") | Out-Null
  Write-Host "      OK, contenu en ligne recupere."
} else {
  Write-Host "      Pas de branche main en ligne (premier envoi). On continue."
}

Write-Host "2/3 - Preparation des fichiers..."
git add -A
Run-Git @("diff", "--cached", "--quiet") | Out-Null
if ($LASTEXITCODE -ne 0) {
  $msg = "auto: pipeline RSS + Gemini (GitHub Actions)"
  Run-Git @("commit", "-m", $msg) | Out-Null
  Write-Host "      OK, modifications preparees."
} else {
  Write-Host "      Rien de nouveau a committer."
}

Write-Host "3/3 - Envoi vers GitHub..."
$pushOut = Run-Git @("push", $remote, "main")
$pushOut | ForEach-Object { Write-Host "      $_" }

if ($LASTEXITCODE -eq 0) {
  Write-Host ""
  Write-Host "OK ! Tout est en ligne : https://github.com/aimanelahroussi-wq/lefil-site" -ForegroundColor Green
  Write-Host "Pense a supprimer le token une fois l'envoi termine (Settings > Developer settings > Personal access tokens)." -ForegroundColor DarkGray
} else {
  Write-Host ""
  Write-Host "ECHEC de l'envoi." -ForegroundColor Red
  Write-Host "Verifie : token colle en entier, permission 'Contents: Read and write', token non expire, repo 'lefil-site' choisi." -ForegroundColor Yellow
}
Write-Host ""
