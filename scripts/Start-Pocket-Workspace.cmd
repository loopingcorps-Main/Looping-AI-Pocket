@echo off
setlocal
rem Optional desktop shortcut target when copied beside the verified USB launcher.
call "%~dp0Start Pocket Personal.cmd" --workspace
exit /b %ERRORLEVEL%
