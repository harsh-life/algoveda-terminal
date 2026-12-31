# Holds Windows awake while the program with the given process id is running, then lets go.
# On battery, Windows may still put a "Modern Standby" laptop to sleep, so long jobs want the charger in.
param([Parameter(Mandatory = $true)][int]$ProcessId)
Add-Type -Namespace Win -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
# ES_CONTINUOUS | ES_SYSTEM_REQUIRED
[Win.Power]::SetThreadExecutionState([uint32]'0x80000001') | Out-Null
Wait-Process -Id $ProcessId -ErrorAction SilentlyContinue
