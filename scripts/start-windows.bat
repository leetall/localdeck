@echo off
cd /d "%~dp0.."
where node >nul 2>&1
if errorlevel 1 (
  echo [LocalDeck] Node.js 18+ is required. Download from https://nodejs.org/
  pause
  exit /b 1
)
node start.js
