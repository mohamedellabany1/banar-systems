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
rem --- data lives in one fixed place, whatever folder this file is run from ---
if "%DATA_DIR%"=="" set "DATA_DIR=%USERPROFILE%\banar-data"
set "LEGACY_DATA_DIR=%~dp0banar-data"

rem --- if an older copy of Banar Systems is still running on this port, stop it ---
set OLDPID=
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do set OLDPID=%%p
if defined OLDPID (
  echo.
  echo  Another program is using port %PORT% ^(PID %OLDPID%^) - probably an older copy of Banar Systems.
  echo  Stopping it...
  taskkill /PID %OLDPID% /F >nul 2>nul
  timeout /t 2 >nul
)

echo.
echo  Banar Systems is starting...  http://localhost:%PORT%
echo  Keep this window open while you use the system. Close it to stop.
echo  Data and backups folder: %DATA_DIR%
echo.
start "" cmd /c "timeout /t 3 >nul & start http://localhost:%PORT%/?v=%RANDOM%"
node server\server.js
pause
