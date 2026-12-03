@echo off
rem Everything is inside one ( ) block on purpose: cmd reads the whole block first,
rem so the auto-updater can safely replace this file while it is running.
(
  chcp 65001 > nul
  cd /d "%~dp0"
  title AI Viewer Chat
  where node > nul 2>&1
  if errorlevel 1 (
    echo.
    echo  Node.js is not installed. Installing it now with winget...
    echo  If a permission window pops up, click Yes.
    echo.
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
    echo.
    echo  Done. Please CLOSE this window and run start.bat again.
    echo  If it still says Node.js is missing, install the LTS version from https://nodejs.org
    echo.
    pause
    exit /b
  )
  echo  Checking for updates...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1"
  if errorlevel 10 (
    echo  Installing updated parts...
    call npm install --no-audit --no-fund --loglevel error
  ) else if not exist "node_modules\@anthropic-ai\sdk\package.json" (
    echo  First run: installing the AI connector. This takes about 1 minute...
    call npm install --no-audit --no-fund --loglevel error
  )
  if not exist "node_modules\@anthropic-ai\sdk\package.json" (
    echo.
    echo  Install failed. Check your internet and run start.bat again.
    echo  If it keeps failing, send a screenshot of this window.
    pause
    exit /b
  )
  echo  Starting... this can take about 10 seconds
  start "" cmd /c "timeout /t 4 > nul & start http://localhost:3939/"
  node server.mjs
  pause
  exit /b
)
