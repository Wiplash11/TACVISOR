# TacVisor – AR · SCAN · TRACK · NAV (Android)

Eigenständige Android-App (ab Android 8.0) mit taktischem Neon-HUD über dem Live-Kamerabild,
KI-Objekterkennung und einem internen KI-Agenten, der alle Systeme aktiv hält.

![TacVisor – mehrere Personen automatisch erkannt](docs/visor_personen.jpg)

| Tiere mit Art-Bestimmung | Live-Karte mit Spur & Wegpunkt | SCAN-Liste |
|---|---|---|
| ![Tiere](docs/visor_tiere.jpg) | ![Karte](docs/karte.jpg) | ![Scan](docs/scan.jpg) |

*Vorschau aus dem Test mit echter KI (Testvideo/-bild statt Handykamera, Test-Kartenkacheln).*

## APK bauen (über GitHub)
**Schritt 1 – leeres Repository anlegen:** auf github.com → **New repository** → Name `TacVisor` →
*nichts* ankreuzen (kein README, keine .gitignore, keine Lizenz) → **Create repository**.

**Schritt 2 – hochladen (einen Weg wählen):**
- **A) Windows, ein Klick:** `GitHub-Upload.bat` doppelklicken (braucht [Git für Windows](https://git-scm.com/download/win)).
  Das Projekt ist bereits ein fertiges Git-Repository – das Skript fragt nur den Benutzernamen und lädt hoch.
- **B) Mac/Linux:** `bash github-upload.sh`
- **D) Nur 2 Dateien (auch vom Handy):** `TacVisor-src.zip` hochladen (*Add file → Upload files*), danach
  *Add file → Create new file*, Name `.github/workflows/android.yml` eintippen, Inhalt der Datei `android.yml` einfügen, *Commit*.
  GitHub entpackt die ZIP beim Build automatisch.
- **C) Nur Browser:** im neuen Repo *uploading an existing file* → den **Inhalt** dieses Ordners hineinziehen → *Commit changes*.
  Wichtig: Der versteckte Ordner `.github` muss mit. Fehlt er danach, *Add file → Create new file*,
  als Name `.github/workflows/android.yml` eintippen und den Inhalt dieser Datei einfügen.

**Schritt 3 – APK holen:** Der Build startet automatisch (Tab **Actions**, ca. 5 Min.).
Danach rechts unter **Releases** → neuester „TacVisor Build“ → `TacVisor.apk` am Handy antippen und installieren
(„Installation aus unbekannten Quellen“ erlauben). Beim ersten Start Kamera, Standort und Benachrichtigungen erlauben.

Updates: Jede neue APK hat dieselbe Signatur und installiert sich über die alte. Neuer Build jederzeit:
*Actions → Android APK → Run workflow*.

