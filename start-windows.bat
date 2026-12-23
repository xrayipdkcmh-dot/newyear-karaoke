@echo off
cd /d "%~dp0"
title New Year Karaoke
if not exist start.js (
  echo Please extract the whole zip file first, then open this file again.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install the LTS version from https://nodejs.org then open this file again.
  start "" https://nodejs.org
  pause
  exit /b 1
)
chcp 65001 >nul
rem Keep this on one line: an update may replace this file while it is running.
node start.js & pause & exit /b
