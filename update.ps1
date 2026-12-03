# Auto-update from GitHub. Called by start.bat on every launch.
# Downloads the newest version only when GitHub has a newer commit.
# Never touches: data\ (settings, API key, bot memory), logs\, node_modules\
# Any failure (no internet, GitHub down) -> keep the current version and start normally.
param([string]$Dir = $PSScriptRoot)

$ErrorActionPreference = 'Stop'
$Repo = 'RaGGame/AI-viewer-chat'
$Branch = 'main'
$ShaFile = Join-Path $Dir '.update-sha'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

try {
  $headers = @{ 'User-Agent' = 'ai-viewer-chat-updater'; 'Accept' = 'application/vnd.github+json' }
  $info = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/commits/$Branch" -Headers $headers -TimeoutSec 8
  $remote = [string]$info.sha
  if (-not $remote) { throw 'no sha' }
  $local = ''
  if (Test-Path $ShaFile) { $local = (Get-Content $ShaFile -Raw).Trim() }
  if ($remote -eq $local) {
    Write-Host '  [update] Already up to date.'
    exit 0
  }

  Write-Host '  [update] New version found. Downloading...'
  $tmp = Join-Path $env:TEMP ('ai-viewer-chat-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $zip = Join-Path $tmp 'src.zip'
  Invoke-WebRequest -Uri "https://codeload.github.com/$Repo/zip/$remote" -OutFile $zip -UseBasicParsing -TimeoutSec 60 -Headers @{ 'User-Agent' = 'ai-viewer-chat-updater' }
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  $src = Get-ChildItem -Path $tmp -Directory | Select-Object -First 1
  if (-not $src -or -not (Test-Path (Join-Path $src.FullName 'server.mjs'))) { throw 'downloaded files look wrong' }

  $keep = @('data', 'logs', 'node_modules', '.git', '.update-sha')
  Get-ChildItem -Path $src.FullName -Force | Where-Object { $keep -notcontains $_.Name } | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $Dir -Recurse -Force
  }
  Set-Content -Path $ShaFile -Value $remote -Encoding ASCII
  Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host '  [update] Updated to the newest version.'
  exit 10
} catch {
  Write-Host ('  [update] Skipped (' + $_.Exception.Message + '). Starting the current version.')
  exit 0
}
