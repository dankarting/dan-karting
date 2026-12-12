# Dan Karting - one-line install of the timing bridge on a Windows PC.
# Paste in PowerShell or cmd:
#   powershell -ExecutionPolicy Bypass -c "[Net.ServicePointManager]::SecurityProtocol='Tls12';irm https://raw.githubusercontent.com/dankarting/dan-karting/refs/heads/claude/project-thread-p5iylp/bridge/windows/install.ps1|iex"
#
# Downloads dk-bridge.exe to %USERPROFILE%\DanKarting\bridge, puts a "Dan Karting bridge"
# icon on the desktop and starts the bridge now. It does NOT start by itself when Windows
# starts (owner's choice): after a restart, staff open it from the desktop icon.
# Running the line again updates the bridge (bridge.json settings are kept) and removes
# any old auto-start entry.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$base = 'https://raw.githubusercontent.com/dankarting/dan-karting/refs/heads/claude/project-thread-p5iylp/bridge/windows'
$dir  = Join-Path $env:USERPROFILE 'DanKarting\bridge'
$exe  = Join-Path $dir 'dk-bridge.exe'

Write-Host ''
Write-Host '=== Dan Karting - installing the timing bridge ===' -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $dir | Out-Null

# Close a running bridge so the exe can be replaced.
Get-Process dk-bridge -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

foreach ($f in 'dk-bridge.exe', 'find.cmd', 'test.cmd', 'simulator.cmd', 'Start-Y.cmd') {
    Write-Host "downloading $f ..."
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$f" -OutFile (Join-Path $dir $f)
}
Get-ChildItem $dir | Unblock-File -ErrorAction SilentlyContinue

# No auto-start: remove the Startup-folder entry an older install made.
$startup = [Environment]::GetFolderPath('Startup')
$desktop = [Environment]::GetFolderPath('Desktop')
Remove-Item (Join-Path $startup 'DanKarting-bridge.cmd') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $desktop 'DanKarting-bridge.cmd') -Force -ErrorAction SilentlyContinue
if (Get-ScheduledTask -TaskName 'DanKarting Bridge' -ErrorAction SilentlyContinue) {
    Write-Host '!!  an auto-start task "DanKarting Bridge" exists; remove it in Task Scheduler.' -ForegroundColor Yellow
}

# Desktop icon: opens the bridge in a window. Staff click it after turning the computer on.
$run = "@echo off`r`ntitle Dan Karting - timing bridge (keep this window open)`r`ncd /d `"$dir`"`r`n`"$exe`" run`r`npause`r`n"
$icon = Join-Path $desktop 'Dan Karting bridge.cmd'
Set-Content -Path $icon -Value $run -Encoding ASCII
Set-Content -Path (Join-Path $dir 'start.cmd') -Value $run -Encoding ASCII

Write-Host "OK  files are in $dir" -ForegroundColor Green
Write-Host 'OK  desktop icon: "Dan Karting bridge" (click it to start the bridge after the computer turns on).'
Write-Host '    The bridge does NOT start by itself with Windows.'
Write-Host 'Starting the bridge now in a new window (leave it open).'
Start-Process -FilePath $icon -WorkingDirectory $dir
Write-Host ''
Write-Host 'Done. Open the staff page on THIS computer: https://dankarting.github.io/dan-karting/?staff' -ForegroundColor Green
