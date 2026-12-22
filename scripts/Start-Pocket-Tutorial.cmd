@echo off
setlocal
cd /d "%~dp0"
set "POCKET_ROOT=%CD%"
set "POCKET_EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%POCKET_EDGE%" set "POCKET_EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%POCKET_EDGE%" goto missing
if not exist "%POCKET_ROOT%\Tutorial\index.html" goto missing
set "TEMP=%POCKET_ROOT%\temp\tutorial"
set "TMP=%TEMP%"
set "TMPDIR=%TEMP%"
if not exist "%TEMP%" mkdir "%TEMP%"
if not exist "%TEMP%" goto missing
set "POCKET_URL=file:///%POCKET_ROOT:\=/%/Tutorial/index.html"
"%POCKET_EDGE%" "--user-data-dir=%POCKET_ROOT%\runtime\tutorial-profile" "--disk-cache-dir=%POCKET_ROOT%\cache\tutorial" --disable-background-networking --disable-sync --disable-component-update --no-first-run --no-default-browser-check --disable-quic --disable-features=Translate --force-webrtc-ip-handling-policy=disable_non_proxied_udp --proxy-server=http://127.0.0.1:9 "--app=%POCKET_URL%"
exit /b %ERRORLEVEL%
:missing
echo Portable tutorial or Microsoft Edge unavailable.
echo Tutoriel portable ou Microsoft Edge indisponible.
pause
exit /b 1


