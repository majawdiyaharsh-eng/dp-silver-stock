@echo off
cd /d "%~dp0"
echo Starting DP Silver Stock Manager on http://localhost:3000 ...
start "" "http://localhost:3000"
node --no-warnings server.js
pause
