@echo off
setlocal
chcp 65001 >nul
title Khoi dong He thong Xac thuc Van bang - DoAn1

set "PROJ_DIR=%~dp0diploma-project"
set "BACKEND_DIR=%PROJ_DIR%\backend"
set "FRONTEND_DIR=%PROJ_DIR%\frontend"

echo ============================================================
echo   HE THONG XAC THUC VAN BANG - KHOI DONG SERVER CUC BO
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 goto :err_node

if not exist "%BACKEND_DIR%\server.js" goto :err_backend
if not exist "%FRONTEND_DIR%\package.json" goto :err_frontend

if not exist "%BACKEND_DIR%\node_modules" (
    echo [1/4] Dang cai thu vien cho Backend...
    pushd "%BACKEND_DIR%"
    call npm install
    popd
)

if not exist "%FRONTEND_DIR%\node_modules" (
    echo [2/4] Dang cai thu vien cho Frontend...
    pushd "%FRONTEND_DIR%"
    call npm install
    popd
)

netstat -ano | find ":4000 " | find "LISTENING" >nul 2>&1
if not errorlevel 1 goto :backend_already

echo [3/4] Dang bat Backend tai http://localhost:4000 ...
start "Diploma Backend - Port 4000" /D "%BACKEND_DIR%" cmd /k "npm start"
goto :check_frontend

:backend_already
echo [3/4] Backend cong 4000 da dang chay san.

:check_frontend
netstat -ano | find ":5173 " | find "LISTENING" >nul 2>&1
if not errorlevel 1 goto :frontend_already

echo [4/4] Dang bat Frontend tai http://localhost:5173 ...
start "Diploma Frontend - Port 5173" /D "%FRONTEND_DIR%" cmd /k "npm run dev"
goto :open_browser

:frontend_already
echo [4/4] Frontend cong 5173 da dang chay san.

:open_browser
echo.
echo Dang cho 3 giay de server khoi dong xong...
ping -n 4 127.0.0.1 >nul
start "" "http://localhost:5173"

echo.
echo Hoan tat!
echo - Web Portal : http://localhost:5173
echo - Backend API: http://localhost:4000
echo.
echo Hai cua so Backend va Frontend da duoc mo rieng.
echo Nhan phim bat ky de dong cua so thong bao nay...
pause >nul
exit /b 0

:err_node
echo [LOI] Khong tim thay Node.js trong PATH. Hay cai Node.js truoc.
pause
exit /b 1

:err_backend
echo [LOI] Khong tim thay server.js trong: "%BACKEND_DIR%"
pause
exit /b 1

:err_frontend
echo [LOI] Khong tim thay package.json trong: "%FRONTEND_DIR%"
pause
exit /b 1
