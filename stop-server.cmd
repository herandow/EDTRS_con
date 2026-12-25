@echo off
chcp 65001 >nul
rem Останавливает сервер ОПТОГРАФ (порты 3000/3001).
setlocal
set FOUND=
for /f "tokens=5" %%p in ('netstat -ano ^| findstr "LISTENING" ^| findstr /R ":300[01] "') do (
  set FOUND=1
  echo Останавливаю процесс PID %%p ...
  taskkill /PID %%p >nul 2>&1
)
if not defined FOUND (
  echo Сервер не запущен (порты 3000/3001 свободны).
) else (
  timeout /t 2 /nobreak >nul
  rem если процесс ещё жив - завершаем принудительно
  for /f "tokens=5" %%p in ('netstat -ano ^| findstr "LISTENING" ^| findstr /R ":300[01] "') do taskkill /F /PID %%p >nul 2>&1
  echo Сервер остановлен.
)
pause