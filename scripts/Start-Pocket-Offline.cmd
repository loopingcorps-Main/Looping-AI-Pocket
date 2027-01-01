@echo off
setlocal
set "POCKET_STRICT_OFFLINE=1"
cd /d "%~dp0"
set "POCKET_ROOT=%CD%"
set "POCKET_NODE=%POCKET_ROOT%\runtime\node-win-x64\node.exe"
if not exist "%POCKET_NODE%" goto missing
if not exist "%POCKET_ROOT%\temp\browser-full" mkdir "%POCKET_ROOT%\temp\browser-full"
if not exist "%POCKET_ROOT%\temp\browser-full" goto missing
set "TEMP=%POCKET_ROOT%\temp\browser-full"
set "TMP=%TEMP%"
set "TMPDIR=%TEMP%"
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_COMPILE_CACHE="
set "NODE_V8_COVERAGE="
set "SSLKEYLOGFILE="
"%POCKET_NODE%" -e "try{process.exit(Object.values(require('node:os').networkInterfaces()).some(list=>list.some(address=>!address.internal))?1:0)}catch{process.exit(2)}"
if errorlevel 1 goto connected
echo No non-loopback network interface detected. Keep the network disconnected.
echo Aucune interface reseau externe detectee. Maintenez le reseau deconnecte.
call "%POCKET_ROOT%\Start Pocket Personal.cmd"
exit /b %ERRORLEVEL%
:connected
echo Offline launch refused: an active network interface was detected or the check failed.
echo Demarrage hors ligne refuse : interface reseau detectee ou verification impossible.
echo Disconnect Wi-Fi, Ethernet and any active virtual adapters before retrying.
echo Deconnectez Wi-Fi, Ethernet et les interfaces virtuelles actives avant de reessayer.
pause
exit /b 1
:missing
echo Portable Pocket runtime unavailable. Moteur Pocket portable indisponible.
pause
exit /b 1
