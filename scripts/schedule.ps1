# Sets up (or with -Remove, deletes) the Windows tasks that keep Algoveda and its website up to date.
#   npm run schedule                                   set up, or set up again
#   powershell -File scripts\schedule.ps1 -At 20:30    another time for the evening job
#   -IfMissing only adds what is not there yet. The tasks run while you are signed in.
param([string]$At = "19:00", [switch]$Remove, [switch]$IfMissing)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$names = "Algoveda evening job", "Algoveda news database", "Algoveda website sync", "Algoveda weekly model test", "Algoveda US data", "Algoveda morning record"

if ($Remove) {
  foreach ($name in $names) {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
      Unregister-ScheduledTask -TaskName $name -Confirm:$false
      Write-Output "Removed the task '$name'."
    }
  }
  return
}

$node = (Get-Command node).Source

# -IfMissing normally leaves tasks alone, but when this script has changed since it last set them up they are set up
# again, so a fix here reaches this computer. A task switched off stays off and the evening job keeps its time
$stampFile = Join-Path $root "state\schedule.version"
$stamp = (Get-FileHash $PSCommandPath).Hash
$off = @(Get-ScheduledTask -TaskName $names -ErrorAction SilentlyContinue | Where-Object State -eq "Disabled" | ForEach-Object TaskName)
if ($IfMissing -and (-not (Test-Path $stampFile) -or (Get-Content $stampFile -Raw).Trim() -ne $stamp)) {
  $IfMissing = $false
  $old = Get-ScheduledTask -TaskName "Algoveda evening job" -ErrorAction SilentlyContinue
  if ($old -and $old.Triggers[0].StartBoundary) { $At = ([datetime]$old.Triggers[0].StartBoundary).ToString("HH:mm") }
}
# $hours = 0 means no time limit
function Add-Task($name, $script, $trigger, $about, $hours = 1) {
  if ($IfMissing -and (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue)) { return }
  # conhost --headless keeps a console window from appearing
  $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument "--headless `"$node`" --import tsx $script" -WorkingDirectory $root
  # StartWhenAvailable: a run missed because the PC was off happens at the next chance
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours $hours)
  if ($hours -eq 0) { $settings.WakeToRun = $true } # the evening job wakes a sleeping computer too
  if ((Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue).State -eq "Running") { return }
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description $about -Force | Out-Null
  Write-Output "Scheduled '$name'. Next run: $((Get-ScheduledTaskInfo -TaskName $name).NextRunTime)"
}

Add-Task "Algoveda evening job" "src\jobs\evening.ts" (New-ScheduledTaskTrigger -Daily -At $At) "Algoveda: fresh prices, headlines, forecasts, practice portfolios. Log in $root\logs" 0
# these two need the Supabase keys
$env_ = Join-Path $root ".env"
if ((Test-Path $env_) -and (Select-String -Path $env_ -Pattern "^SUPABASE_SERVICE_ROLE_KEY=." -Quiet)) {
  Add-Task "Algoveda news database" "src\pulse\main.ts" (New-ScheduledTaskTrigger -Daily -At "08:00") "Algoveda: news, prices and digest into Supabase"
  $every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 30)
  Add-Task "Algoveda US data" "src\sync\us.ts --fresh" (New-ScheduledTaskTrigger -Daily -At "08:15") "Algoveda: US prices after their close, US news and SEC contact"
  Add-Task "Algoveda website sync" "src\sync\snapshot.ts --unless-dashboard" $every "Algoveda: refreshes the website while the dashboard is closed"
}

# before the market opens: writes down the model's picks, places nothing. Wakes a sleeping computer
if (Test-Path (Join-Path $root "bhav\cm*.csv")) {
  $name = "Algoveda morning record"
  if (-not ($IfMissing -and (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue))) {
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument "--headless cmd /c `"$root\scripts\morning.cmd`"" -WorkingDirectory $root
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 4)
    Register-ScheduledTask -TaskName $name -Action $action -Trigger (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At "08:15") -Settings $settings -Description "Algoveda: the intraday model's picks, written before the open. Record in $root\state\morning_record.csv" -Force | Out-Null
    Write-Output "Scheduled '$name'. Next run: $((Get-ScheduledTaskInfo -TaskName $name).NextRunTime)"
  }
}

# needs the Kaggle key in your user folder; Saturday, after the week's last prices are out
if (Test-Path "$env:USERPROFILE\.kaggle\*") {
  $name = "Algoveda weekly model test"
  if (-not ($IfMissing -and (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue))) {
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument "--headless cmd /c `"$root\scripts\weekly_picks.cmd`"" -WorkingDirectory $root
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 3)
    Register-ScheduledTask -TaskName $name -Action $action -Trigger (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Saturday -At "10:00") -Settings $settings -Description "Algoveda: records and scores the GPU model's weekly list. Log in $root\state\weekly_picks.log" -Force | Out-Null
    Write-Output "Scheduled '$name'. Next run: $((Get-ScheduledTaskInfo -TaskName $name).NextRunTime)"
  }
}

foreach ($name in $off) { Disable-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue | Out-Null }
New-Item -ItemType Directory -Force (Split-Path $stampFile) | Out-Null
Set-Content $stampFile $stamp
