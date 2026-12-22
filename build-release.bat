@echo off
setlocal enabledelayedexpansion
title E Store - Release Builder
echo.
echo =============================================
echo   E Store - Release Builder
echo =============================================
echo.
set /p VERSION=Enter version number (e.g. 1.2.0): 
if "%VERSION%"=="" (
    echo ERROR: No version entered. Exiting.
    pause
    exit /b 1
)
echo.
echo Building E Store v%VERSION% ...
echo ---------------------------------------------
echo.

set "ROOT=%~dp0"
set "ROOT=%ROOT:~0,-1%"
set "FRONTEND=%ROOT%\frontend"
set "ELECTRON=%ROOT%\electron"
set "DIST=%ROOT%\dist-electron\local-%VERSION%-%RANDOM%-%RANDOM%"
set "UPDATER=%ELECTRON%\scripts\update-version.ps1"
set "PYTHON=%ROOT%\.venv\Scripts\python.exe"
set "ELECTRON_BUILDER_CACHE=%ROOT%\.cache\electron-builder"

echo [1/5] Updating version numbers to v%VERSION%...
powershell -NoProfile -ExecutionPolicy Bypass -File "%UPDATER%" -Version "%VERSION%" -ElectronPkg "%ELECTRON%\package.json" -FrontendPkg "%FRONTEND%\package.json" -IssFile "%ELECTRON%\installer.iss"
if !errorlevel! neq 0 (
    echo ERROR: Version update failed!
    pause
    exit /b 1
)
echo.

echo [2/5] Building React frontend (Vite)...
cd /d "%FRONTEND%"
call npm run build
if !errorlevel! neq 0 (
    echo ERROR: Frontend build failed!
    pause
    exit /b 1
)
echo     OK - Frontend built.
echo.

echo [3/5] Copying frontend dist to electron/frontend-dist...
if exist "%ELECTRON%\frontend-dist" rd /s /q "%ELECTRON%\frontend-dist"
xcopy /E /I /Y "%FRONTEND%\dist" "%ELECTRON%\frontend-dist" >nul
if !errorlevel! neq 0 (
    echo ERROR: Failed to copy frontend dist files.
    pause
    exit /b 1
)
echo     OK - Copied.
echo.

echo [4/5] Building the local backend service...
if not exist "%PYTHON%" (
    echo ERROR: Python virtual environment not found: %PYTHON%
    echo Run: .venv\Scripts\pip install -r backend\requirements.txt
    pause
    exit /b 1
)
cd /d "%ROOT%"
call "%PYTHON%" -m PyInstaller --noconfirm --clean --onedir --name IStoreBackend --distpath "%ELECTRON%\backend-dist" --workpath "%ELECTRON%\build-backend" --specpath "%ELECTRON%\build-backend" --paths "%ROOT%\backend" --hidden-import app.main --collect-all certifi --collect-all passlib --collect-all google.genai --collect-submodules app --collect-data app "%ROOT%\backend\desktop_server.py"
if !errorlevel! neq 0 (
    echo ERROR: Backend packaging failed!
    pause
    exit /b 1
)
echo     OK - Local backend bundled.
echo.

echo [5/5] Packaging NSIS installer and update metadata...
cd /d "%ROOT%\whatsapp_service"
call npm ci --omit=dev
if errorlevel 1 exit /b 1
cd /d "%ELECTRON%"
call npx electron-builder --win nsis --publish never "--config.directories.output=%DIST%"
if errorlevel 1 exit /b 1
powershell -NoProfile -ExecutionPolicy Bypass -File "%ELECTRON%\scripts\verify-release-assets.ps1" -Directory "%DIST%" -Version "%VERSION%"
if errorlevel 1 exit /b 1
echo Local installer: "%DIST%\E-Store-Setup-%VERSION%.exe"
echo Customer releases are published by the signed GitHub Actions workflow.
