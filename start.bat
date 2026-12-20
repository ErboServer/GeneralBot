@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22 or later is required.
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
  echo [ERROR] Python environment is missing. Run setup.bat first.
  pause
  exit /b 1
)

if not exist "node_modules\discord.js" (
  echo [ERROR] Shared Node.js dependencies are missing. Run setup.bat first.
  pause
  exit /b 1
)

if not exist "node_modules\openai" (
  echo [ERROR] Shared Node.js dependencies are missing. Run setup.bat first.
  pause
  exit /b 1
)

if not exist ".env" (
  echo [ERROR] NatsukiGeneral\.env is missing. Run setup.bat and configure it.
  pause
  exit /b 1
)

if not exist "NatsukiAI\.env" (
  echo [ERROR] NatsukiAI\.env is missing. Run setup.bat and configure it.
  pause
  exit /b 1
)

if not exist "NatsukiServerStatus\.env" (
  echo [ERROR] NatsukiServerStatus\.env is missing. Run setup.bat and configure it.
  pause
  exit /b 1
)

node --max-old-space-size=112 --max-semi-space-size=2 manager.js
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] BOT manager exited with code %EXIT_CODE%.
  pause
)
exit /b %EXIT_CODE%
