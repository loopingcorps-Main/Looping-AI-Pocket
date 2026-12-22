@echo off
setlocal
cd /d "%~dp0"
set "POCKET_ROOT=%CD%"
set "POCKET_NODE=%POCKET_ROOT%\runtime\node-win-x64\node.exe"
set "POCKET_SERVER=%POCKET_ROOT%\runtime\browser-full\bootstrap.cjs"
if not exist "%POCKET_ROOT%\pocket.manifest.json" goto missing
if not exist "%POCKET_NODE%" goto missing
if not exist "%POCKET_SERVER%" goto missing
if not exist "%POCKET_ROOT%\temp\browser-full" mkdir "%POCKET_ROOT%\temp\browser-full"
if not exist "%POCKET_ROOT%\temp\browser-full" goto missing
set "TEMP=%POCKET_ROOT%\temp\browser-full"
set "TMP=%TEMP%"
set "TMPDIR=%TEMP%"
set "NODE_OPTIONS="
set "NODE_PATH="
echo Starting Looping AI Pocket Personal on this USB...
echo Keep this window open while you use the local browser application.
"%POCKET_NODE%" "%POCKET_SERVER%" "%POCKET_ROOT%" --owner-approved-personal-test
if errorlevel 1 goto failed
exit /b 0
:missing
echo The portable Pocket runtime or workspace is incomplete.
pause
exit /b 1
:failed
echo Pocket could not start or close. Check the displayed error.
pause
exit /b 1
