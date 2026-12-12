@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Run setup_windows.bat first.
  pause
  exit /b 1
)
if not exist "frontend\dist\index.html" (
  echo The web interface has not been built. Run setup_windows.bat first.
  pause
  exit /b 1
)
echo Starting ECO-DC at http://127.0.0.1:8000
echo Keep this window open while you use ECO-DC. Press Ctrl+C here to stop it.
echo Closing it disarms the hardware and releases the COM port.
".venv\Scripts\python.exe" -m backend %*
pause
