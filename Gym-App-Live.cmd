@echo off
setlocal
cd /d "%~dp0GitHub\frontend"
node scripts\live.mjs
if errorlevel 1 pause
