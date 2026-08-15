@echo off
title OPERATIVE — Deployable AI Workforce
echo.
echo  ============================================
echo   OPERATIVE — Deployable AI Workforce
echo   Dashboard will open at http://localhost:3000
echo   Close this window to stop the server.
echo  ============================================
echo.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo  [ERROR] Node.js not found.
  echo  Install it from https://nodejs.org (LTS version), then run this again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo  First run detected — installing dependencies (one-time)...
  call npm install --no-audit --no-fund
  if errorlevel 1 ( echo  [ERROR] npm install failed. & pause & exit /b 1 )
)

npm start
pause
