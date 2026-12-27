@echo off
setlocal
title WebScrap Python backup
set "PY="
call :try py -3
call :try python
call :try python3
if not defined PY (
  echo Python 3.9 or newer wasn't found.
  echo Get it from https://www.python.org/downloads/ and run this file again.
  pause
  exit /b 1
)
%PY% "%~dp0install.py"
if errorlevel 1 (
  pause
  exit /b 1
)
set "MANIFEST=%USERPROFILE%\.webscrap\com.webscrap.helper.json"
reg add "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.webscrap.helper" /ve /t REG_SZ /d "%MANIFEST%" /f >nul && ^
reg add "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.webscrap.helper" /ve /t REG_SZ /d "%MANIFEST%" /f >nul
if errorlevel 1 (
  echo Windows didn't allow the backup to be registered with Chrome.
  pause
  exit /b 1
)
echo.
echo Done. Open WebScrap in Chrome and press "Check again" under Python backup.
pause
exit /b 0

rem Remembers the first command that really starts Python 3.9 or newer.
:try
if defined PY exit /b
%* -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul && set "PY=%*"
exit /b
