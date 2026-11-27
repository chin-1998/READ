@echo off
chcp 65001 >nul
cd /d "%~dp0"
REM v6.3.1: --bind 127.0.0.1 = chi chinh may nay mo duoc app; may khac cung mang Wi-Fi (ky tuc xa, phong lab) khong truy cap duoc.
where py >nul 2>nul && (start "" "http://localhost:8080" & py -m http.server 8080 --bind 127.0.0.1 & exit /b)
where python >nul 2>nul && (start "" "http://localhost:8080" & python -m http.server 8080 --bind 127.0.0.1 & exit /b)
where python3 >nul 2>nul && (start "" "http://localhost:8080" & python3 -m http.server 8080 --bind 127.0.0.1 & exit /b)
echo [LOI] May nay chua co Python trong PATH.
echo Hay cai Python tai https://www.python.org/downloads/ (tich chon "Add python.exe to PATH").
pause
