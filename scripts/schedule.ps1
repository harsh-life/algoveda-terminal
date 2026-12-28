# Sets up (or with -Remove, deletes) the Windows task that runs the evening job every day.
#   npm run schedule                                   19:00 every day
#   powershell -File scripts\schedule.ps1 -At 20:30    another time
param([string]$At = "19:00", [switch]$Remove)
$ErrorActionPreference = "Stop"
$name = "Algoveda evening job"

if ($Remove) {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Output "Removed the task '$name'."
  } else { Write-Output "There is no task '$name'." }
  return
}

$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node).Source
# conhost --headless keeps a console window from appearing
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument "--headless `"$node`" --import tsx src\jobs\evening.ts" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At $At
# StartWhenAvailable: a run missed because the PC was off happens at the next chance
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description "Algoveda: fresh prices and headlines. Log in $root\logs" -Force | Out-Null
$next = (Get-ScheduledTaskInfo -TaskName $name).NextRunTime
Write-Output "Scheduled '$name' daily at $At. Next run: $next. It runs while you are signed in."
