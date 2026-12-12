@echo off
setlocal
set "XHOST=192.168.0.1"
set /p "XHOST=RentiX computer X IPv4 [192.168.0.1]: "
powershell.exe -NoProfile -Command "if ($env:XHOST -notmatch '^([0-9]{1,3}\.){3}[0-9]{1,3}$' -or !([ipaddress]::TryParse($env:XHOST,[ref]$null))) { exit 1 }"
if errorlevel 1 (
 echo Invalid IPv4 address
 pause
 exit /b 1
)
"%~dp0dk-bridge.exe" run -fixed -rentix "%XHOST%" -rentix-port 50000
pause
