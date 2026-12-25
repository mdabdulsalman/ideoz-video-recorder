@echo off
title Ideoz
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Ideoz needs Node.js 24 or newer. Get it from https://nodejs.org
  pause
  exit /b 1
)
node scripts/start.mjs --open
if errorlevel 1 pause
