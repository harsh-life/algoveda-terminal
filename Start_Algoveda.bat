@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title Algoveda

echo.
echo   Algoveda
echo   ---------------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js is not installed. Get it from https://nodejs.org then run this again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo   First run: setting things up. This takes a minute.
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo   Setup failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

rem Pick the biggest price folder that exists
if not defined ALGOVEDA_DATA (
  if exist "%CD%\data500\NIFTY50.csv" (
    set "ALGOVEDA_DATA=%CD%\data500"
  ) else if exist "%CD%\realdata\NIFTY50.csv" (
    set "ALGOVEDA_DATA=%CD%\realdata"
  ) else (
    set "ALGOVEDA_DATA=%CD%\data"
  )
)
set "PYTHONPATH=%CD%\research_py"

where python >nul 2>nul
if errorlevel 1 (
  echo   Python was not found. Learning and shortlists need it, the rest still works.
  echo   Get it from https://www.python.org and tick "Add to PATH".
  echo.
)

rem daily jobs and website sync; adds only what is missing. Remove with: powershell -File scripts\schedule.ps1 -Remove
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\schedule.ps1 -IfMissing

echo   Price folder: %ALGOVEDA_DATA%
echo   Opening the dashboard in your browser...
echo   Close this window to stop Algoveda.
echo.

rem an older copy still running would keep serving old pages, so it is closed first
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop_dashboard.ps1

start "" "http://localhost:4177"
set "ALGOVEDA_BAT=1"
:run
node --import tsx dashboard\server.mjs
rem 75 means the Restart button was pressed
if !errorlevel! equ 75 goto run

echo.
echo   Algoveda has stopped.
pause
