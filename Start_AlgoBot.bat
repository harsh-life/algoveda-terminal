@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title AlgoBot

echo.
echo   AlgoBot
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
if not defined ALGOBOT_DATA (
  if exist "%CD%\data500\NIFTY50.csv" (
    set "ALGOBOT_DATA=%CD%\data500"
  ) else if exist "%CD%\realdata\NIFTY50.csv" (
    set "ALGOBOT_DATA=%CD%\realdata"
  ) else (
    set "ALGOBOT_DATA=%CD%\data"
  )
)
set "PYTHONPATH=%CD%\research_py"

where python >nul 2>nul
if errorlevel 1 (
  echo   Python was not found. Learning and shortlists need it, the rest still works.
  echo   Get it from https://www.python.org and tick "Add to PATH".
  echo.
)

echo   Price folder: %ALGOBOT_DATA%
echo   Opening the dashboard in your browser...
echo   Close this window to stop AlgoBot.
echo.

start "" "http://localhost:4177"
node dashboard\server.mjs

echo.
echo   AlgoBot has stopped.
pause
