@echo off
chcp 65001 >nul
title BlanQet X-ray bridge
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0blanqet-bridge.ps1"
echo.
echo The bridge has stopped. Press any key to close this window.
pause >nul
