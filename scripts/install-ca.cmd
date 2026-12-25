@echo off
chcp 65001 >nul
rem Устанавливает доверие к локальному удостоверяющему центру клиники.
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Требуются права администратора - перезапуск...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
certutil -addstore -f Root "%~dp0ca.crt"
echo.
echo Сертификат клиники установлен. Перезапустите браузер.
pause