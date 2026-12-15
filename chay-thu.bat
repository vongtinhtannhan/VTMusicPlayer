@echo off
title VT Music Player - Chay thu
cd /d "%~dp0"

rem Dung Node cua may; neu khong co thi dung Node di kem Codex nhu cac file .bat khac.
where node >nul 2>nul
if %errorlevel% neq 0 set PATH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin;%PATH%

echo ========================================================
echo   VT MUSIC PLAYER PRO - CHAY THU
echo ========================================================
echo   [1] Chay tren trinh duyet   (http://localhost:5173)
echo   [2] Chay ung dung Electron  (day du: thu muc, Discord, ...)
echo.
choice /c 12 /n /m "Chon 1 hoac 2: "
if errorlevel 2 goto electron

:browser
echo.
echo Dang mo trinh duyet. Nhan Ctrl+C de dung may chu.
start "" http://localhost:5173
node .\node_modules\vite\bin\vite.js --port 5173 --strictPort
goto end

:electron
echo.
echo Dang khoi dong may chu Vite o cua so rieng...
start "VT Vite (dong cua so nay de tat)" cmd /c node .\node_modules\vite\bin\vite.js --port 5173 --strictPort
timeout /t 4 /nobreak >nul
set NODE_ENV=
node .\node_modules\electron\cli.js .
echo.
echo Da dong Electron. Hay dong cua so "VT Vite" neu con mo.

:end
pause
