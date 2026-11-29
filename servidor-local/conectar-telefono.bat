@echo off
rem Conecta esta PC con el telefono-servidor (Tailscale + panel + SSH con llave). Ver conectar-telefono.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0conectar-telefono.ps1" %*
pause
