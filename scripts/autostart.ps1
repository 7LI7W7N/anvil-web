# Start Anvil at Windows logon, hidden, so the phone URL works after every reboot without a terminal.
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1            # install (or update) the task
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Remove    # remove it
# Log: ~\.omp\agent\anvil-web\server.log
param([switch]$Remove)
$ErrorActionPreference = "Stop"
$name = "omp-anvil"
if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  "Removed scheduled task $name."
  return
}
$repo = Split-Path -Parent $PSScriptRoot
$bun = (Get-Command bun -ErrorAction Stop).Source
$log = Join-Path $env:USERPROFILE ".omp\agent\anvil-web\server.log"
$cmd = "Set-Location -LiteralPath '$repo'; & '$bun' run start *>> '$log'"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -Command `"$cmd`""
# Task Scheduler wants DOMAIN\user; a bare $env:USERNAME is rejected ("The parameter is incorrect").
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
# No time limit (the server runs all session); restart if it crashes.
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description "omp-anvil web UI on 127.0.0.1:4141" -Force | Out-Null
"Installed scheduled task ${name}: starts '$bun run start' in $repo at logon. Log: $log"
