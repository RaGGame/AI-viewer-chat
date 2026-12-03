@echo off
cd /d "%~dp0"
title Install speech recognition for game audio (Whisper)
echo.
echo  [installer v3]
echo  This installs a local speech recognizer so the bots can understand
echo  voices in games / videos. It needs about 2-3 GB and takes 5-15 minutes.
echo.
rem faster-whisper needs Python 3.11 ~ 3.13 (newer versions are not supported yet)
call :findpy
if not defined PY (
  where py > nul 2>&1
  if not errorlevel 1 (
    echo Installing Python 3.12 with the Python install manager...
    py install 3.12
  )
  call :findpy
)
if not defined PY (
  echo Installing Python 3.12 with winget...
  winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
  if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
)
if not defined PY (
  echo.
  echo  Could not find or install Python 3.12.
  echo  Please install Python 3.12 from https://www.python.org/downloads/release/python-3128/
  echo  IMPORTANT: check "Add python.exe to PATH" on the first screen. Then run this file again.
  start https://www.python.org/downloads/release/python-3128/
  pause
  exit /b
)
echo Using Python: %PY%
rem Keep the environment outside OneDrive and away from non-English folder names
set "VENV=%LOCALAPPDATA%\stream-chat-bots\whisper-venv"
if not exist "%LOCALAPPDATA%\stream-chat-bots" mkdir "%LOCALAPPDATA%\stream-chat-bots"
rem Remove the old environment that earlier versions made inside this folder
if exist ".whisper-venv" (
  echo Removing old .whisper-venv folder...
  rmdir /s /q ".whisper-venv"
)

rem Remove an old environment made with an unsupported Python version
if exist "%VENV%\Scripts\python.exe" (
  "%VENV%\Scripts\python.exe" -c "import sys;sys.exit(0 if (3,11)<=sys.version_info[:2]<=(3,13) else 1)"
  if errorlevel 1 (
    echo Removing old environment made with an unsupported Python...
    rmdir /s /q "%VENV%"
  )
)
if not exist "%VENV%\Scripts\python.exe" (
  "%PY%" -m venv "%VENV%"
)
if not exist "%VENV%\Scripts\python.exe" (
  echo Failed to create the Python environment. Send a screenshot of this window.
  pause
  exit /b
)
echo.
echo [1/2] Installing faster-whisper...
"%VENV%\Scripts\python.exe" -m pip install --upgrade pip
"%VENV%\Scripts\python.exe" -m pip install --only-binary=:all: "faster-whisper>=1.1"
if errorlevel 1 (
  echo Install failed. Send a screenshot of this window.
  pause
  exit /b
)
echo.
echo [2/2] Downloading the Korean speech model (about 500 MB)...
"%VENV%\Scripts\python.exe" -c "from faster_whisper import WhisperModel; WhisperModel('small', device='cpu', compute_type='int8'); print('OK')"
if errorlevel 1 (
  echo Model download failed. Check your internet and run this again.
  pause
  exit /b
)
echo.
echo  All done! You can close this window.
echo  In the control room, share your screen with system audio,
echo  then press the "game speech" button.
echo.
pause
exit /b

:findpy
set "PY="
for %%v in (3.12 3.13 3.11) do (
  if not defined PY (
    for /f "delims=" %%i in ('py -%%v -c "import sys;print(sys.executable)" 2^>nul') do set "PY=%%i"
  )
)
if not defined PY (
  for /f "delims=" %%i in ('python -c "import sys;print(sys.executable) if (3,11)<=sys.version_info[:2]<=(3,13) else None" 2^>nul') do (
    if not "%%i"=="None" set "PY=%%i"
  )
)
exit /b
