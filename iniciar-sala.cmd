@echo off
cd /d "%~dp0"
if not exist "node_modules\ws\package.json" (
  call npm ci --omit=dev || exit /b 1
)
node server.cjs
pause