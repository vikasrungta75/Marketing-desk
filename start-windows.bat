@echo off
rem Starts Marketing desk. The first start downloads Node.js and the app's parts into this folder.
setlocal
title Marketing desk
cd /d "%~dp0"
if not exist package.json goto :unzip
set V=v24.24.0
set SUM=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc
set "N=%CD%\.runtime\node-%V%-win-x64"
if exist "%N%\node.exe" goto :parts
echo Downloading Node.js. This happens once.
if not exist .runtime mkdir .runtime
curl.exe -fL --progress-bar -o .runtime\node.zip https://nodejs.org/dist/%V%/node-%V%-win-x64.zip
if errorlevel 1 goto :failed
certutil -hashfile .runtime\node.zip SHA256 | findstr /i "%SUM%" >nul
if errorlevel 1 goto :damaged
"%SystemRoot%\System32\tar.exe" -xf .runtime\node.zip -C .runtime
if errorlevel 1 goto :failed
del .runtime\node.zip
:parts
set "PATH=%N%;%PATH%"
if not exist .runtime\installed.json goto :install
fc /b package-lock.json .runtime\installed.json >nul
if not errorlevel 1 goto :run
:install
echo Installing the app's parts. This happens once for each version.
call "%N%\npm.cmd" ci --no-audit --no-fund --loglevel=error --no-update-notifier
if errorlevel 1 goto :failed
copy /y package-lock.json .runtime\installed.json >nul
:run
"%N%\node.exe" desktop\start.js
if errorlevel 1 goto :failed
exit /b 0
:unzip
echo Please extract the whole zip first: right-click it and choose Extract All. Then open this file from the new folder.
pause
exit /b 1
:damaged
del .runtime\node.zip
echo The Node.js download was damaged. Try again.
pause
exit /b 1
:failed
echo.
echo Something went wrong. Copy the text above and send it to Claude.
pause
exit /b 1
