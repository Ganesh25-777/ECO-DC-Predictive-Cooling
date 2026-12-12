@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Run setup_windows.bat first.
  pause
  exit /b 1
)
echo Development mode: backend on http://127.0.0.1:8000, live-reload interface on http://127.0.0.1:5173
start "ECO-DC backend" cmd /k ""%~dp0.venv\Scripts\python.exe" -m backend --no-browser"
pushd frontend
start "" http://127.0.0.1:5173
call npm run dev
popd
