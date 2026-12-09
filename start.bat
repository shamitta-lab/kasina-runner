@echo off
rem Double-click to start the Kasina Session Runner (Windows).
cd /d "%~dp0"
if not exist .venv (
  echo First run: setting things up...
  python -m venv .venv
)
.venv\Scripts\python -c "import pylsl" 2>nul || .venv\Scripts\python -m pip install --quiet pylsl
.venv\Scripts\python helper.py
pause
