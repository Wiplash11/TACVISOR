@echo off
chcp 65001 >nul
title TacVisor - Upload zu GitHub
cd /d "%~dp0"

echo ============================================
echo   TacVisor - Projekt zu GitHub hochladen
echo ============================================
echo.
echo Voraussetzung: Auf github.com ein LEERES Repository "TacVisor" anlegen
echo (ohne README, ohne .gitignore, ohne Lizenz).
echo.

where git >nul 2>nul
if errorlevel 1 (
  echo Git ist nicht installiert.
  echo Bitte installieren: https://git-scm.com/download/win
  echo Danach dieses Skript nochmals starten.
  pause
  exit /b 1
)

set "GHUSER="
set /p GHUSER=GitHub-Benutzername [Wiplash11]:
if "%GHUSER%"=="" set "GHUSER=Wiplash11"

if not exist ".git" (
  git init -b main
  git add -A
  git commit -m "TacVisor 1.4"
)

git remote remove origin >nul 2>nul
git remote add origin https://github.com/%GHUSER%/TacVisor.git
echo.
echo Lade hoch nach https://github.com/%GHUSER%/TacVisor ...
echo (Beim ersten Mal oeffnet sich ein GitHub-Anmeldefenster.)
echo.
git push -u origin main
if errorlevel 1 (
  echo.
  echo Upload fehlgeschlagen. Pruefen: Repo "TacVisor" existiert und ist leer? Anmeldung ok?
  pause
  exit /b 1
)

echo.
echo Fertig! Der Build startet automatisch.
echo APK in ca. 5 Minuten unter: https://github.com/%GHUSER%/TacVisor/releases
start "" "https://github.com/%GHUSER%/TacVisor/actions"
pause
