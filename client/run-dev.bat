@echo off
setlocal EnableExtensions
title INFINIX Client - Dev Run
cd /d "%~dp0"
set "LOG=%~dp0run-dev.log"

rem ---- TUN mode needs Administrator: relaunch elevated if needed ----
net session >nul 2>&1
if errorlevel 1 (
  echo Requesting Administrator access...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -WorkingDirectory '%~dp0' -Verb RunAs"
  exit /b
)

echo ==== %date% %time% ==== > "%LOG%"

rem ---- Node.js ----
where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo [X] Node.js is not installed.
  echo     Install the LTS version from https://nodejs.org then run this file again.
  echo [X] Node.js missing >> "%LOG%"
  pause
  exit /b 1
)
for /f "tokens=1 delims=v." %%v in ('node -v') do set NODEMAJOR=%%v
node -v >> "%LOG%"
if %NODEMAJOR% LSS 18 (
  echo [X] Node.js is too old ^(need 18 or newer^). Install the LTS version from https://nodejs.org
  pause
  exit /b 1
)

rem ---- Packages (first run, or when Electron is missing / broken) ----
if exist "node_modules\electron\dist\electron.exe" goto :check

echo.
echo Installing packages ^(first run only, needs internet^)...
call npm install --no-audit --no-fund >> "%LOG%" 2>&1
if exist "node_modules\electron\dist\electron.exe" goto :check

echo   Default download failed - retrying through mirror servers...
set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
call npm install --no-audit --no-fund --registry=https://registry.npmmirror.com >> "%LOG%" 2>&1
if exist "node_modules\electron\dist\electron.exe" goto :check

rem electron package is there but its binary download failed: run only its installer again
if exist "node_modules\electron\install.js" (
  pushd node_modules\electron
  call node install.js >> "%LOG%" 2>&1
  popd
)
if exist "node_modules\electron\dist\electron.exe" goto :check

echo.
echo [X] Could not download Electron. Check your internet / Client connection and run this file again.
echo     Details: run-dev.log
pause
exit /b 1

:check
echo.
echo Running checks...
call node tools\check.js >> "%LOG%" 2>&1
if errorlevel 1 (
  echo [!] Some checks failed ^(details in run-dev.log^) - starting the app anyway.
) else (
  echo     OK
)

echo.
echo Starting INFINIX Client...  ^(close this window to stop the app^)
call node_modules\.bin\electron.cmd . >> "%LOG%" 2>&1
echo.
echo App closed. Log: run-dev.log
pause
