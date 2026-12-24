# START-SHARING.ps1 — start API + web app + Cloudflare Tunnel, print the public link.
# Safe to run again while already sharing: it detects what's already running.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$logs = Join-Path $root 'logs'
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$cfExe = Join-Path $root 'tools\cloudflared.exe'

function Test-Listen($port) {
  return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

if (-not (Test-Path $cfExe)) {
  Write-Host 'Downloading cloudflared (official Cloudflare binary)...'
  New-Item -ItemType Directory -Path (Split-Path $cfExe) -Force | Out-Null
  Invoke-WebRequest -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $cfExe -UseBasicParsing
}

# --- OpenCode agent (permanent): ensure the background service is up first ---
$ocCli = $null
$ocCandidates = @(
  "$env:APPDATA\rune-opencode.stable\cli\2.6.6-x64-f91d737a6ff1\opencode-cli.exe",
  "$env:APPDATA\ai.opencode.desktop\cli"
)
foreach ($c in $ocCandidates) {
  if (Test-Path $c -PathType Leaf) { $ocCli = $c; break }
  if (Test-Path $c -PathType Container) {
    $hit = Get-ChildItem -LiteralPath $c -Recurse -Filter 'opencode-cli.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($hit) { $ocCli = $hit.FullName; break }
  }
}
if (-not $ocCli) {
  $hit = Get-ChildItem (Join-Path $env:APPDATA 'rune-opencode.stable\cli') -Recurse -Filter 'opencode-cli.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($hit) { $ocCli = $hit.FullName }
}
$agentOk = $false
if ($ocCli) {
  $svcUrl = (& $ocCli service status 2>$null | Out-String).Trim()
  if ($svcUrl -match '^https?://') {
    $agentOk = $true
    Write-Host "OpenCode agent: $svcUrl (v$((& $ocCli --version 2>$null | Out-String).Trim()))"
  } else {
    Write-Host 'OpenCode service not running — starting it...'
    & $ocCli service start 2>&1 | ForEach-Object { Write-Host $_ }
    for ($i = 0; $i -lt 20; $i++) {
      Start-Sleep -Seconds 1
      $svcUrl = (& $ocCli service status 2>$null | Out-String).Trim()
      if ($svcUrl -match '^https?://') { $agentOk = $true; Write-Host "OpenCode agent: $svcUrl"; break }
    }
    if (-not $agentOk) { Write-Host 'WARNING: OpenCode service did not come up — the app will show Agent offline. Start OpenCode desktop once, then re-run.' -ForegroundColor Yellow }
  }
} else {
  Write-Host 'WARNING: opencode-cli.exe not found — agent auto-start skipped. Install/open OpenCode desktop.' -ForegroundColor Yellow
}

if (-not (Test-Listen 8787)) {
  Write-Host 'Starting API (127.0.0.1:8787)...'
  Start-Process node -ArgumentList 'src/index.js' -WorkingDirectory (Join-Path $root 'server') `
    -RedirectStandardOutput (Join-Path $logs 'api.out.log') -RedirectStandardError (Join-Path $logs 'api.err.log') -WindowStyle Hidden
} else { Write-Host 'API already running on 8787.' }

if (-not (Test-Listen 5173)) {
  Write-Host 'Starting web app (0.0.0.0:5173)...'
  Start-Process cmd -ArgumentList '/c npm run dev -- --host 0.0.0.0 --port 5173' -WorkingDirectory (Join-Path $root 'client') `
    -RedirectStandardOutput (Join-Path $logs 'vite.out.log') -RedirectStandardError (Join-Path $logs 'vite.err.log') -WindowStyle Hidden
} else { Write-Host 'Web app already running on 5173.' }

for ($i = 0; $i -lt 30; $i++) {
  if ((Test-Listen 8787) -and (Test-Listen 5173)) { break }
  Start-Sleep -Seconds 1
}

$cfRunning = Get-Process -Name 'cloudflared' -ErrorAction SilentlyContinue
if (-not $cfRunning) {
  Write-Host 'Starting Cloudflare Tunnel...'
  $cfLog = Join-Path $logs 'cloudflared.log'
  if (Test-Path $cfLog) { Remove-Item $cfLog -Force }
  Start-Process $cfExe -ArgumentList 'tunnel','--url','http://127.0.0.1:5173','--no-autoupdate' `
    -RedirectStandardOutput $cfLog -RedirectStandardError (Join-Path $logs 'cloudflared.err.log') -WindowStyle Hidden
  $url = $null
  $errLog = Join-Path $logs 'cloudflared.err.log'
  for ($i = 0; $i -lt 45; $i++) {
    Start-Sleep -Seconds 1
    # cloudflared writes its banner to stderr, so search both log files
    $found = Select-String -Path $cfLog,$errLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $url = $found.Matches[0].Value; break }
  }
  if ($url) { Write-Host ''; Write-Host "PUBLIC LINK: $url" -ForegroundColor Green }
  else { Write-Host 'Tunnel starting... check logs\cloudflared.log for the URL in a few seconds.' -ForegroundColor Yellow }
} else {
  Write-Host 'Cloudflare Tunnel already running.' -ForegroundColor Yellow
  $errLog2 = Join-Path $logs 'cloudflared.err.log'
  $last = Select-String -Path $errLog2 -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -Last 1
  if ($last) { Write-Host ''; Write-Host "PUBLIC LINK: $($last.Matches[0].Value)" -ForegroundColor Green }
}

$lan = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -like '192.168.*' -or $_.IPAddress -like '10.*' } | Select-Object -First 1).IPAddress
if ($lan) { Write-Host "Same-WiFi link: http://$lan`:5173" }
Write-Host 'Local link:    http://127.0.0.1:5173'
Write-Host 'Stop sharing:  run .\STOP-SHARING.ps1'
