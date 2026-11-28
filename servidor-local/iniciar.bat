@echo off
rem Servidor propio de AutoPublicador: crea su entorno la primera vez y lo arranca.
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Preparando el servidor por primera vez...
  python -m venv .venv || goto :error
  .venv\Scripts\python -m pip install -q -r requisitos.txt || goto :error
)
.venv\Scripts\python servidor.py
goto :eof
:error
echo No se pudo preparar el servidor. Instala Python 3.12 o superior desde python.org y vuelve a intentarlo.
pause
