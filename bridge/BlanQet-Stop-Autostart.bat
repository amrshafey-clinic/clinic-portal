@echo off
chcp 65001 >nul
title BlanQet bridge - stop starting with Windows
powershell -NoProfile -ExecutionPolicy Bypass -Command "$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'BlanQet Bridge.lnk'; if (Test-Path $lnk) { Remove-Item $lnk -Force; Write-Host 'Autostart removed.' } else { Write-Host 'Autostart was not set.' }"
echo.
pause >nul
