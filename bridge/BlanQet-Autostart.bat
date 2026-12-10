@echo off
chcp 65001 >nul
title BlanQet bridge - start with Windows
setlocal
set "TARGET=%~dp0BlanQet-Bridge.bat"
set "WORKDIR=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = New-Object -ComObject WScript.Shell; $lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'BlanQet Bridge.lnk'; $sc = $s.CreateShortcut($lnk); $sc.TargetPath = $env:TARGET; $sc.WorkingDirectory = $env:WORKDIR; $sc.WindowStyle = 7; $sc.Description = 'BlanQet X-ray bridge'; $sc.Save(); Write-Host ('Startup shortcut created: ' + $lnk)"
echo.
echo Done. The bridge will start by itself every time this PC starts.
pause >nul
