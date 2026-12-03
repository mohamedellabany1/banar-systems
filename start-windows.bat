@echo off
chcp 65001 >nul
title Banar Systems
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed.
  echo  Install the LTS version from the page that will open, then run this file again.
  echo.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)
if "%PORT%"=="" set PORT=8080
echo.
echo  Banar Systems is starting...  http://localhost:%PORT%
echo  Keep this window open while you use the system. Close it to stop.
echo  Data and backups folder: %~dp0banar-data
echo.
start "" cmd /c "timeout /t 2 >nul & start http://localhost:%PORT%"
node server\server.js
pause
