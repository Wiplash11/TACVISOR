// KI-Agent: überwacht laufend alle Teilsysteme, repariert selbstständig
// (Kamera, KI-Erkennung, GPS, Sensoren, Hintergrunddienst), passt Leistung an
// Akku/Temperatur an und meldet Ereignisse still als Text (keine Sprachausgabe).

import { N } from './native.js';

export class Agent {
  constructor(app) {
    this.app = app;
    this.log = [];
    this.cool = {};
    this.eco = false;
    this.t0 = Date.now();
    this.repairs = 0;
    this.gpsLost = false;
    this.throttled = false;
    this.permAsked = false;
  }

  get uptime() { return Date.now() - this.t0; }

  can(key, ms) {
    const n = Date.now();
    if (this.cool[key] && n - this.cool[key] < ms) return false;
    this.cool[key] = n;
    return true;
  }

  note(level, text) {   // still: nur Systemprotokoll + Einblendung, keine Sprache
    const e = { t: new Date(), level, text };
    this.log.unshift(e);
    if (this.log.length > 200) this.log.length = 200;
    this.app.onAgentNote(e);
  }

  status() {
    if (this.eco) return { t: 'SPARMODUS', c: 'warn' };
    return { t: 'AKTIV ✓', c: '' };
  }

  tick() {
    const a = this.app, ns = a.ns || {}, s = a.settings;
    if (document.hidden) return;

    // ---------- Optik / Kamera
    const c = a.cam;
    if (c.state === 'error' && this.can('cam', 6000)) {
      this.repairs++;
      this.note('warn', `Optik-Fehler (${c.error || 'unbekannt'}) – Kamera wird neu gestartet`);
      a.startCamera();
    } else if (c.state === 'live' && performance.now() - c.lastFrameAt > 3500 && this.can('camfreeze', 8000)) {
      this.repairs++;
      this.note('warn', 'Optik eingefroren – Kamera neu gestartet');
      a.startCamera();
    } else if (c.state === 'noperm' && N.hasCamera() && this.can('camperm', 3000)) {
      a.startCamera();
    }

    // ---------- KI-Erkennung
    const d = a.det;
    if (s.detect) {
      if (d.status === 'AUS' && this.can('detinit', 5000)) a.initDetector(false);
      if (d.status === 'FEHLER' && this.can('det', 20000)) {
        this.repairs++;
        const cpu = d.delegate === 'GPU' || /gpu|webgl/i.test(d.error);
        this.note('warn', `KI-Erkennung gestört – lade neu${cpu ? ' im CPU-Modus' : ''}`);
        a.initDetector(cpu);
      }
      // adaptive Rate: Erkennung darf das Bild nicht ruckeln lassen
      const base = 1000 / s.rate * (this.eco ? 3 : 1);
      if (d.status === 'AKTIV' && d.avgMs > 0) {
        if (d.avgMs > base * 0.75) {
          d.interval = Math.min(1000, Math.max(base, d.avgMs * 1.6));
          if (!this.throttled && this.can('thr', 30000)) { this.throttled = true; this.note('info', `Erkennung angepasst auf ${(1000 / d.interval).toFixed(1)} Bilder/s (Gerätelast)`); }
        } else {
          d.interval = base;
          this.throttled = false;
        }
      }
    } else if (d.status === 'AKTIV') {
      d.close();
    }

    // ---------- Berechtigung / GPS
    if (ns.perm === false) {
      if (this.can('perm', 60000)) this.note('bad', 'Standort-Berechtigung fehlt');
      if (!this.permAsked) { this.permAsked = true; N.requestPermissions(); }
    } else if (ns.gpsOn === false) {
      if (this.can('gpsoff', 120000)) this.note('bad', 'GPS ausgeschaltet');
    } else if (ns.perm) {
      const lost = ns.fixAge < 0 || ns.fixAge > 15000;
      if (lost && this.uptime > 25000 && this.can('gps', 30000)) {
        this.repairs++;
        if (!this.gpsLost) this.note('warn', 'GPS-Fix verloren – Empfänger neu gestartet');
        else this.note('info', 'Suche weiter Satelliten – Empfänger erneut gestartet');
        this.gpsLost = true;
        N.restartGps();
      } else if (!lost && ns.fixAge > 6000 && this.uptime > 20000 && this.can('gpsstall', 20000)) {
        // Echtzeit sicherstellen: Positionsdaten stocken (> 6 s) → Empfänger auffrischen
        this.repairs++;
        this.note('info', 'GPS-Daten stocken – Empfänger aufgefrischt');
        N.restartGps();
      } else if (!lost && this.gpsLost) {
        this.gpsLost = false;
        this.note('ok', `GPS-Fix wieder da (± ${Math.round(ns.acc || 0)} m, ${ns.satUsed || 0} Satelliten)`);
      }
    }

    // ---------- Kompass / Lagesensoren
    if (ns.orientAge != null && (ns.orientAge < 0 || ns.orientAge > 3000) && this.uptime > 8000 && this.can('sens', 20000)) {
      this.repairs++;
      this.note('warn', 'Lagesensoren antworten nicht – neu gestartet');
      N.restartSensors();
    }
    if (ns.compAcc != null && ns.compAcc <= 1 && ns.orientAge >= 0 && this.can('comp', 180000)) {
      this.note('warn', 'Kompass ungenau – Handy in Form einer Acht bewegen');
    }

    // ---------- Hintergrunddienst
    if (ns.perm && ns.svc === false && this.uptime > 10000 && this.can('svc', 20000)) {
      this.repairs++;
      this.note('info', 'Hintergrunddienst neu gestartet');
      N.ensureService();
    }

    // ---------- Akku / Temperatur → Sparmodus
    // Volle Qualität (4K) bleibt, so lange es geht – Sparmodus erst bei kritischem Akku oder Hitze
    const lowBat = ns.bat >= 0 && ns.bat <= 10 && !ns.chg;
    const hot = (ns.thermal || 0) >= 4 || (ns.bTemp || 0) >= 48;
    if ((lowBat || hot) && !this.eco) {
      this.eco = true;
      this.note('warn', hot ? 'Gerät sehr heiss – Auflösung vorübergehend 1080p, KI-Rate reduziert' : `Akku ${ns.bat} Prozent – Sparmodus aktiv (1080p)`);
      a.applyEco(true);
    } else if (this.eco && !lowBat && !hot && ((ns.bat || 0) > 15 || ns.chg) && (ns.thermal || 0) < 3 && (ns.bTemp || 0) < 44) {
      this.eco = false;
      this.note('ok', 'Sparmodus beendet – wieder volle Auflösung');
      a.applyEco(false);
    }
    if (ns.bat >= 0 && ns.bat <= 7 && !ns.chg && a.rec.on) {
      a.stopVideo();
      this.note('bad', 'Akku kritisch – Videoaufnahme gesichert und beendet');
    }

    // ---------- Track ohne Empfang
    if (ns.trk && ns.fixAge > 60000 && this.can('trkgps', 120000)) {
      this.note('warn', 'Track: seit über einer Minute kein GPS-Empfang');
    }

    // ---------- Video-Aufnahme
    if (a.rec.on && a.rec.error && this.can('recerr', 10000)) {
      this.note('bad', `Videoaufnahme gestört (${a.rec.error}) – wird gesichert`);
      a.stopVideo();
    }

    // ---------- Wegpunkt-Navigation
    const wp = a.activeWp();
    if (wp && a.ns.lat != null && ns.acc < 30) {
      const dist = a.distTo(wp);
      if (dist < Math.max(8, ns.acc * 1.5) && this.can('wp' + wp.id, 600000)) {
        this.note('ok', `Wegpunkt ${wp.name} erreicht`);
      }
    }

    // ---------- Schärfe-Wächter: Unschärfe erkennen und automatisch neu scharfstellen
    const sh = a.sharp, cs = a.cam;
    if (sh && cs.state === 'live') {
      const now = performance.now();
      if (sh.state === 'UNSCHARF' && sh.blurSince && now - sh.blurSince > 700 && this.can('refocus', 2500)) {
        a.refocus();
        this.refocusN = (this.refocusN || 0) + 1;
        if (this.can('refocusNote', 20000)) this.note('info', 'Unschärfe erkannt – Kamera neu scharfgestellt');
        sh.blurSince = now;   // nächster Versuch frühestens nach Ablauf der Sperre
      }
      if (sh.state === 'SCHARF') this.refocusN = 0;
    }

    // ---------- Bildaufbereitung (Schärfe) & Bildrate
    if (a.enh && a.enh.lost && this.can('enhlost', 30000)) this.note('warn', 'GPU-Bildaufbereitung unterbrochen – Originalbild aktiv');
    if (a.enhOn && a.perf.fps < 18 && this.uptime > 15000) {
      if (!this.slowSince) this.slowSince = Date.now();
      else if (Date.now() - this.slowSince > 5000 && !this.enhReduced) {
        this.enhReduced = true;
        a.reduceEnhance();
        this.note('info', 'Bildaufbereitung reduziert – Anzeige bleibt flüssig');
      }
    } else this.slowSince = 0;

    // ---------- Karte: Quelle erreichbar? Ausserhalb CH?
    if (this.can('map', 10000)) {
      const m = a.checkMap();
      if (m) { this.repairs++; this.note('warn', m); }
    }

    // ---------- KI-Modell: Lite2 zu langsam → Lite0 (nur im Auto-Modus)
    if (s.model === 'auto' && d.status === 'AKTIV' && d.modelKey === 'lite2') {
      if (d.avgMs > 200) this.slowModel = (this.slowModel || 0) + 1; else this.slowModel = 0;
      if (this.slowModel >= 8) {
        this.slowModel = 0;
        this.note('info', `KI-Modell zu langsam auf diesem Gerät (${Math.round(d.avgMs)} ms) – wechsle auf schnelles Modell`);
        a.useFastModel();
      }
    }

    // ---------- Ortungsqualität
    if (ns.acc > 30 && ns.fixAge >= 0 && ns.fixAge < 5000 && this.uptime > 60000 && this.can('acc', 300000)) {
      this.note('warn', `Ortung ungenau (± ${Math.round(ns.acc)} m) – freie Sicht zum Himmel verbessert den Empfang`);
    }

    // ---------- Speicher
    const pm = performance.memory;
    if (pm && pm.usedJSHeapSize > pm.jsHeapSizeLimit * 0.85 && this.can('mem', 60000)) {
      this.log.length = Math.min(this.log.length, 30);
      this.note('warn', 'Arbeitsspeicher knapp – Puffer bereinigt');
    }
  }

