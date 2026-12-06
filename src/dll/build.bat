@echo off
rem FDZL Crosshair build script (DLL + Injector)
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

if not exist ..\..\fix mkdir ..\..\fix

rem ── Build hook DLL ──
echo [1/2] Building fdzl_crosshair.dll ...
"%MINGW%" -shared -static -O2 -std=gnu++17 -o ..\..\fix\fdzl_crosshair.dll fdzl_crosshair.cpp fdzl_crosshair.def -ld3d11 -ldxgi -ld3dcompiler -lole32 -luuid
if %errorlevel% neq 0 (
  echo [ERROR] DLL build failed.
  exit /b 1
)
for %%F in (..\..\fix\fdzl_crosshair.dll) do echo       fdzl_crosshair.dll: %%~zF bytes

rem ── Build injector ──
echo [2/2] Building fdzl_inject.exe ...
"%MINGW%" -O2 -std=gnu++17 -o ..\..\fix\fdzl_inject.exe fdzl_inject.cpp -lkernel32 -lpsapi
if %errorlevel% neq 0 (
  echo [ERROR] Injector build failed.
  exit /b 1
)
for %%F in (..\..\fix\fdzl_inject.exe) do echo       fdzl_inject.exe: %%~zF bytes

echo [OK] Build complete.
endlocal
