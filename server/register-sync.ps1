# Register only after a manual sync succeeds. Use a trusted, stable release directory.
param([Parameter(Mandatory=$true)][string]$Config)
$ErrorActionPreference = 'Stop'
$configPath = (Resolve-Path -LiteralPath $Config).Path
$scriptPath = Join-Path $PSScriptRoot 'vault.mjs'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$taskName = 'HatchAI Encrypted Backup'
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    throw 'Task already exists. Review it before replacing it.'
}
$arguments = '"{0}" sync "{1}"' -f $scriptPath,$configPath
$action = New-ScheduledTaskAction -Execute $node -WorkingDirectory $PSScriptRoot -Argument $arguments
$login = New-ScheduledTaskTrigger -AtLogOn -User $account
$hourly = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 1)
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -Hidden
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($login,$hourly) -Settings $settings -Principal $principal -Description 'Verify encrypted HatchAI backups in the desktop sync folder while signed in.'
