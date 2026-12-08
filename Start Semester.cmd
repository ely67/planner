@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist "%~dp0runtime\python.exe" (
    echo Python runtime not found. Extract the entire Semester ZIP before running this file.
    pause
    exit /b 1
)
"%~dp0runtime\python.exe" -I -B "%~dp0app.py" --port 0 --open %*
set "semester_status=%errorlevel%"
if not "%semester_status%"=="0" pause
exit /b %semester_status%
