@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Run setup_windows.bat first.
  pause
  exit /b 1
)
echo === Python tests: engine, safety policy, firmware agreement, backend API ===
".venv\Scripts\python.exe" -m pytest -q
set "PY_RESULT=%errorlevel%"
set "JS_RESULT=0"
if exist "frontend\node_modules" (
  echo.
  echo === Web interface tests and type check ===
  pushd frontend
  call npm test
  if errorlevel 1 set "JS_RESULT=1"
  call npm run typecheck
  if errorlevel 1 set "JS_RESULT=1"
  popd
) else (
  echo Web interface tests skipped: run setup_windows.bat to install frontend dependencies.
)
echo.
if "%PY_RESULT%%JS_RESULT%"=="00" (echo ALL CHECKS PASSED) else (echo SOME CHECKS FAILED - see above)
pause
exit /b %PY_RESULT%
