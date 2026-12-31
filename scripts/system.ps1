# What the dashboard's Control page shows about this computer: the battery and the Algoveda scheduled tasks. JSON.
$battery = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$tasks = @(Get-ScheduledTask -TaskName "Algoveda*" -ErrorAction SilentlyContinue | ForEach-Object {
  $i = $_ | Get-ScheduledTaskInfo
  $when = { param($t) if ($t -and $t.Year -gt 2000) { $t.ToUniversalTime().ToString("o") } else { $null } }
  [pscustomobject]@{ name = $_.TaskName; state = "$($_.State)"; result = $i.LastTaskResult; last = (& $when $i.LastRunTime); next = (& $when $i.NextRunTime) }
})
[pscustomobject]@{
  battery = if ($battery) { [pscustomobject]@{ charging = $battery.BatteryStatus -ne 1; percent = $battery.EstimatedChargeRemaining } } else { $null }
  tasks = $tasks
} | ConvertTo-Json -Depth 4 -Compress
