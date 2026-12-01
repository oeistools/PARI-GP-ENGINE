@echo off
rem (c) PARI-GP-ENGINE 2026
rem Runs install.ps1 whatever the PowerShell execution policy. Windows
rem blocks .ps1 scripts by default ("running scripts is disabled on this
rem system"); -ExecutionPolicy Bypass applies to this one run only and
rem changes no setting. Arguments are passed on: install.cmd -Check
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
exit /b %ERRORLEVEL%
