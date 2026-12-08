# Dan Karting - one-line install of the timing bridge on a Windows PC.
# Paste in PowerShell or cmd:
#   powershell -ExecutionPolicy Bypass -c "[Net.ServicePointManager]::SecurityProtocol='Tls12';irm https://raw.githubusercontent.com/dankarting/dan-karting/refs/heads/claude/project-thread-p5iylp/bridge/windows/install.ps1|iex"
# Downloads dk-bridge.exe + helper .cmd files to %USERPROFILE%\DanKarting\bridge,
# keeps an existing bridge.json, then runs "dk-bridge.exe install"
# (starts with Windows + desktop icon, and starts now).

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$base = 'https://raw.githubusercontent.com/dankarting/dan-karting/refs/heads/claude/project-thread-p5iylp/bridge/windows'
$dir  = Join-Path $env:USERPROFILE 'DanKarting\bridge'

Write-Host ''
Write-Host '=== Dan Karting - installing the timing bridge ===' -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $dir | Out-Null

# An older bridge (or the old rentix-bridge.ps1) would hold port 8787 and lock the exe.
Get-Process dk-bridge -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

foreach ($f in 'dk-bridge.exe', 'install.cmd', 'find.cmd', 'test.cmd', 'simulator.cmd') {
    Write-Host "downloading $f ..."
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$f" -OutFile (Join-Path $dir $f)
}
Get-ChildItem $dir | Unblock-File -ErrorAction SilentlyContinue

Write-Host "OK  files are in $dir" -ForegroundColor Green
Write-Host 'Starting the bridge in a new window (leave it open).'
Write-Host 'If Windows Firewall asks about dk-bridge, you can click Allow.'
Start-Process -FilePath (Join-Path $dir 'install.cmd') -WorkingDirectory $dir
Write-Host ''
Write-Host 'Done. Now open the staff page on THIS computer: https://dankarting.github.io/dan-karting/?staff' -ForegroundColor Green
