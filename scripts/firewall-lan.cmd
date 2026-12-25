@echo off
chcp 65001 >nul
rem Открывает порты приложения ТОЛЬКО для локальной подсети клиники.
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Требуются права администратора - перезапуск...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
rem Удаляем широкие правила, которые Windows мог создать при первом запуске Node.js
netsh advfirewall firewall delete rule name="Node.js" >nul 2>&1
netsh advfirewall firewall delete rule name="node.exe" >nul 2>&1
netsh advfirewall firewall delete rule name="Optograf LAN" >nul 2>&1
netsh advfirewall firewall add rule name="Optograf LAN" dir=in action=allow protocol=TCP localport=3000,3001 remoteip=localsubnet profile=any
echo.
echo Готово: порты 3000 (HTTPS) и 3001 (редирект) открыты только для локальной подсети.
pause