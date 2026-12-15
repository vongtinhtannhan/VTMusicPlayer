@echo off
title VT Music Player - Desktop Electron App
echo ========================================================
echo        VT MUSIC PLAYER PRO - Windows Desktop App
echo ========================================================
echo.

set PATH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin;%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd;%PATH%

echo [1/2] Dang kiem tra va build ung dung...
node .\node_modules\typescript\bin\tsc --noEmit
if %errorlevel% neq 0 (
    echo [ERROR] TypeScript compilation failed!
    pause
    exit /b %errorlevel%
)

node .\node_modules\vite\bin\vite.js build
if %errorlevel% neq 0 (
    echo [ERROR] Vite build failed!
    pause
    exit /b %errorlevel%
)

echo [2/2] Dang khoi chay cua so Desktop Electron...
set NODE_ENV=production
node .\node_modules\electron\cli.js .
