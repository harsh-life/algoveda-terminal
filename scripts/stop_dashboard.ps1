# Closes an Algoveda dashboard already listening on its port, and nothing else.
$port = if ($env:ALGOVEDA_PORT) { [int]$env:ALGOVEDA_PORT } else { 4177 }
foreach ($c in Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId = $($c.OwningProcess)"
  if ($p.Name -eq "node.exe" -and $p.CommandLine -match "dashboard[\\/]server\.mjs") {
    Stop-Process -Id $p.ProcessId -Force
    Write-Output "  Closed the dashboard that was already running."
    Start-Sleep -Seconds 1
  }
}
