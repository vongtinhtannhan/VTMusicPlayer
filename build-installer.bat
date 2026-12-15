@echo off
title VT Music Player - Build Windows Installer (.msi)
echo ========================================================
echo   VT MUSIC PLAYER PRO - TAO BO CAI DAT WINDOWS (.MSI)
echo ========================================================
echo.

set PATH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin;%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd;%PATH%

echo [1/3] Kiem tra TypeScript...
node .\node_modules\typescript\bin\tsc --noEmit
if %errorlevel% neq 0 (
    echo [ERROR] TypeScript compilation failed!
    pause
    exit /b %errorlevel%
)

echo [2/3] Build frontend bundle voi Vite...
node .\node_modules\vite\bin\vite.js build
if %errorlevel% neq 0 (
    echo [ERROR] Vite build failed!
    pause
    exit /b %errorlevel%
)

echo [3/3] Dong goi file cai dat MSI (x64) bang electron-builder...
node .\node_modules\electron-builder\cli.js --win
if %errorlevel% neq 0 (
    echo [ERROR] Dong goi installer that bai!
    pause
    exit /b %errorlevel%
)

echo.
echo ========================================================
echo   Dong goi hoan tat! Thu muc chua file cai dat: release/
echo ========================================================
pause
