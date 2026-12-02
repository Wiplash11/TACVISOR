#!/usr/bin/env bash
# TacVisor – Projekt zu GitHub hochladen (macOS / Linux)
# Voraussetzung: leeres Repository "TacVisor" auf github.com angelegt.
set -e
cd "$(dirname "$0")"
command -v git >/dev/null || { echo "Git fehlt: https://git-scm.com"; exit 1; }
read -r -p "GitHub-Benutzername [Wiplash11]: " U
U=${U:-Wiplash11}
if [ ! -d .git ]; then
  git init -b main
  git add -A
  git commit -m "TacVisor 1.4"
fi
git remote remove origin 2>/dev/null || true
git remote add origin "https://github.com/$U/TacVisor.git"
git push -u origin main
echo "Fertig. APK in ca. 5 Minuten unter https://github.com/$U/TacVisor/releases"
