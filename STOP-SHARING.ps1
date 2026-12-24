# STOP-SHARING.ps1 — stop the tunnel, web app and API started by START-SHARING.ps1.
Get-Process -Name 'cloudflared' -ErrorAction SilentlyContinue | ForEach-Object {
  Write-Host "Stopping cloudflared (PID $($_.Id))..."
  Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}
foreach ($port in 5173, 8787) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "Stopping listener on $port (PID $($_.OwningProcess))..."
    Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
  }
}
Write-Host 'Sharing stopped. The public link no longer works.'