## Funktionen
| Bereich | Umsetzung |
|---|---|
| **VISOR** | Live-Kamera immer in höchster Auflösung (bis 4K/UHD), Dauer-Autofokus auch beim Zoomen, gestrichelte Erfassungsrahmen, Distanz und Bewegung je Kontakt (nähert sich / entfernt sich / quert / steht) |
| **Objekt-Erkennung** | On-Device-KI (EfficientDet-Lite0, 80 Objektklassen wie Person, Hund, Auto, Velo), läuft offline; Ziel antippen = erfassen |
| **Distanz (AR)** | Aus Objektgrösse, Kamera-Sichtfeld und Neigung geschätzt (~ = unsicher, z. B. Objekt angeschnitten) |
| **GNSS** | GPS, Galileo, GLONASS (und BeiDou) gleichzeitig – Android kombiniert alle Systeme automatisch. Anzeige der Satelliten je System im Fix, Signalstärke, Position, Höhe, Genauigkeit, 2D/3D |
| **Kompass / IMU** | Kalibrierstatus, geografisch Nord (Deklination), Stabilität, Kompassband mit Ziel- und Wegpunkt-Markierung |
| **SCAN** | Alle erkannten Objekte mit Distanz/Richtung |
| **TRACK** | GPS-Aufzeichnung (läuft auch bei ausgeschaltetem Bildschirm), Statistik, Wegpunkte/Marker, Navigation, GPX-Export |
| **Live-Minikarte** | Echte Karte (swisstopo), dreht mit der Blickrichtung, roter Pfeil = du, grüner Kreis = Ortungsgenauigkeit, gelbe Spur = dein Weg seit Start (bleibt 6 h), orange = aufgezeichneter Track, Linie zum aktiven Wegpunkt |
| **Ortung** | GPS mit 2 Messungen/s + Fused-Provider (Android 12+), beste Quelle wird gewählt, Ausreisser verworfen, Kalman-Glättung mit flüssiger Fortschreibung zwischen den Messungen |
| **MAP** | swisstopo / OpenTopoMap / OSM, grün getönt, Track, Spur, Wegpunkte, Ziel; externe Karten-App |
| **Offline-Karten** | Jede angezeigte Kachel wird gespeichert; „Gebiet offline speichern“ lädt 3 km Umkreis (Zoom 12–17, ca. 15–25 MB, nur swisstopo) |
| **Mehrere Ziele automatisch** | Alle Personen, Tiere und Fahrzeuge werden gleichzeitig erkannt und markiert (P1, P2 … rot · T1 … orange · F1 … blau), jeweils mit Distanz und Bewegung (nähert sich / entfernt sich / quert / steht). Oben das Lagebild, z. B. „LAGE: 2 PERSONEN · 1 HUND“. Hauptziel = nächste Person, sonst nächstes Tier (Antippen = manuell wählen) |
| **Tierart** | Tiere werden zusätzlich genauer bestimmt (z. B. Fuchs, Reh/Hirsch, Wildschwein, Hund, Katze, Greifvogel) |
| **Karte LIVE (Standard)** | **Google Maps LIVE** – Satellitenbild in der Minikarte, Hybrid-Karte im MAP-Tab (offizielle Google-Einbettung, kein API-Schlüssel nötig). Dreht mit der Blickrichtung, der rote Pfeil wird zwischen den Aktualisierungen in Echtzeit aus dem GPS nachgeführt. „● LIVE“ zeigt die Aktualität der Ortung. Knöpfe **Google Maps** und **Google Earth** öffnen die Position in den Google-Apps |
| **Offline automatisch** | Ohne Netz schaltet die Karte automatisch auf die gespeicherte swisstopo-Karte (inkl. Spur und Wegpunkten) und zurück, sobald wieder online. Weitere Quellen: swisstopo Karte/Luftbild, Google Satellit/Karte/Gelände (mit eigenem API-Schlüssel), OpenTopoMap, OSM. Minikarte antippen = Google LIVE ↔ Offline-Karte |
| **Flüssiges Bild** | Das Kamerabild läuft in Full HD mit 30 Bildern/s und wird direkt vom System angezeigt. Beim Schwenken ruhen Nachschärfung, Schärfemessung und Fokus-Eingriffe, die KI-Erkennung rechnet in einem eigenen Thread. In EINST. lässt sich „Maximal bis UHD“ wählen (kann ruckeln). Fotos nutzen immer die volle Sensorauflösung |
| **Immer scharf** | Hält man das Handy ruhig, misst der Fokus-Agent (`focus.js`) laufend die Schärfe: Bei Unschärfe und nach jedem Zoom startet er den Autofokus neu. Hilft das nicht, oder beim Antippen, sucht er selbst die schärfste Linsenstellung (nur wenn die Kamera manuellen Fokus erlaubt). Fotos warten bis zu 0,9 s auf ein scharfes Bild. Digitales Nachschärfen hebt nur vorhandene Kanten hervor, es erzeugt keine zusätzliche Auflösung |
| **Standort sofort** | Nach der Freigabe startet die Ortung ohne weiteres Zutun, auch bei jedem späteren Start. Bis zum ersten Fix wird die letzte bekannte Position gezeigt. Ist der Standort am Handy ausgeschaltet, fragt Android einmal, ob er eingeschaltet werden soll |
| **FOTO / VIDEO** | Mit HUD-Einblendung und Datenstempel → Galerie (Bilder/Filme › TacVisor) |
| **MARKER / WEGPUNKT** | Marker = berechnete Position des erfassten Ziels; Wegpunkt = eigene Position |
| **TOOLS** | Agent-Protokoll, Lagebericht (gesprochen), Licht, Zoom, Neigung, Luftdruck, Akku-Temperatur |
| **EINST.** | Thema (TACVIS/NEON), KI an/aus, Vibration, Auflösung, Erkennungsrate/-schwelle, Kartenquelle |

## Datenschutz
Keine Gesichtserkennung, keine Identifizierung und keine Verfolgung von Personen: keine Kennungen, kein Zielaufschalten, Personen werden nie auf der Karte oder als Marker gespeichert – angezeigt wird nur, ob sich jemand nähert oder entfernt. Die KI erkennt nur Objektarten (Person, Tierart, Fahrzeug). Alle Analysen laufen auf dem Gerät.

