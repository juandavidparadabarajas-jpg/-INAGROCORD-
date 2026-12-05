@echo off
cd /d "%~dp0"
set "PANEL_ENV=%LOCALAPPDATA%\InagrocordPanel\venv"
if not exist "%PANEL_ENV%\Scripts\python.exe" python -m venv "%PANEL_ENV%"
if errorlevel 1 exit /b 1
"%PANEL_ENV%\Scripts\python.exe" -c "import flask, bs4, PIL, waitress" 2>nul
if errorlevel 1 (
  "%PANEL_ENV%\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 exit /b 1
)
echo Panel: http://127.0.0.1:8787/admin
echo Credenciales: %LOCALAPPDATA%\InagrocordPanel\acceso.txt
"%PANEL_ENV%\Scripts\python.exe" -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8787/admin',timeout=2)" >nul 2>nul
if not errorlevel 1 (
  start "" "http://127.0.0.1:8787/admin"
  exit /b 0
)
start "" "http://127.0.0.1:8787/admin"
"%PANEL_ENV%\Scripts\python.exe" app.py
