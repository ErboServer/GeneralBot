@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Install Node.js 22 or later first.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm was not found.
  pause
  exit /b 1
)

where py >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Install Python 3.10 or later with the Python Launcher.
  pause
  exit /b 1
)

py -3 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"
if errorlevel 1 (
  echo [ERROR] Python 3.10 or later is required.
  pause
  exit /b 1
)

node -e "if (Number(process.versions.node.split('.')[0]) < 22) process.exit(1)"
if errorlevel 1 (
  echo [ERROR] Node.js 22 or later is required.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  py -3 -m venv .venv
  if errorlevel 1 goto failed
)

".venv\Scripts\python.exe" -m pip install --upgrade pip
if errorlevel 1 goto failed
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto failed

call npm install --prefix "%CD%" --no-audit --no-fund
if errorlevel 1 goto failed

if not exist ".env" copy ".env.example" ".env" >nul
if not exist "NatsukiAI\.env" copy "NatsukiAI\.env.example" "NatsukiAI\.env" >nul
if not exist "NatsukiServerStatus\.env" copy "NatsukiServerStatus\.env.example" "NatsukiServerStatus\.env" >nul

echo.
echo Setup completed.
echo Configure these files before running start.bat:
echo   NatsukiGeneral\.env
echo   NatsukiAI\.env
echo   NatsukiServerStatus\.env
pause
exit /b 0

:failed
echo.
echo [ERROR] Setup failed. Check the error above and try again.
pause
exit /b 1
