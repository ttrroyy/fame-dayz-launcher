@echo off
rem FDZL Crosshair DLL build script
rem Requires: x86_64-w64-mingw32-g++ (set MINGW or have it in PATH)
setlocal

set MINGW=x86_64-w64-mingw32-g++

rem Try common locations if not in PATH
where %MINGW% >nul 2>&1
if %errorlevel% neq 0 (
  for %%D in ("C:\Program Files\WinLibs" "C:\Users\%USERNAME%\mingw64\mingw64" "C:\Users\%USERNAME%\mingw64") do (
    if exist %%~D\bin\x86_64-w64-mingw32-g++.exe (
      set "MINGW=%%~D\bin\x86_64-w64-mingw32-g++.exe"
      goto :found
    )
  )
  echo [ERROR] x86_64-w64-mingw32-g++ not found.
  echo Install mingw-w64 or set MINGW to the full path.
  exit /b 1
)
:found
echo Using compiler: %MINGW%

set SRC=fdzl_crosshair.cpp
set DEF=fdzl_crosshair.def
set OUT=..\..\fix\fdzl_crosshair.dll

if not exist ..\..\fix mkdir ..\..\fix

"%MINGW%" -shared -static -O2 -std=gnu++17 -o "%OUT%" "%SRC%" "%DEF%" -ld3d11 -ldxgi -ld3dcompiler -lole32 -luuid
if %errorlevel% neq 0 (
  echo [ERROR] Build failed.
  exit /b 1
)

echo [OK] Built %OUT%
for %%F in (%OUT%) do echo      Size: %%~zF bytes
endlocal
