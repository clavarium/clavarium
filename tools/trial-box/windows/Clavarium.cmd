@echo off
rem Clavarium, to try on this PC (#649): a double-click here runs Clavarium.ps1, beside it.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Clavarium.ps1" %*
if errorlevel 1 pause
