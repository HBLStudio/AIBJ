@echo off
setlocal

set "ROOT=C:\Users\28400\Documents\ChatGPT\AIBJ"
set "PWSH=C:\Users\28400\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%PWSH%" set "PWSH=%LocalAppData%\Microsoft\WindowsApps\pwsh.exe"
if not exist "%ROOT%\output" mkdir "%ROOT%\output"

> "%ROOT%\output\admin-readiness-launch.log" echo launch_started=%DATE% %TIME%
>> "%ROOT%\output\admin-readiness-launch.log" echo powershell=%PWSH%

"%PWSH%" -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\AIBJ-admin-readiness.ps1" -OutputPath "%ROOT%\output\admin-readiness-20261118.json"
set "EXITCODE=%ERRORLEVEL%"
>> "%ROOT%\output\admin-readiness-launch.log" echo exit_code=%EXITCODE%

echo.
echo Readiness check finished.
echo Result: %ROOT%\output\admin-readiness-20261118.json
echo.
pause
exit /b %EXITCODE%
