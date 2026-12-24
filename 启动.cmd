@echo off
setlocal
cd /d "%~dp0"

set "NODE_EXE="
where node >nul 2>nul
if not errorlevel 1 set "NODE_EXE=node"

if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"

if not defined NODE_EXE (
  echo.
  echo Node.js 20+ was not found.
  echo Install Node.js, or open dist\soulprint.html directly.
  echo.
  pause
  exit /b 1
)

echo Starting SOULPRINT...
"%NODE_EXE%" server.mjs

if errorlevel 1 (
  echo.
  echo The server exited. See the message above.
  pause
)
endlocal
