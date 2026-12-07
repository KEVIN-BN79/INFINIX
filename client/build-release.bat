@echo off
setlocal EnableExtensions
title INFINIX Client - Build Windows installer
cd /d "%~dp0"
set "LOG=%~dp0build-release.log"
echo ==== %date% %time% ==== > "%LOG%"

where node >nul 2>&1
if errorlevel 1 (
  echo [X] Node.js is not installed. Install the LTS version from https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules\electron-builder" (
  echo Installing build tools...
  call npm install --no-audit --no-fund >> "%LOG%" 2>&1
)

echo Running checks...
call node tools\check.js >> "%LOG%" 2>&1
if errorlevel 1 (
  echo [X] Checks failed - see build-release.log
  pause
  exit /b 1
)

echo.
echo Building the installer (64-bit + 32-bit in one file). First run downloads Electron and the 32-bit engines;
echo this can take 10-20 minutes. Progress is written to build-release.log
echo.
call node tools\build-win.js --with-x86 >> "%LOG%" 2>&1
if errorlevel 1 (
  echo Default download servers failed - retrying through mirror servers...
  set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
  set "ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/"
  call node tools\build-win.js --with-x86 >> "%LOG%" 2>&1
)
if errorlevel 1 (
  echo.
  echo [X] Build failed. Send build-release.log for help.
  pause
  exit /b 1
)

echo.
echo DONE: dist\InfinixClient-Setup-1.0.0.exe
explorer.exe /select,"%~dp0dist\InfinixClient-Setup-1.0.0.exe"
pause
