@echo off
setlocal
pushd "%~dp0"
clang++ -O2 -shared -static -s -o "..\..\fix\fdzl_killfeed.dll" fdzl_killfeed.cpp -luser32 -lgdi32
set "result=%errorlevel%"
popd
exit /b %result%
