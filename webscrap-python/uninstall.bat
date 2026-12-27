@echo off
echo This removes the WebScrap Python backup and the sign-ins saved in its own Chrome window.
choice /m "Remove it"
if errorlevel 2 exit /b 0
reg delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.webscrap.helper" /f >nul 2>nul
reg delete "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.webscrap.helper" /f >nul 2>nul
for /l %%i in (1,1,4) do if exist "%USERPROFILE%\.webscrap" (
  rmdir /s /q "%USERPROFILE%\.webscrap" 2>nul
  if exist "%USERPROFILE%\.webscrap" ping -n 2 127.0.0.1 >nul
)
if exist "%USERPROFILE%\.webscrap" (
  echo Some files are still in use. Close the backup's Chrome window and run this again.
) else (
  echo Removed.
)
pause