  report() {
    const a = this.app, ns = a.ns || {};
    const parts = [];
    if (ns.lat != null && ns.fixAge >= 0 && ns.fixAge < 15000) parts.push(`GPS-Fix mit ${ns.satUsed || 0} Satelliten, Genauigkeit plus minus ${Math.round(ns.acc || 0)} Meter, Höhe ${Math.round(ns.alt || 0)} Meter`);
    else parts.push('Kein GPS-Fix');
    parts.push(`Blickrichtung ${Math.round(a.heading)} Grad ${a.cardinalLong(a.heading)}`);
    parts.push(ns.compAcc >= 3 ? 'Kompass kalibriert' : 'Kompass ungenau');
    if (a.det.status === 'AKTIV') parts.push(`KI-Erkennung aktiv, ${a.tracker.visible(performance.now()).length} Objekte im Bild`);
    else parts.push(`KI-Erkennung ${a.det.status.toLowerCase()}`);
    if (a.lage.text) parts.push(`Im Bild: ${a.lage.text.replace(/ · /g, ', ')}`);
    const t = a.target;
    if (t && t.dist) parts.push(`Nächster Kontakt: ${t.species || a.label(t.cls)} in ${t.dist.toFixed(0)} Metern${t.move ? ', ' + t.move.toLowerCase() : ''}`);
    if (ns.bat >= 0) parts.push(`Akku ${ns.bat} Prozent`);
    if (ns.trk) parts.push(`Track ${(ns.trkDist / 1000).toFixed(2).replace('.', ',')} Kilometer`);
    parts.push(`${this.repairs} automatische Korrekturen seit Start`);
    const txt = 'Lagebericht: ' + parts.join('. ') + '.';
    this.note('info', txt);
    return txt;
  }
}
