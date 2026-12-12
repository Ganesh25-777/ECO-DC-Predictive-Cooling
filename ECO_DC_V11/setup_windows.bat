@echo off
setlocal EnableExtensions
cd /d "%~dp0"
echo ===============================================
echo  ECO-DC - Windows setup
echo ===============================================

rem ---- 1. Python ------------------------------------------------------
set "PYLAUNCH="
py -3.12 -c "import sys" >nul 2>nul && set "PYLAUNCH=py -3.12"
if not defined PYLAUNCH py -3.11 -c "import sys" >nul 2>nul && set "PYLAUNCH=py -3.11"
if not defined PYLAUNCH py -3.13 -c "import sys" >nul 2>nul && set "PYLAUNCH=py -3.13"
if not defined PYLAUNCH python -c "import sys; raise SystemExit(0 if (3,11) <= sys.version_info[:2] <= (3,13) else 1)" >nul 2>nul && set "PYLAUNCH=python"
if not defined PYLAUNCH (
  echo [ERROR] Python 3.11, 3.12 or 3.13 was not found.
  echo         Install Python 3.12 x64 from https://www.python.org/downloads/ and run this file again.
  goto failed
)
echo [1/7] Python found: %PYLAUNCH%

rem ---- 2. Node.js -----------------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found. It is needed once, to build the web interface.
  echo         Install Node.js 22 LTS from https://nodejs.org/ and run this file again.
  goto failed
)
set "NODE_MAJOR="
for /f "tokens=1 delims=v." %%v in ('node -v') do set "NODE_MAJOR=%%v"
if not defined NODE_MAJOR goto node_too_old
if %NODE_MAJOR% LSS 20 goto node_too_old
echo [2/7] Node.js found: version %NODE_MAJOR%
goto venv
:node_too_old
echo [ERROR] Node.js 20.19 or newer is required. Install Node.js 22 LTS from https://nodejs.org/
goto failed

rem ---- 3. Fresh virtual environment -----------------------------------
:venv
if exist ".venv" (
  echo [3/7] Removing the old virtual environment...
  rmdir /s /q ".venv"
)
echo [3/7] Creating a fresh Python virtual environment...
%PYLAUNCH% -m venv .venv
if errorlevel 1 goto failed

rem ---- 4. Python dependencies -----------------------------------------
echo [4/7] Installing Python dependencies...
".venv\Scripts\python.exe" -m pip install --upgrade pip
if errorlevel 1 goto failed
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto failed

rem ---- 5. Frontend dependencies ---------------------------------------
echo [5/7] Installing web interface dependencies...
pushd frontend
if exist package-lock.json (
  call npm ci
) else (
  call npm install
)
if errorlevel 1 (
  popd
  goto failed
)

rem ---- 6. Build the frontend ------------------------------------------
echo [6/7] Building the web interface...
call npm run build
if errorlevel 1 (
  popd
  goto failed
)
popd
if not exist "frontend\dist\index.html" (
  echo [ERROR] The build finished but frontend\dist\index.html is missing.
  goto failed
)

rem ---- 7. Validation ---------------------------------------------------
echo [7/7] Running the automated checks...
".venv\Scripts\python.exe" -m pytest -q
if errorlevel 1 (
  echo.
  echo [ERROR] One or more automated checks failed. Do not connect hardware until they pass.
  goto failed
)

echo.
echo ===============================================
echo  Setup complete. Start ECO-DC with run_ecodc.bat
echo ===============================================
pause
exit /b 0

:failed
echo.
echo Setup did not finish. Keep this window open and read the message above.
pause
exit /b 1