## Google-Karten (optional)
In der Google Cloud Console ein Projekt anlegen, die **Map Tiles API** aktivieren, einen API-Schlüssel erstellen und unter EINST. eintragen (Google verlangt ein Abrechnungskonto; es gibt ein monatliches Gratiskontingent). Google-Kacheln werden gemäss Google-Bedingungen nicht offline gespeichert.

## Interner KI-Agent – hält alles aktiv
Läuft jede Sekunde (Oberfläche) bzw. alle 15 s (Hintergrunddienst) und handelt selbstständig:
- Kamera eingefroren/abgestürzt → Neustart
- KI-Erkennung gestört → neu laden (GPU → CPU-Rückfall), Rate passt sich der Gerätelast an
- GPS-Fix verloren → Empfänger neu starten; Positionsdaten stocken (> 6 s) → auffrischen
- Kartenquelle antwortet nicht → neu laden / Ersatzquelle; ausserhalb der Schweiz → automatisch andere Karte
- KI-Modell zu langsam → automatisch schnelleres Modell
- Lagebild: meldet Zusammensetzung („2 Personen, 1 Hund erkannt“) und warnt, wenn sich jemand nähert (< 15 m)
- Lagesensoren ohne Daten → neu registrieren; Kompass ungenau → Hinweis „Acht bewegen“
- Hintergrunddienst weg → neu starten; Oberfläche abgestürzt → automatisch neu aufbauen
- Akku ≤ 20 % oder Gerät heiss → Sparmodus (720p, KI-Rate ⅓), danach automatisch zurück
- Akku ≤ 7 % während Video → Aufnahme sichern
- Ziel verloren / wieder erfasst, Wegpunkt erreicht → Meldung im Systemprotokoll
- Bildschirm bleibt an; Track-Aufzeichnung per Vordergrunddienst + WakeLock

Hinweis: Die Objekterkennung ist ein neuronales Netz; der Agent selbst arbeitet regelbasiert auf dem Gerät
(kein Cloud-Sprachmodell, keine Daten verlassen das Handy – ausser Kartenkacheln).

## Technik
Java (Android SDK 35, minSdk 26, AGP 8.7.3, Gradle 8.9) + HUD als Web-Oberfläche in einer WebView
(`app/src/main/assets/web`). Sensoren, GNSS, Track, Speichern und Vibration nativ (`ch.tacvisor.app`).
Die KI-Modelle (EfficientDet-Lite2/Lite0, Tierart-Klassifikator) werden beim Build automatisch geladen; ein Reservemodell liegt fest im Projekt.

Im Browser testbar: `assets/web` per lokalem Webserver öffnen (`?demo` zeigt eine Test-Erkennung).

## Grenzen
- Distanz ist eine Schätzung (typisch ±15–25 %), keine Laser-/LiDAR-Messung.
- Der Detektor kennt 80 Objektklassen; Wildtiere wie Reh oder Fuchs erkennt er oft als „Tier“ ähnlicher Form – die Tierart-Bestimmung korrigiert das, ist aber nicht immer sicher.
- Fokuspunkt-Steuerung hängt vom Handy ab; unterstützt die Kamera sie nicht, bleibt Dauer-Autofokus + digitale Nachschärfung aktiv (Anzeige „AF“ statt „AF ZIEL“). Für maximale Details in EINST. 4K wählen.
- Google Maps LIVE braucht Internet; offline übernimmt die gespeicherte swisstopo-Karte (vorab mit „Gebiet offline speichern“ laden).
- Signaturschlüssel liegt öffentlich im Repo → nur für private Nutzung, nicht für den Play Store.


Der KI-Agent spricht nicht: alle Meldungen erscheinen still als Text im Systemprotokoll und als kurze Einblendung.

## Optik: TACVIS und NEON

In EINST. → *Thema* wählbar. **TACVIS** (Standard) ist eine kühle KI-System-Optik: Systemprotokoll, Sensoren und Lagebeurteilung (Ortung, Erkennungssicherheit, Kompass, Akku – nur eigene Gerätedaten) links, runde Live-Karte rechts, Laufzeile mit Kamera, Auflösung und Uhrzeit, feiner Zielring. **NEON** ist die ursprüngliche grüne Optik. Das Layout passt sich jedem Seitenverhältnis an (Handy 16:9 bis 21:9, Tablet 4:3).

Schriften: Rajdhani, IBM Plex Mono, Space Grotesk – alle unter SIL Open Font License 1.1.
