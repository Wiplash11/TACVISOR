// TacVisor – Hauptlogik des HUD
import { N, isNative, nativeState, nativeInfo } from './native.js';
import { Detector, Tracker, LABELS, HEIGHTS, groupOf, SpeciesClassifier, PLURAL } from './detect.js';
import { Agent } from './agent.js';
import { MapView, LAYERS, tileUrls } from './map.js';
import { Enhancer } from './enhance.js';
import { GoogleLive } from './gmap.js';
import { Sharpness } from './sharp.js';
import { FocusAgent } from './focus.js';

const $ = (id) => document.getElementById(id);
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const DEMO = !isNative && /demo/.test(location.search);
const FORCE_CPU = /cpu/.test(location.search);

// ------------------------------------------------------------------ Einstellungen
const DEFAULTS = { detect: true, haptic: true, photoHud: true, videoHud: false, theme: 'tacvis', trueNorth: true,
  res: 'auto', rate: '10', thresh: '0.45', mapLayer: 'google_live', overlay: true,
  focusTarget: true, sharpen: true, dimBg: false, mapRotate: true, model: 'auto', mapTint: true, googleKey: '' };
function load(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
const settings = Object.assign({}, DEFAULTS, load('tv.settings', {}));
if (settings.theme === 'nexus') settings.theme = 'tacvis';   // alte Bezeichnung übernehmen
if (!load('tv.resAuto', false)) { save('tv.resAuto', true); if (settings.res === '4k') { settings.res = 'auto'; save('tv.settings', settings); } }   // 1.10: flüssig geht vor UHD
delete settings.speech;                                         // Sprachausgabe gibt es nicht mehr
settings.rate = Number(settings.rate); settings.thresh = Number(settings.thresh);
let points = load('tv.points', []);           // Wegpunkte + Marker
let activeWpId = load('tv.activeWp', null);

// ------------------------------------------------------------------ Zustand
const video = $('video'), ar = $('ar'), actx = ar.getContext('2d');
const enhCv = $('enh');
let enh = null, enhOn = false, enhMax = load('tv.enhOff', false) ? 0 : 3840;   // enhMax: grösste Breite der Bildaufbereitung (0 = aus)
const sharp = new Sharpness();   // Schärfe-Messung
const perf = { fps: 60, frames: 0, t: performance.now(), slowSince: 0 };
const focus = { supported: null, lastAt: 0, lastX: -1, lastY: -1, tid: null, state: 'AUTO', tap: null };
const tape = $('tape'), tctx = tape.getContext('2d');
const af = new FocusAgent({ track: () => cam.state === 'live' ? cam.track : null, caps: () => cam.caps || {}, sharp, busy: () => rec.on });
let S = 1, W = 1280, H = 720, dpr = 1, adpr = 1;
let headTgt = 0, pitchS = 0, rollS = 0, lastFrameT = 0, frameDt = 16;   // Sensorwerte, pro Bild weich nachgeführt
let ns = {};
let info = nativeInfo();
let heading = 0, headingInit = false;
let tab = 'visor';
let target = null;                    // nächster Kontakt (nur Entfernung/Fokus, keine Verfolgung)
let trackPts = [];
let origin = null;                    // lokaler Nullpunkt für Geschwindigkeiten
let zoomFactor = 1, torchOn = false;

const cam = { state: 'off', stream: null, track: null, lastFrameAt: 0, lastTime: -1, label: '', error: '', starting: false, minZoom: 1 };
const rec = { on: false, mr: null, start: 0, chain: Promise.resolve(), name: '', canvas: null, ctx: null, error: '' };
const det = new Detector();
const tracker = new Tracker();

const app = {
  get ns() { return ns; }, settings, cam, rec, det, tracker,
  get heading() { return heading; }, get target() { return target; },
  startCamera, initDetector, applyEco, stopVideo, activeWp, distTo, label, cardinalLong,
  onAgentNote, perf, focus,
  get enh() { return enh; }, get enhOn() { return enhOn; },
  sharp,
  af, ensureResolution, get moving() { return motionNow.on; },
  // Zu langsam: erst Full HD, dann Nachschärfung ganz aus – das Originalbild bleibt in voller Auflösung
  // Im flüssigen Modus sofort ganz aus, auch für die nächsten Starts (bis der Schalter neu gesetzt wird)
  reduceEnhance() { if (settings.res === 'auto') { enhMax = 0; save('tv.enhOff', true); } else if (enhMax > 1920) enhMax = 1920; else enhMax = 0; sizeEnh(); },
  get contacts() { return contacts; }, get lage() { return lage; },
  checkMap() { return checkMap(); },
  useFastModel() { det.close(); return initDetector(false, 'lite0'); },
  get pos() { return posNow(); },
};
const agent = new Agent(app);

// ------------------------------------------------------------------ Layout
function layout() {
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  S = Math.min(innerHeight / 720, innerWidth / 1180);
  W = innerWidth / S; H = innerHeight / S;
  const hud = $('hud');
  hud.style.setProperty('--s', S);
  hud.style.setProperty('--W', W + 'px');
  hud.style.width = W + 'px'; hud.style.height = H + 'px';
  adpr = Math.min(dpr, 2);   // AR-Ebene: 2× reicht für scharfe Linien und spart viel Füllrate
  ar.width = Math.round(innerWidth * adpr); ar.height = Math.round(innerHeight * adpr);
  sizeEnh();
  const r = $('compass').getBoundingClientRect();
  tape.width = Math.round(r.width * dpr); tape.height = Math.round(r.height * dpr);
  uiRects = ['syslog', 'status', 'assess', 'mini', 'pos', 'actions', 'compass', 'ticker', 'brand', 'tabs'].map(id => $(id) && $(id).getBoundingClientRect())
    .filter(b => b && b.width > 0).map(b => ({ x: b.left - 4, y: b.top - 4, w: b.width + 8, h: b.height + 8 }));
}
let uiRects = [];
// Kamerabild in echten Bildschirm-Pixeln zeichnen, sonst geht die UHD-Auflösung wieder verloren
function sizeEnh() {
  if (!enhMax) return;
  const w = Math.min(Math.round(innerWidth * (window.devicePixelRatio || 1)), enhMax), h = Math.round(w * innerHeight / innerWidth);
  if (enhCv.width !== w || enhCv.height !== h) { enhCv.width = w; enhCv.height = h; }
}
addEventListener('resize', () => { layout(); miniMap.refresh(); bigMap.refresh(); });

// ------------------------------------------------------------------ Hilfen
const pad = (n, l = 2) => String(Math.floor(n)).padStart(l, '0');
const hms = (ms) => { const s = Math.max(0, ms / 1000); return `${pad(s / 3600)}:${pad(s / 60 % 60)}:${pad(s % 60)}`; };
const norm = (a) => ((a % 360) + 360) % 360;
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const cardinal = (h) => CARD[Math.round(norm(h) / 45) % 8];
const CARD_L = ['Nord', 'Nordost', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Nordwest'];
function cardinalLong(h) { return CARD_L[Math.round(norm(h) / 45) % 8]; }
function label(cls) { return LABELS[cls] || String(cls).toUpperCase(); }
function setTxt(el, t, cls) { if (el.textContent !== t) el.textContent = t; if (cls !== undefined && el.className !== cls) el.className = cls; }
function geoDist(la1, lo1, la2, lo2) {
  const p1 = la1 * D2R, p2 = la2 * D2R, dp = p2 - p1, dl = (lo2 - lo1) * D2R;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 12742000 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function geoBearing(la1, lo1, la2, lo2) {
  const p1 = la1 * D2R, p2 = la2 * D2R, dl = (lo2 - lo1) * D2R;
  return norm(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) * R2D);
}
function hasFix() { return ns.lat != null && ns.fixAge >= 0 && ns.fixAge < 20000; }

// ---- Positionsfilter (Kalman): glättet Sprünge, gewichtet nach Genauigkeit,
//      und schreibt die Bewegung zwischen zwei Fixes flüssig fort.
const kf = { lat: null, lon: null, v: 0, t: 0, n: null, spd: 0, brg: 0 };
function filterPos() {
  if (ns.lat == null || ns.fixAge < 0) return;
  if (ns.fixN != null && ns.fixN === kf.n) return;
  kf.n = ns.fixN;
  const now = performance.now(), acc = Math.max(1, ns.acc || 25);
  if (kf.lat == null || now - kf.t > 30000) { Object.assign(kf, { lat: ns.lat, lon: ns.lon, v: acc * acc, t: now }); return; }
  const dt = Math.min(10, (now - kf.t) / 1000); kf.t = now;
  const spd = ns.spd || 0;
  kf.v += dt * (2 + spd * spd * 2);
  const K = kf.v / (kf.v + acc * acc);
  kf.lat += K * (ns.lat - kf.lat); kf.lon += K * (ns.lon - kf.lon); kf.v = (1 - K) * kf.v;
  kf.spd = spd; kf.brg = ns.brg != null ? ns.brg : kf.brg;
}
function posNow() {
  if (kf.lat == null) return ns.lat != null ? { lat: ns.lat, lon: ns.lon, acc: ns.acc || 0 } : null;
  let lat = kf.lat, lon = kf.lon;
  const dt = Math.min(1.5, (performance.now() - kf.t) / 1000);
  if (kf.spd > 0.6 && dt > 0) {
    const d = kf.spd * dt;
    lat += d * Math.cos(kf.brg * D2R) / 110540;
    lon += d * Math.sin(kf.brg * D2R) / (111320 * Math.cos(lat * D2R));
  }
  return { lat, lon, acc: Math.min(ns.acc || 99, Math.sqrt(kf.v)) };
}

// ---- Spur seit Start (bleibt 6 h gespeichert)
let trail = (() => { const t = load('tv.trail', null); return t && Date.now() - t.t < 6 * 3600e3 ? t.p : []; })();
let trailSaved = 0;
function updateTrail() {
  const p = posNow();
  if (!p || !hasFix() || (ns.acc || 99) > 25) return;
  const l = trail[trail.length - 1];
  if (!l || geoDist(l[0], l[1], p.lat, p.lon) >= Math.max(2.5, (ns.acc || 5) * 0.4)) {
    trail.push([+p.lat.toFixed(7), +p.lon.toFixed(7)]);
    if (trail.length > 4000) trail.splice(0, trail.length - 4000);
    miniMap.setTrail(trail); if (tab === 'map') bigMap.setTrail(trail);
  }
  if (Date.now() - trailSaved > 30000) { trailSaved = Date.now(); save('tv.trail', { t: Date.now(), p: trail.slice(-1500) }); }
}

// Wartet kurz, bis das Bild scharf ist (für Fotos); höchstens maxMs
async function waitSharp(maxMs) {
  const t0 = performance.now(), done = () => !af.active && sharp.state !== 'UNSCHARF' && sharp.state !== 'BEWEGUNG';
  if (sharp.state === 'UNSCHARF' && !af.active) af.refocus();
  while (!done() && performance.now() - t0 < maxMs) await new Promise(r => setTimeout(r, 60));
  return done();
}

// ---- Fokuspunkt (Autofokus und Belichtung) dem nächsten Kontakt nachführen
const TAP_HOLD = 8000;      // so lange hat ein angetippter Punkt Vorrang
async function focusAt(xn, yn, state) {
  focus.lastX = xn; focus.lastY = yn;
  const ok = await af.point(xn, yn);
  focus.state = ok ? state : 'DAUER-AF';
}
function updateFocus(now) {
  if (!settings.focusTarget || !cam.track || cam.state !== 'live' || motionNow.on || af.active || af.hold || !video.videoWidth) return;
  if (focus.tap && now - focus.tap.t < TAP_HOLD) return;
  if (!target || target.lost) {
    if (focus.state !== 'AUTO' && now - focus.lastAt > 3000) { focus.lastAt = now; focus.tid = null; focusAt(0.5, 0.5, 'AUTO'); }
    return;
  }
  const b = target.box, xn = (b.x + b.w / 2) / video.videoWidth, yn = (b.y + b.h * 0.3) / video.videoHeight; // Oberkörper/Gesicht
  const moved = Math.hypot(xn - focus.lastX, yn - focus.lastY) > 0.05;
  // Nicht zu oft: jeder neue Fokuspunkt lässt den Autofokus sichtbar nachregeln
  if ((focus.tid !== target.id && now - focus.lastAt > 1200) || (moved && now - focus.lastAt > 2500)) {
    focus.lastAt = now; focus.tid = target.id;
    focusAt(xn, yn, 'ZIEL');
  }
}
function activeWp() { return points.find(p => p.id === activeWpId) || null; }
function distTo(p) { return hasFix() ? geoDist(ns.lat, ns.lon, p.lat, p.lon) : Infinity; }
function fmtDist(m) { return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : m.toFixed(m < 100 ? 1 : 0) + ' m'; }
function toast(msg) { try { N.toast(msg); } catch (e) {} onAgentNote({ t: new Date(), level: 'info', text: msg }, true); }

// ------------------------------------------------------------------ Kamera
function resConstraints(r) {
  if (r === '4k') return { width: { ideal: 3840 }, height: { ideal: 2160 } };
  if (r === '720') return { width: { ideal: 1280 }, height: { ideal: 720 } };
  return { width: { ideal: 1920 }, height: { ideal: 1080 } };
}
function stopCamera() {
  try { cam.stream && cam.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
  cam.stream = null; cam.track = null; torchOn = false;
  if (cam.state !== 'noperm') cam.state = 'off';
}
// Tatsächlich gelieferte Auflösung (nicht die gewünschte)
function readResolution() {
  const st = cam.track && cam.track.getSettings ? cam.track.getSettings() : {};
  cam.w = video.videoWidth || st.width || 0; cam.h = video.videoHeight || st.height || 0;
  const h = Math.min(cam.w, cam.h);
  cam.label = h >= 2000 ? '4K' : h >= 1400 ? '1440p' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h ? h + 'p' : 'LIVE';
}
// Vom KI-Agenten laufend aufgerufen: liefert die Kamera weniger als UHD, obwohl sie mehr kann,
// wird die Auflösung nachgefordert. Meldet einmal still, was wirklich ankommt.
async function ensureResolution() {
  if (cam.state !== 'live' || !cam.track || rec.on || cam.resBusy) return '';
  readResolution();
  const c = cam.caps || {}, r = wantedRes();
  if (!cam.w) return '';
  if (r !== '4k') {
    const txt = `Kamera: ${cam.w}×${cam.h}, ${Math.round(cam.fps)} Bilder/s`;
    if (!cam.fps || cam.resNoted) return '';
    cam.resNoted = txt; return txt;
  }
  const tw = Math.min((c.width && c.width.max) || 3840, 3840), th = Math.min((c.height && c.height.max) || 2160, 2160);
  if (cam.w * cam.h < tw * th * 0.9 && cam.resTries < 2) {
    cam.resTries++; cam.resBusy = true;
    try { await cam.track.applyConstraints({ width: { ideal: tw }, height: { ideal: th }, frameRate: { ideal: 30 } }); } catch (e) {}
    cam.resBusy = false;
    return '';
  }
  const size = `${cam.w}×${cam.h}`;
  if (cam.resNoted === size) return '';
  cam.resNoted = size;
  return Math.min(cam.w, cam.h) >= 2000 ? `Kamera liefert UHD (${size})` : `Kamera liefert ${size} – mehr gibt dieses Gerät nicht frei`;
}
// 'auto' = flüssig: Full HD (füllt einen Handy-Bildschirm), 720p nur, wenn die Kamera sonst nicht nachkommt
const camAuto = { res: '1080', slow: 0 };
function wantedRes() { const r = settings.res === 'auto' ? camAuto.res : settings.res; return agent.eco && r === '4k' ? '1080' : r; }

// Echte Bildrate der Kamera: zählt die angezeigten Kamerabilder, auch wenn die Oberfläche beschäftigt ist
function watchFps(track) {
  cam.fps = 0; camAuto.slow = 0;
  if (!video.requestVideoFrameCallback) return;
  let n0 = null, t0 = 0;
  const step = (now, m) => {
    if (cam.track !== track) return;
    if (n0 == null || now - t0 > 5000) { n0 = m.presentedFrames; t0 = now; }
    else if (now - t0 >= 2000) {
      cam.fps = (m.presentedFrames - n0) * 1000 / (now - t0); n0 = m.presentedFrames; t0 = now;
      // Im Dunkeln belichtet die Kamera länger; dann hilft eine kleinere Auflösung nicht
      const slow = settings.res === 'auto' && camAuto.res === '1080' && cam.fps < 20 && sharp.mean > 70 && !rec.on && !document.hidden;
      camAuto.slow = slow ? camAuto.slow + 1 : 0;
      if (camAuto.slow >= 4) {
        camAuto.res = '720';
        agent.note('info', `Kamera nur ${Math.round(cam.fps)} Bilder/s – 720p für flüssiges Bild`);
        startCamera(); return;
      }
    }
    video.requestVideoFrameCallback(step);
  };
  video.requestVideoFrameCallback(step);
}
async function startCamera() {
  if (cam.starting) return;
  if (!N.hasCamera()) { cam.state = 'noperm'; return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { cam.state = 'error'; cam.error = 'keine Kamera-API'; return; }
  cam.starting = true;
  stopCamera();
  cam.state = 'start';
  const r = wantedRes();
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: Object.assign({ facingMode: { ideal: 'environment' }, frameRate: { ideal: 30 } }, resConstraints(r)) });
  } catch (e) {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment' } }); }
    catch (e2) { cam.state = 'error'; cam.error = (e2 && e2.name) || 'getUserMedia'; cam.starting = false; return; }
  }
  cam.stream = stream;
  cam.track = stream.getVideoTracks()[0];
  cam.track.onended = () => { if (cam.state === 'live') { cam.state = 'error'; cam.error = 'Stream beendet'; } };
  video.srcObject = stream;
  try { await video.play(); } catch (e) {}
  try {
    const caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {};
    cam.caps = caps;
    focus.lastX = -1; focus.tid = null; focus.tap = null; focus.state = 'AUTO';
    // Dauerhaft scharf: Autofokus, Belichtung und Weissabgleich laufend automatisch
    const adv = {};
    if (caps.focusMode && caps.focusMode.includes('continuous')) adv.focusMode = 'continuous';
    if (caps.exposureMode && caps.exposureMode.includes('continuous')) adv.exposureMode = 'continuous';
    if (caps.whiteBalanceMode && caps.whiteBalanceMode.includes('continuous')) adv.whiteBalanceMode = 'continuous';
    if (Object.keys(adv).length) await cam.track.applyConstraints({ advanced: [adv] });
    const z = $('oZoom');
    if (caps.zoom) { z.min = caps.zoom.min; z.max = caps.zoom.max; z.step = caps.zoom.step || 0.1; z.value = caps.zoom.min; cam.minZoom = caps.zoom.min || 1; }
    else { z.min = 1; z.max = 1; }
    zoomFactor = 1;
  } catch (e) {}
  try { cam.imageCapture = typeof ImageCapture !== 'undefined' ? new ImageCapture(cam.track) : null; } catch (e) { cam.imageCapture = null; }
  cam.state = 'live';
  cam.resTries = 0; cam.resNoted = '';
  readResolution();
  af.reset();
  watchFps(cam.track);
  cam.lastFrameAt = performance.now();
  cam.starting = false;
  hideSplash();
}

// ------------------------------------------------------------------ KI-Erkennung
const species = new SpeciesClassifier();
async function initDetector(cpu, prefer) {
  if (!settings.detect) return;
  const pref = prefer || (settings.model === 'lite0' ? 'lite0' : 'lite2');
  await det.init(0.15, !!cpu || FORCE_CPU, pref);
  det.interval = 1000 / settings.rate;
  if (det.status === 'AKTIV') {
    agent.note('ok', `KI-Erkennung bereit (${det.model}, ${det.delegate})`);
    if (!species.cls) species.init(det.fileset, det.vision, det).then(() => { if (species.status === 'AKTIV') agent.note('ok', 'Tierart-Bestimmung bereit'); });
  }
}
// Mindest-Sicherheit je Gruppe: Personen/Tiere empfindlicher (der Tracker filtert Fehlalarme)
function minScore(cls) {
  const t = settings.thresh, g = groupOf(cls);
  const base = t <= 0.35 ? 0.2 : t <= 0.45 ? 0.3 : 0.45;
  return g === 'P' || g === 'T' ? base : base + 0.15;
}

// Demo-Erkennung für Browser-Tests ohne Modell (?demo): 2 Personen + 1 Hund
function demoDetections(now) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) return [];
  const j = Math.sin(now / 700) * 0.004, k = (now / 1000) % 20;
  return [
    { cls: 'person', score: 0.91, x: vw * (0.472 + j), y: vh * 0.33, w: vw * 0.09, h: vh * 0.39 },
    { cls: 'person', score: 0.62, x: vw * 0.25, y: vh * (0.42 - k * 0.002), w: vw * 0.065, h: vh * (0.27 + k * 0.004) },
    { cls: 'dog', score: 0.55, x: vw * (0.62 - k * 0.003), y: vh * 0.6, w: vw * 0.07, h: vh * 0.1 },
  ];
}

// ------------------------------------------------------------------ Ziel-Geometrie
function fov() {
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  let hf = (info.hfov || 66) * D2R;
  if (vh > vw) hf = (info.vfov || 51) * D2R;                  // Hochformat-Stream
  const th = Math.tan(hf / 2) / zoomFactor;
  return { th, tv: th * vh / vw, vw, vh };
}
const PRIO = { P: 0, T: 1, F: 2 };
const GCOL = { P: '#ff2b2b', T: '#ffa22b', F: '#3ad7ff' };
const GCOLA = { P: 'rgba(255,43,43,', T: 'rgba(255,162,43,', F: 'rgba(58,215,255,' };

function measure(t, now) {
  const f = fov(), b = t.box, pitch = (ns.pitch || 0) * D2R;
  const xn = (b.x + b.w / 2) / f.vw;
  const yTop = b.y / f.vh, yBot = (b.y + b.h) / f.vh;
  const eTop = pitch + Math.atan((0.5 - yTop) * 2 * f.tv);
  const eBot = pitch + Math.atan((0.5 - yBot) * 2 * f.tv);
  const hReal = HEIGHTS[t.cls] || 1.0;
  let D = hReal / Math.max(1e-3, Math.tan(eTop) - Math.tan(eBot));
  D = Math.max(0.3, Math.min(800, D));
  const approx = !HEIGHTS[t.cls] || yBot > 0.985 || yTop < 0.015;
  t.dist = t.dist ? t.dist * 0.7 + D * 0.3 : D;
  t.approx = approx;
  t.brg = norm(heading + Math.atan((xn - 0.5) * 2 * f.th) * R2D);
  const rh = 1.5 + t.dist * Math.tan(eBot);                     // Bodenhöhe relativ zum eigenen Standpunkt
  t.relH = t.relH == null ? rh : t.relH * 0.8 + rh * 0.2;
  // Position & Geschwindigkeit
  if (hasFix()) {
    if (!origin) origin = { lat: ns.lat, lon: ns.lon };
    const ex = (ns.lon - origin.lon) * Math.cos(origin.lat * D2R) * 111320, ny = (ns.lat - origin.lat) * 110540;
    const ox = ex + t.dist * Math.sin(t.brg * D2R), oy = ny + t.dist * Math.cos(t.brg * D2R);
    t.hist.push([now, ox, oy]);
    while (t.hist.length && now - t.hist[0][0] > 1500) t.hist.shift();
    t.lat = ns.lat + t.dist * Math.cos(t.brg * D2R) / 110540;
    t.lon = ns.lon + t.dist * Math.sin(t.brg * D2R) / (111320 * Math.cos(ns.lat * D2R));
  } else {
    t.hist.push([now, t.dist * Math.sin(t.brg * D2R), t.dist * Math.cos(t.brg * D2R)]);
    while (t.hist.length && now - t.hist[0][0] > 1500) t.hist.shift();
  }
  if (t.hist.length > 3) {
    const a = t.hist[0], z = t.hist[t.hist.length - 1], dt = (z[0] - a[0]) / 1000;
    if (dt > 0.4) { const v = Math.hypot(z[1] - a[1], z[2] - a[2]) / dt; t.speed = t.speed == null ? v : t.speed * 0.75 + v * 0.25; }
  }
}

// Bewegung relativ zu mir: nähert sich / entfernt sich / quert / steht
function motion(t, now) {
  t.dh = t.dh || [];
  t.dh.push([now, t.dist]);
  while (t.dh.length && now - t.dh[0][0] > 1800) t.dh.shift();
  if (t.dh.length > 3) {
    const a = t.dh[0], z = t.dh[t.dh.length - 1], dt = (z[0] - a[0]) / 1000;
    if (dt > 0.6) { const vr = (z[1] - a[1]) / dt; t.vr = t.vr == null ? vr : t.vr * 0.7 + vr * 0.3; }
  }
  const sp = t.speed || 0, vr = t.vr || 0;
  t.move = sp < 0.3 && Math.abs(vr) < 0.3 ? 'STEHT' : vr < -0.35 ? 'NÄHERT SICH' : vr > 0.35 ? 'ENTFERNT SICH' : 'QUERT';
}
function dispLabel(t) { return t.species || label(t.cls); }
const shortMove = (m) => ({ 'NÄHERT SICH': 'NÄHERT', 'ENTFERNT SICH': 'ENTFERNT' }[m] || m);

let contacts = [];                 // alle erfassten Personen / Tiere / Fahrzeuge
const lage = { pending: '', since: 0, announced: '', text: '' };

function lageOf(list) {
  const cnt = new Map();
  for (const t of [...list].sort((a, b) => PRIO[groupOf(a.cls)] - PRIO[groupOf(b.cls)])) {
    const l = dispLabel(t); cnt.set(l, (cnt.get(l) || 0) + 1);
  }
  return [...cnt].map(([l, n]) => `${n} ${n > 1 ? (PLURAL[l] || l) : l}`).join(' · ');
}

function updateTargets(now) {
  const vis = tracker.visible(now);
  for (const t of vis) measure(t, now);
  contacts = vis.filter(t => groupOf(t.cls) !== 'O' && t.hits >= 3);
  for (const t of contacts) motion(t, now);

  // --- Lagebild: Zusammensetzung stabil 1.5 s → melden
  const txt = lageOf(contacts);
  lage.text = txt;
  if (txt !== lage.pending) { lage.pending = txt; lage.since = now; }
  else if (now - lage.since > 1500 && txt !== lage.announced) {
    const had = lage.announced; lage.announced = txt;
    if (txt) agent.note('info', `Lage: ${txt.replace(/ · /g, ', ')} erkannt`, contacts.some(t => groupOf(t.cls) !== 'F'));
    else if (had) agent.note('info', 'Keine Personen oder Tiere mehr im Bild');
  }
  // --- Annäherung melden (anonym: Art, Entfernung, Richtung – keine Kennung, keine Verfolgung)
  for (const t of contacts) {
    if (groupOf(t.cls) === 'F' || t.move !== 'NÄHERT SICH' || !t.dist || t.dist > 15) continue;
    if (agent.can('appr' + t.id, 20000)) agent.note('warn', `${dispLabel(t)} nähert sich – ${Math.round(t.dist)} Meter`, true);
  }

  // --- Nächster Kontakt: nur für Entfernungsanzeige und Autofokus. Es gibt kein Anvisieren,
  //     kein Festhalten und keine Verfolgung einzelner Personen.
  target = contacts.filter(c => c.dist).sort((a, b) => a.dist - b.dist)[0] || null;
}

// ---- Tierart genauer bestimmen (nur Tierart – keine Personen-/Gesichtserkennung)
function refineSpecies(now) {
  if (species.status !== 'AKTIV' || now - (refineSpecies._t || 0) < 700) return;
  const c = contacts.filter(t => groupOf(t.cls) === 'T' && now - (t.clsAt || 0) > 2500).sort((a, b) => (a.clsAt || 0) - (b.clsAt || 0))[0];
  if (!c) return;
  refineSpecies._t = now; c.clsAt = now;
  const res = species.classify(video, c.box);
  if (res && res.then) res.then(r => applySpecies(c, r)); else applySpecies(c, res);
}
function applySpecies(c, r) {
  if (!r || !r.species) return;
  c.spVotes = c.spVotes || {};
  c.spVotes[r.species] = (c.spVotes[r.species] || 0) + r.score;
  const best = Object.entries(c.spVotes).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] > 0.3 && c.species !== best[0]) {
    c.species = best[0];
    agent.note('info', `Tierart bestimmt: ${best[0]}`);
  }
}

// Antippen im Bild = dort scharfstellen (es wird nichts und niemand ausgewählt)
ar.addEventListener('pointerdown', (e) => {
  if (tab !== 'visor' && tab !== 'scan') return;
  const m = vmap(), now = performance.now();
  const vx = (e.clientX - m.ox) / m.s, vy = (e.clientY - m.oy) / m.s;
  focus.tap = { x: e.clientX, y: e.clientY, t: now };
  if (vx >= 0 && vy >= 0 && vx <= m.vw && vy <= m.vh) {
    focus.lastAt = now; focus.lastX = vx / m.vw; focus.lastY = vy / m.vh; focus.tid = null; focus.state = 'PUNKT';
    af.refocus({ x: focus.lastX, y: focus.lastY, fine: true });
  }
});

// ------------------------------------------------------------------ AR-Zeichnung
function vmap() {
  const vw = video.videoWidth || 1920, vh = video.videoHeight || 1080;
  const s = Math.max(innerWidth / vw, innerHeight / vh);
  return { s, ox: (innerWidth - vw * s) / 2, oy: (innerHeight - vh * s) / 2, vw, vh };
}
const G = '#3dff6e', GA = 'rgba(61,255,110,', RED = '#ff2b2b';

function glow(c, b) { actx.shadowColor = c; actx.shadowBlur = b; }
function brackets(ctx, x, y, w, h, len, lw, color) {
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath();
  ctx.moveTo(x, y + len); ctx.lineTo(x, y); ctx.lineTo(x + len, y);
  ctx.moveTo(x + w - len, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + len);
  ctx.moveTo(x + w, y + h - len); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - len, y + h);
  ctx.moveTo(x + len, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - len);
  ctx.stroke();
}
function rrect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }

// Farben je Thema
const NX = { line: 'rgba(230,243,248,', ice: '#e6f3f8', cyan: '#7fd8ff', amber: '#ffb35c', dim: '#8ea7b3',
  font: "'IBM Plex Mono', ui-monospace, monospace", head: "'Space Grotesk', sans-serif",
  grp: { P: '#e6f3f8', T: '#7fd8ff', F: '#b9c7ff' } };
const isTacvis = () => settings.theme !== 'neon';

function drawAR(now) {
  const k = S, c = actx, nx = isTacvis();
  c.setTransform(adpr, 0, 0, adpr, 0, 0);
  c.clearRect(0, 0, innerWidth, innerHeight);
  if (!settings.overlay) return;
  const cx = innerWidth / 2, cy = innerHeight * 0.465;
  c.lineCap = 'butt'; c.shadowBlur = 0;

  // --- künstlicher Horizont (Neigung/Roll)
  const f = fov();
  if (ns.orientAge >= 0) {
    const roll = rollDeg() * D2R;
    const pxPerRad = (innerHeight / 2) / Math.atan(f.tv);
    const off = pitchS * D2R * pxPerRad;
    c.save(); c.translate(cx, cy + off); c.rotate(roll);
    c.setLineDash([10 * k, 12 * k]); c.strokeStyle = nx ? NX.line + '.18)' : GA + '.28)'; c.lineWidth = (nx ? 1 : 1.5) * k;
    c.beginPath(); c.moveTo(-innerWidth, 0); c.lineTo(-150 * k, 0); c.moveTo(150 * k, 0); c.lineTo(innerWidth, 0); c.stroke();
    c.restore(); c.setLineDash([]);
  }

  const wp = activeWp();
  if (!nx) {
    glow(GA + '.9)', 6 * k);
    // --- NEON: senkrechte Leitlinie + Distanzbox (nächster Kontakt)
    const topY = 97 * k, boxY = 132 * k, boxH = 42 * k, boxW = 168 * k;
    c.strokeStyle = GA + '.85)'; c.lineWidth = 2 * k;
    c.beginPath(); c.moveTo(cx, topY); c.lineTo(cx, boxY); c.moveTo(cx, boxY + boxH); c.lineTo(cx, cy - 95 * k); c.stroke();
    for (let i = 1; i <= 3; i++) { const y = boxY + boxH + i * 22 * k; c.beginPath(); c.moveTo(cx - 9 * k, y); c.lineTo(cx + 9 * k, y); c.stroke(); }
    c.fillStyle = 'rgba(0,14,3,.78)'; rrect(c, cx - boxW / 2, boxY, boxW, boxH, 8 * k); c.fill();
    c.strokeStyle = G; c.lineWidth = 2 * k; c.stroke();
    let dtxt = '-- m';
    if (target && target.dist) dtxt = (target.approx ? '~' : '') + target.dist.toFixed(1) + ' m';
    else if (wp && hasFix()) dtxt = 'WP ' + fmtDist(distTo(wp));
    c.fillStyle = G; c.font = `700 ${32 * k}px Rajdhani`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(dtxt, cx, boxY + boxH / 2 + 2 * k);
    // waagrechtes Fadenkreuz
    c.strokeStyle = GA + '.85)'; c.lineWidth = 2 * k;
    const L1 = 300 * k, L0 = 60 * k;
    c.beginPath(); c.moveTo(cx - L1, cy); c.lineTo(cx - L0, cy); c.moveTo(cx + L0, cy); c.lineTo(cx + L1, cy); c.stroke();
    c.lineWidth = 1.5 * k;
    for (let i = 0; i <= 10; i++) {
      const x = L0 + i * (L1 - L0) / 10, hh = (i % 5 === 0 ? 9 : 5) * k;
      c.beginPath(); c.moveTo(cx - x, cy - hh); c.lineTo(cx - x, cy + hh); c.moveTo(cx + x, cy - hh); c.lineTo(cx + x, cy + hh); c.stroke();
    }
    // Lagebild neben der Distanzbox
    if (lage.text) {
      c.font = `700 ${19 * k}px Rajdhani`; c.textAlign = 'left'; c.textBaseline = 'middle';
      const lt = 'LAGE: ' + lage.text, lw = c.measureText(lt).width + 24 * k, lx = cx + boxW / 2 + 16 * k;
      c.fillStyle = 'rgba(25,0,0,.72)'; rrect(c, lx, boxY + 4 * k, lw, boxH - 8 * k, 6 * k); c.fill();
      glow('rgba(255,40,40,.7)', 5 * k); c.strokeStyle = 'rgba(255,60,60,.9)'; c.lineWidth = 1.5 * k; c.stroke();
      c.fillStyle = '#ffd2d2'; c.fillText(lt, lx + 12 * k, boxY + boxH / 2 + 1 * k);
    }
    c.shadowBlur = 0;
  }

  // --- Objekte (nur im freien Sichtbereich zwischen Kopfzeile und Kompassband)
  c.save();
  c.beginPath(); c.rect(0, 100 * k, innerWidth, innerHeight - 100 * k - 150 * k); c.clip();
  const m = vmap(), vis = tracker.visible(now);
  // weich nachgeführte Anzeige-Box statt der im Erkennungstakt springenden Messung
  const toS = (t) => { const b = t.rbox || t.box; return { x: m.ox + b.x * m.s, y: m.oy + b.y * m.s, w: b.w * m.s, h: b.h * m.s }; };
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';

  // sonstige Objekte nur im SCAN-Tab
  if (tab === 'scan') for (const t of vis) {
    if (groupOf(t.cls) !== 'O') continue;
    const r = toS(t);
    brackets(c, r.x, r.y, r.w, r.h, Math.min(18 * k, r.w / 3), (nx ? 1 : 1.4) * k, nx ? NX.line + '.6)' : GA + '.8)');
    c.font = nx ? `500 ${12 * k}px ${NX.font}` : `600 ${14 * k}px Rajdhani`; c.fillStyle = nx ? NX.dim : GA + '.95)';
    c.fillText(`${label(t.cls)} ${t.dist ? '~' + t.dist.toFixed(0) + 'm' : ''}`, r.x + 2 * k, r.y - 7 * k);
  }

  // Kontakte: Art, Entfernung, Richtung – anonym, ohne Kennung, ohne Verfolgung
  const byDist = contacts.slice().sort((a, b) => (a.dist || 999) - (b.dist || 999));
  const near4 = new Set(byDist.slice(0, 4).map(t => t.id));
  // Beschriftungen dürfen sich nicht überlappen (TACVIS): belegte Flächen merken
  const placed = nx ? uiRects.slice() : [];
  const free = (x, y, w, h) => !placed.some(p => x < p.x + p.w && x + w > p.x && y < p.y + p.h && y + h > p.y);
  if (nx && target && (settings.focusTarget || enhOn)) {
    const r = toS(target);
    placed.push({ x: r.x + r.w / 2 - 70 * k, y: r.y + r.h + 8 * k, w: 140 * k, h: 16 * k });
  }
  // TACVIS: feiner Zielring in der Bildmitte (nur Optik)
  if (nx) {
    const rr = Math.min(innerWidth, innerHeight) * 0.36, mx = innerWidth / 2, my = innerHeight / 2;
    c.strokeStyle = 'rgba(223,234,240,.16)'; c.lineWidth = 1 * k;
    c.beginPath(); c.arc(mx, my, rr, 0, Math.PI * 2); c.stroke();
    c.beginPath();
    for (let a = 0; a < 360; a += 10) {
      const q = a * Math.PI / 180, l = (a % 90 === 0 ? 12 : 5) * k;
      c.moveTo(mx + Math.cos(q) * rr, my + Math.sin(q) * rr); c.lineTo(mx + Math.cos(q) * (rr - l), my + Math.sin(q) * (rr - l));
    }
    c.stroke();
    c.strokeStyle = 'rgba(223,234,240,.3)'; c.lineWidth = 2 * k;
    c.beginPath(); c.arc(mx, my, rr + 14 * k, Math.PI * 0.86, Math.PI * 1.14); c.stroke();
    c.beginPath(); c.arc(mx, my, rr + 14 * k, -Math.PI * 0.14, Math.PI * 0.14); c.stroke();
  }
  for (const t of byDist) {
    const g = groupOf(t.cls), r = toS(t), appr = t.move === 'NÄHERT SICH' && g !== 'F';
    const full = near4.has(t.id) || tab === 'scan';
    const l1 = dispLabel(t);
    const l2 = full ? `${t.dist ? (t.approx ? '~' : '') + t.dist.toFixed(1) + ' m' : '--'}${t.move && t.move !== 'QUERT' ? ' · ' + t.move : ''}` : '';
    if (nx) {
      const col = appr ? NX.amber : NX.grp[g];
      const ccx = r.x + r.w / 2;
      // Peillinie vom eigenen Standort
      c.strokeStyle = 'rgba(127,216,255,.2)'; c.lineWidth = 1 * k;
      c.beginPath(); c.moveTo(cx, innerHeight); c.lineTo(ccx, r.y + r.h); c.stroke();
      // Gestrichelter Erfassungsrahmen + Eckwinkel
      c.globalAlpha = full ? 0.9 : 0.5; c.strokeStyle = col; c.lineWidth = 1 * k;
      c.setLineDash([4 * k, 4 * k]); c.strokeRect(r.x, r.y, r.w, r.h); c.setLineDash([]);
      brackets(c, r.x, r.y, r.w, r.h, Math.min(12 * k, r.w / 3, r.h / 3), 1.8 * k, col);
      c.globalAlpha = 1;
      // Beschriftung: oben, sonst unten, sonst nur Kurzform, sonst weglassen (Ring bleibt)
      c.font = `600 ${12 * k}px ${NX.font}`; const w1 = c.measureText(l1).width;
      c.font = `500 ${11 * k}px ${NX.font}`; const w2 = l2 ? c.measureText(l2).width : 0;
      const spots = [];
      for (const two of l2 ? [true, false] : [false]) {
        const bw = Math.max(w1, two ? w2 : 0) + 8 * k, bh = (two ? 30 : 16) * k;
        spots.push({ two, bw, bh, y: r.y - 6 * k - bh }, { two, bw, bh, y: r.y + r.h + 6 * k });
      }
      const sp = spots.find(o => o.y > 140 * k && o.y + o.bh < innerHeight - 130 * k && free(ccx - o.bw / 2, o.y, o.bw, o.bh));
      if (sp) {
        placed.push({ x: ccx - sp.bw / 2, y: sp.y, w: sp.bw, h: sp.bh });
        c.textAlign = 'center'; c.textBaseline = 'top';
        c.shadowColor = 'rgba(0,0,0,.9)'; c.shadowBlur = 4 * k;
        c.font = `600 ${12 * k}px ${NX.font}`; c.fillStyle = col; c.fillText(l1, ccx, sp.y + 1 * k);
        if (sp.two) { c.font = `500 ${11 * k}px ${NX.font}`; c.fillStyle = appr ? NX.amber : NX.ice; c.fillText(l2, ccx, sp.y + 16 * k); }
        c.shadowBlur = 0; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
      }
    } else {
      const col = GCOL[g];
      glow(GCOLA[g] + '.8)', 6 * k);
      brackets(c, r.x, r.y, r.w, r.h, Math.min(22 * k, r.w / 2.8), 2.6 * k, col);
      c.font = `700 ${15 * k}px Rajdhani`; const w1 = c.measureText(l1).width;
      c.font = `600 ${14 * k}px Rajdhani`; const w2 = l2 ? c.measureText(l2).width : 0;
      const tw = Math.max(w1, w2) + 14 * k, th = (l2 ? 38 : 22) * k, tx = r.x;
      let ty = r.y - th - 6 * k;
      if (ty < 184 * k) ty = Math.max(r.y + 4 * k, 184 * k);
      c.shadowBlur = 0;
      c.fillStyle = 'rgba(0,0,0,.62)'; rrect(c, tx, ty, tw, th, 5 * k); c.fill();
      c.strokeStyle = col; c.lineWidth = 1.3 * k; c.stroke();
      c.textBaseline = 'middle';
      c.font = `700 ${15 * k}px Rajdhani`; c.fillStyle = col; c.fillText(l1, tx + 7 * k, ty + 11 * k);
      if (l2) { c.font = `600 ${14 * k}px Rajdhani`; c.fillStyle = appr ? '#ffc23d' : '#e8ffe9'; c.fillText(l2, tx + 7 * k, ty + 27 * k); }
      c.textBaseline = 'alphabetic';
    }
  }

  // Fokuspunkt (nächster Kontakt) – zeigt nur, wo die Kamera scharfstellt
  if (target && (settings.focusTarget || enhOn)) {
    const r = toS(target), ccx = r.x + r.w / 2, ccy = r.y + r.h * 0.3;
    const fl = (focus.state === 'ZIEL' ? 'AF' : 'AF·AUTO') + (enhOn && settings.sharpen ? ' · SCHARF+' : '');
    if (nx) {
      // Fokus: Eckwinkel aussen, kleines Dreieck oben (anonym, nur Schärfepunkt)
      const pd = 6 * k, mx = r.x + r.w / 2, pulse = 0.65 + 0.35 * Math.sin(now / 300);
      brackets(c, r.x - pd, r.y - pd, r.w + 2 * pd, r.h + 2 * pd, Math.min(18 * k, r.w / 2), 2 * k, NX.cyan);
      c.strokeStyle = NX.cyan; c.globalAlpha = pulse; c.lineWidth = 1.5 * k;
      c.beginPath(); c.moveTo(mx - 8 * k, r.y + 6 * k); c.lineTo(mx + 8 * k, r.y + 6 * k); c.lineTo(mx, r.y + 18 * k); c.closePath(); c.stroke();
      c.globalAlpha = 1; c.lineWidth = 1.2 * k;
      c.beginPath(); c.moveTo(ccx - 10 * k, ccy); c.lineTo(ccx - 4 * k, ccy); c.moveTo(ccx + 4 * k, ccy); c.lineTo(ccx + 10 * k, ccy);
      c.moveTo(ccx, ccy - 10 * k); c.lineTo(ccx, ccy - 4 * k); c.moveTo(ccx, ccy + 4 * k); c.lineTo(ccx, ccy + 10 * k); c.stroke();
      c.font = `500 ${11 * k}px ${NX.font}`; c.fillStyle = NX.cyan; c.textAlign = 'center';
      c.shadowColor = 'rgba(0,0,0,.9)'; c.shadowBlur = 4 * k;
      let fy = r.y + r.h + pd + 18 * k;
      const hit = y => uiRects.some(p => mx - 60 * k < p.x + p.w && mx + 60 * k > p.x && y - 12 * k < p.y + p.h && y > p.y);
      if (hit(fy) || fy > innerHeight - 130 * k) fy = r.y - pd - 8 * k;
      if (!hit(fy)) c.fillText(fl, mx, fy);
      c.shadowBlur = 0; c.textAlign = 'left';
    } else {
      c.strokeStyle = GA + '.9)'; c.lineWidth = 1.5 * k;
      c.beginPath(); c.moveTo(ccx - 12 * k, ccy); c.lineTo(ccx + 12 * k, ccy); c.moveTo(ccx, ccy - 12 * k); c.lineTo(ccx, ccy + 12 * k); c.stroke();
      c.font = `700 ${14 * k}px Rajdhani`; c.fillStyle = G;
      c.fillText('◉ ' + fl, r.x, r.y + r.h + 18 * k);
    }
  }
  c.restore();

  // Antippen = Fokus-Quadrat
  if (focus.tap && now - focus.tap.t < 1500) {
    const a = 1 - (now - focus.tap.t) / 1500, q = 34 * k * (1 + (1 - a) * 0.3);
    c.strokeStyle = nx ? `rgba(127,216,255,${a})` : `rgba(255,214,80,${a})`; c.lineWidth = (nx ? 1.2 : 2) * k;
    if (nx) { c.beginPath(); c.arc(focus.tap.x, focus.tap.y, q, 0, Math.PI * 2); c.stroke(); }
    else c.strokeRect(focus.tap.x - q, focus.tap.y - q, q * 2, q * 2);
  }
  // Ruhe-Visier, wenn niemand im Bild ist
  if (!contacts.length) {
    if (nx) {
      c.strokeStyle = NX.line + '.45)'; c.lineWidth = 1 * k; c.setLineDash([2 * k, 7 * k]);
      c.beginPath(); c.arc(cx, cy, 96 * k, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
      c.strokeStyle = NX.cyan; c.lineWidth = 1.5 * k;
      c.beginPath(); c.moveTo(cx - 16 * k, cy); c.lineTo(cx - 6 * k, cy); c.moveTo(cx + 6 * k, cy); c.lineTo(cx + 16 * k, cy);
      c.moveTo(cx, cy - 16 * k); c.lineTo(cx, cy - 6 * k); c.moveTo(cx, cy + 6 * k); c.lineTo(cx, cy + 16 * k); c.stroke();
    } else {
      const w = 190 * k, h = 230 * k;
      glow(GA + '.9)', 6 * k);
      brackets(c, cx - w / 2, cy - h / 2, w, h, 26 * k, 2 * k, GA + '.75)');
      c.shadowBlur = 0;
    }
  }
  c.shadowBlur = 0;
}

function rollDeg() {
  const a = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  const ux = ns.upX || 0, uy = ns.upY || 0;
  let sr, su;  // Bildschirm-rechts / -oben in Gerätekoordinaten
  if (a === 90) { su = [1, 0]; sr = [0, -1]; }
  else if (a === 270 || a === -90) { su = [-1, 0]; sr = [0, 1]; }
  else if (a === 180) { su = [0, -1]; sr = [-1, 0]; }
  else { su = [0, 1]; sr = [1, 0]; }
  return Math.atan2(ux * sr[0] + uy * sr[1], ux * su[0] + uy * su[1]) * R2D;
}

// ------------------------------------------------------------------ Kompassband
function drawTape() {
  const c = tctx, w = tape.width / dpr / S, h = tape.height / dpr / S, nx = isTacvis();
  c.setTransform(dpr * S, 0, 0, dpr * S, 0, 0);
  c.clearRect(0, 0, w, h);
  const span = nx ? 110 : 140, ppd = (w - 90) / span, mid = w / 2;
  if (nx) {
    // TACVIS: feine Grundlinie, dünne Striche, deutsche Himmelsrichtungen
    c.strokeStyle = 'rgba(223,234,240,.35)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(20, 44); c.lineTo(w - 20, 44); c.stroke();
  } else {
    c.shadowColor = GA + '.9)'; c.shadowBlur = 5;
    c.strokeStyle = G; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, h - 2); c.lineTo(w, h - 2);
    c.moveTo(12, h - 2); c.lineTo(40, 6); c.lineTo(w - 40, 6); c.lineTo(w - 12, h - 2); c.stroke();
  }
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const CN = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
  const start = Math.floor((heading - span / 2) / 5) * 5;
  for (let d = start; d <= heading + span / 2; d += 5) {
    const x = mid + (d - heading) * ppd;
    if (x < 44 || x > w - 44) continue;
    const big = d % 15 === 0;
    if (nx) {
      c.strokeStyle = big ? 'rgba(223,234,240,.6)' : 'rgba(223,234,240,.3)'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, 44); c.lineTo(x, big ? 34 : 39); c.stroke();
      if (big && Math.abs(x - mid) > 80) {
        const n = norm(d);
        c.fillStyle = n % 45 === 0 ? '#e6f3f8' : '#8ea7b3';
        c.font = n % 45 === 0 ? `600 15px ${NX.font}` : `500 13px ${NX.font}`;
        c.fillText(n % 45 === 0 ? CN[n / 45] : String(n).padStart(3, '0'), x, 60);
      }
    } else {
      c.strokeStyle = GA + (big ? '1)' : '.7)'); c.lineWidth = big ? 2 : 1.3;
      c.beginPath(); c.moveTo(x, 8); c.lineTo(x, big ? 24 : 17); c.stroke();
      if (big && Math.abs(x - mid) > 92) {
        const n = norm(d);
        const t = n % 90 === 0 ? ['N', 'E', 'S', 'W'][n / 90] : String(n).padStart(3, '0');
        c.fillStyle = n % 90 === 0 ? '#ffffff' : '#e8ffe9';
        c.font = n % 90 === 0 ? '700 28px Rajdhani' : '600 21px Rajdhani';
        c.fillText(t, x, 46);
      }
    }
  }
  // Markierungen: Wegpunkt (weiss), Annäherung (bernstein)
  const mark = (brg, col) => {
    let dd = ((brg - heading + 540) % 360) - 180;
    dd = Math.max(-span / 2, Math.min(span / 2, dd));
    const x = mid + dd * ppd;
    c.fillStyle = col; c.shadowColor = col;
    if (nx) { c.beginPath(); c.arc(x, 44, 4, 0, Math.PI * 2); c.fill(); return; }
    c.beginPath(); c.moveTo(x, 26); c.lineTo(x - 6, 12); c.lineTo(x + 6, 12); c.closePath(); c.fill();
  };
  const wp = activeWp();
  if (wp && hasFix()) mark(geoBearing(ns.lat, ns.lon, wp.lat, wp.lon), '#ffffff');
  for (const t of contacts) if (t.move === 'NÄHERT SICH' && t.brg != null && groupOf(t.cls) !== 'F') mark(t.brg, nx ? NX.amber : '#ffc23d');
  c.shadowBlur = 0;
}

// ------------------------------------------------------------------ UI-Aktualisierung
function stat(id, t, cls = '') { setTxt($(id), t, cls); }

function updateUi(now) {
  const fix = hasFix();
  // Akku
  if (ns.bat >= 0) {
    setTxt($('batPct'), ns.bat + '%' + (ns.chg ? '⚡' : ''));
    $('batFill').style.width = Math.max(4, ns.bat) + '%';
    $('battery').classList.toggle('low', ns.bat <= 20 && !ns.chg);
  }
  // GNSS
  const gnssFresh = ns.gnssAge >= 0 && ns.gnssAge < 5000;
  if (ns.perm === false) stat('sGps', 'KEINE BERECHTIGUNG', 'bad');
  else if (ns.gpsOn === false) stat('sGps', 'AUS', 'bad');
  else if (gnssFresh && ns.gps > 0) stat('sGps', `AKTIV ✓ ${ns.gps} SAT`);
  else if (fix) stat('sGps', 'AKTIV ✓');
  else stat('sGps', 'SUCHE …', 'warn');
  stat('sGal', gnssFresh && ns.gal > 0 ? `AKTIV ✓ ${ns.gal} SAT` : gnssFresh ? 'KEIN SIGNAL' : '—', gnssFresh && ns.gal > 0 ? '' : 'off');
  stat('sGlo', gnssFresh && ns.glo > 0 ? `AKTIV ✓ ${ns.glo} SAT` : gnssFresh ? 'KEIN SIGNAL' : '—', gnssFresh && ns.glo > 0 ? '' : 'off');
  const cn = ns.cn0 || 0;
  if (!gnssFresh || !ns.satUsed) stat('sSig', fix ? 'NETZ' : 'KEIN', fix ? 'warn' : 'bad');
  else stat('sSig', (cn >= 30 ? 'STARK' : cn >= 22 ? 'MITTEL' : 'SCHWACH') + ` · ${ns.satUsed} IM FIX`, cn >= 30 ? '' : cn >= 22 ? 'warn' : 'bad');
  // Kompass / IMU
  if (ns.orientAge < 0 || ns.orientAge > 3000) stat('sComp', 'KEIN SENSOR', 'bad');
  else stat('sComp', ns.compAcc >= 3 ? 'KALIBRIERT ✓' : ns.compAcc === 2 ? 'MITTEL' : 'KALIBRIEREN!', ns.compAcc >= 3 ? '' : 'warn');
  if (ns.gyroAge < 0) stat('sImu', '—', 'off');
  else stat('sImu', ns.gyro < 0.25 ? 'STABIL ✓' : ns.gyro < 1 ? 'BEWEGT' : 'UNRUHIG', ns.gyro < 0.25 ? '' : 'warn');
  // Optik / AR / Agent
  if (cam.state === 'live') stat('sOpt', `${cam.label} · ${sharp.state}`, sharp.state === 'UNSCHARF' ? 'warn' : '');
  else if (cam.state === 'noperm') stat('sOpt', 'KEINE BERECHTIGUNG', 'bad');
  else if (cam.state === 'error') stat('sOpt', 'FEHLER', 'bad');
  else stat('sOpt', 'START …', 'warn');
  stat('sAr', settings.overlay ? 'AKTIV ✓' : 'AUS', settings.overlay ? '' : 'off');
  const as = agent.status(); stat('sAgent', as.t, as.c);

  // Position
  if (ns.lat != null) {
    const pp = posNow() || ns;
    setTxt($('pLat'), `${Math.abs(pp.lat).toFixed(6)}° ${pp.lat >= 0 ? 'N' : 'S'}`);
    setTxt($('pLon'), `${Math.abs(pp.lon).toFixed(6)}° ${pp.lon >= 0 ? 'E' : 'W'}`);
    setTxt($('pAlt'), ns.alt != null ? `${Math.round(ns.alt)} m` : '--- m');
    setTxt($('pAcc'), ns.acc != null ? `± ${ns.acc < 10 ? ns.acc.toFixed(1) : Math.round(ns.acc)} m` : '± -- m');
    $('pBars').style.color = !fix ? '#ff2b2b' : ns.acc < 5 ? '#3dff6e' : ns.acc < 20 ? '#ffc23d' : '#ff2b2b';
  }

  // Fusszeile
  let mv = 'STILL';
  const spd = ns.spd != null && ns.fixAge < 5000 ? ns.spd : null;
  if (contacts.some(c => c.move === 'NÄHERT SICH' && groupOf(c.cls) !== 'F')) mv = 'ANNÄHERUNG';
  else if (spd != null && spd > 7) mv = 'FAHRT';
  else if (spd != null && spd > 2.2) mv = 'LAUFEN';
  else if ((spd != null && spd > 0.6) || (ns.lin || 0) > 0.7) mv = 'GEHEN';
  stat('fMoveT', mv, mv === 'ANNÄHERUNG' ? 'warn' : '');
  stat('fTerrainT', !fix ? 'KEIN FIX' : (ns.alt != null && ns.satUsed >= 4) || (ns.alt != null && !gnssFresh) ? '3D' : '2D', fix ? '' : 'bad');
  const wp = activeWp();
  stat('fDistT', target ? 'AR' : wp ? 'WEGPUNKT' : 'AR');
  if (!settings.detect) stat('fDetT', 'AUS', 'off');
  else stat('fDetT', det.status === 'AKTIV' ? 'AKTIV' : det.status === 'LÄDT' ? 'LÄDT …' : det.status, det.status === 'AKTIV' ? '' : det.status === 'FEHLER' ? 'bad' : 'warn');
  setTxt($('fRecT'), rec.on ? hms(Date.now() - rec.start) : '00:00:00');
  $('fRec').classList.toggle('on', rec.on);
  $('bVideo').classList.toggle('recording', rec.on);
  $('bOverlay').classList.toggle('on', settings.overlay);

  // Minikarte
  setTxt($('miniDistTxt'), ns.trkN > 0 || ns.trk ? ((ns.trkDist || 0) / 1000).toFixed(1) + ' km' : wp && fix ? fmtDist(distTo(wp)) : '0.0 km');
  const P = posNow();
  if (P) {
    miniMap.update(P.lat, P.lon, heading, P.acc, settings.mapRotate);
    updateMapMode();
    glMini.update(P.lat, P.lon, heading, settings.mapRotate);
    if (tab === 'map') glBig.update(P.lat, P.lon, heading, false);
    $('miniNorth').style.transform = `rotate(${settings.mapRotate ? -heading : 0}deg)`;
    if (tab === 'map') bigMap.update(P.lat, P.lon, heading, P.acc, false);
    const w2 = activeWp();
    const nl = w2 ? [[P.lat, P.lon], [w2.lat, w2.lon]] : [null, null];
    miniMap.setNavLine(nl[0], nl[1]); if (tab === 'map') bigMap.setNavLine(nl[0], nl[1]);
  }
  let mi = '';
  if (!hasFix()) mi = ns.perm === false ? 'STANDORT NICHT ERLAUBT' : ns.gpsOn === false ? 'GPS AUS' : 'GPS SUCHE …';
  else if (miniMap.tileOk === 0 && miniMap.tileErr > 3) mi = 'OFFLINE – KEINE KARTE GESPEICHERT';
  else if ((ns.acc || 0) > 30) mi = `ORTUNG UNGENAU ±${Math.round(ns.acc)} m`;
  setTxt($('miniInfo'), mi);
  if (isTacvis()) {
    const d0 = new Date();
    let tk = `CAM_01 · ${cam.h ? (cam.h >= 2160 ? 'UHD' : cam.h + 'p') : '—'} · ${pad(d0.getHours())}:${pad(d0.getMinutes())}:${pad(d0.getSeconds())}   ▸ `;
    if (!settings.detect) tk += 'ERKENNUNG AUS';
    else if (det.status !== 'AKTIV') tk += 'KI-ERKENNUNG ' + det.status;
    else tk += 'ANALYSE AKTIV · ' + (contacts.length ? `${contacts.length} KONTAKT${contacts.length > 1 ? 'E' : ''} IM BILD · LAGE: ${lage.text.replace(/ · /g, ', ')}` : 'KEINE KONTAKTE');
    const w2 = activeWp(); if (w2 && hasFix()) tk += ` · ${w2.name} ${fmtDist(distTo(w2))}`;
    setTxt($('ticker'), tk);
    // Lagebeurteilung: nur eigene Gerätedaten (Ortung, Erkennungssicherheit, Kompass, Akku)
    const bar = (id, pct, txt) => { const u = $(id); u.style.width = Math.max(0, Math.min(100, pct)) + '%'; u.className = pct >= 60 ? '' : pct >= 30 ? 'warn' : 'bad'; setTxt($(id + 'V'), txt); };
    const p0 = posNow();
    bar('aLoc', p0 ? 100 - Math.min(100, p0.acc * 3) : 0, p0 ? `± ${p0.acc.toFixed(1)} m` : 'KEINE');
    const avg = contacts.length ? contacts.reduce((a, t) => a + (t.score || 0), 0) / contacts.length * 100 : 0;
    bar('aDet', settings.detect && det.status === 'AKTIV' ? (contacts.length ? avg : 100) : 0, !settings.detect ? 'AUS' : det.status !== 'AKTIV' ? det.status : contacts.length ? `Ø ${Math.round(avg)} %` : 'BEREIT');
    bar('aShp', cam.state === 'live' ? sharp.score : 0, cam.state !== 'live' ? '—' : sharp.state === 'SCHARF' ? `${sharp.score} %` : sharp.state);
    const cOk = ns.orientAge >= 0 && ns.orientAge <= 3000;
    bar('aCmp', !cOk ? 0 : ns.compAcc >= 3 ? 100 : ns.compAcc === 2 ? 60 : 25, !cOk ? 'KEIN SENSOR' : ns.compAcc >= 3 ? 'GUT' : ns.compAcc === 2 ? 'MITTEL' : 'SCHWACH');
    bar('aBat', ns.bat >= 0 ? ns.bat : 0, ns.bat >= 0 ? ns.bat + ' %' + (ns.chg ? ' ⚡' : '') : '—');
  }
  const live = $('miniLive');
  if (hasFix() && ns.fixAge < 2500) { setTxt(live.lastChild, 'LIVE'); live.className = ''; }
  else { setTxt(live.lastChild, hasFix() ? Math.round(ns.fixAge / 1000) + ' s' : 'SUCHE'); live.className = 'old'; }
  // Personen werden nie auf der Karte eingetragen – nur Tiere und Fahrzeuge
  const cl = contacts.filter(c => c.lat != null && groupOf(c.cls) !== 'P').map(c => ({ lat: c.lat, lon: c.lon, g: groupOf(c.cls), tag: dispLabel(c) }));
  miniMap.setContacts(cl); if (tab === 'map') bigMap.setContacts(cl);
  if (tab === 'map' || pf.running) updatePrefetch();


  if (tab === 'scan') renderScan(now);
  if (tab === 'track') renderTrack();
  if (tab === 'tools') renderTools();
}

// ------------------------------------------------------------------ Tabs
const SHEETS = { scan: 'pScan', track: 'pTrack', map: 'pMap', tools: 'pTools', settings: 'pSet' };
function setTab(t) {
  tab = t;
  document.body.classList.toggle('tab-map', t === 'map');
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  for (const [k, id] of Object.entries(SHEETS)) $(id).classList.toggle('hidden', k !== t);
  if (t !== 'map') glBig.show(false);
  if (t === 'map') { glBig.recenter(); setTimeout(updateMapMode, 0); bigMap.refresh(); bigMap.setTrack(trackPts); bigMap.setTrail(trail); bigMap.tileOk = miniMap.tileOk; bigMap.setPoints(points, activeWpId); if (ns.lat != null) { bigMap.hasPos = false; const P = posNow(); bigMap.update(P.lat, P.lon, heading, P.acc, false); } }
  if (t === 'track') renderPoints();
  if (t === 'tools') renderLog();
}
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => setTab(tab === b.dataset.tab && b.dataset.tab !== 'visor' ? 'visor' : b.dataset.tab)));

function renderScan(now) {
  setTxt($('scanFps'), det.status === 'AKTIV' ? `${det.fps.toFixed(1)} B/s · ${Math.round(det.avgMs)} ms · ${det.model}` : det.status);
  const others = tracker.visible(now).filter(t => groupOf(t.cls) === 'O');
  const row = (t, cls) => `<div class="item"><span class="t" style="color:${cls}">${dispLabel(t)} <small>${Math.round(t.score * 100)}%</small></span><span class="v">${t.dist ? (t.approx ? '~' : '') + t.dist.toFixed(1) + ' m' : '--'} · ${t.brg != null ? Math.round(t.brg) + '°' : ''}${t.move ? ' · ' + t.move : ''}</span></div>`;
  let html = lage.text ? `<div class="item"><span class="t" style="color:#ffd2d2">LAGE: ${lage.text}</span></div>` : '';
  html += contacts.slice().sort((a, b) => (a.dist || 999) - (b.dist || 999)).map(t => row(t, GCOL[groupOf(t.cls)])).join('');
  html += others.map(t => row(t, '#cfeed6')).join('');
  if (!html) html = `<div class="item"><span class="t">${settings.detect ? 'Keine Personen, Tiere oder Objekte im Bild' : 'Objekt-Erkennung ist ausgeschaltet'}</span></div>`;
  const el = $('scanList');
  if (el._h !== html) { el.innerHTML = html; el._h = html; }
}


function trackStats() {
  let up = 0, down = 0, ref = null;
  for (const p of trackPts) {
    if (p[2] == null) continue;
    if (ref == null) { ref = p[2]; continue; }
    const d = p[2] - ref;
    if (d > 3) { up += d; ref = p[2]; } else if (d < -3) { down -= d; ref = p[2]; }
  }
  return { up, down };
}
function renderTrack() {
  setTxt($('tStatus'), ns.trk ? 'AUFZEICHNUNG LÄUFT' : 'GESTOPPT');
  const dur = ns.trkStart ? (ns.trk ? Date.now() : (trackPts.length ? trackPts[trackPts.length - 1][3] : ns.trkStart)) - ns.trkStart : 0;
  setTxt($('tDur'), hms(dur));
  setTxt($('tDist'), ((ns.trkDist || 0) / 1000).toFixed(2) + ' km');
  setTxt($('tSpeed'), dur > 0 ? ((ns.trkDist || 0) / (dur / 1000) * 3.6).toFixed(1) + ' km/h' : '0.0 km/h');
  const st = trackStats(); setTxt($('tUpDown'), `${Math.round(st.up)} / ${Math.round(st.down)} m`);
  setTxt($('tPts'), String(ns.trkN || 0));
  setTxt($('tToggle'), ns.trk ? 'TRACK STOPPEN' : 'TRACK STARTEN');
}
function renderPoints() {
  const el = $('wpList');
  if (!points.length) { el.innerHTML = '<div class="item"><span class="t">Noch keine Wegpunkte. WEGPUNKT oder MARKER drücken.</span></div>'; return; }
  el.innerHTML = points.slice().reverse().map(p => {
    const d = hasFix() ? fmtDist(distTo(p)) + ' · ' + Math.round(geoBearing(ns.lat, ns.lon, p.lat, p.lon)) + '°' : '';
    return `<div class="item${p.id === activeWpId ? ' sel' : ''}"><span class="t" style="color:${p.type === 'marker' ? '#ff6060' : '#fff'}">${p.name}</span><span class="v">${d}</span>
      <button class="btn small" data-nav="${p.id}">${p.id === activeWpId ? 'STOP' : 'NAV'}</button><button class="btn small warn" data-del="${p.id}">✕</button></div>`;
  }).join('');
}
$('wpList').addEventListener('click', (e) => {
  const n = e.target.dataset.nav, d = e.target.dataset.del;
  if (n) { activeWpId = activeWpId === n ? null : n; save('tv.activeWp', activeWpId); if (activeWpId) agent.note('info', `Navigation zu ${activeWp().name} gestartet`, true); }
  if (d) { points = points.filter(p => p.id !== d); if (activeWpId === d) activeWpId = null; save('tv.points', points); save('tv.activeWp', activeWpId); }
  renderPoints(); miniMap.setPoints(points, activeWpId); bigMap.setPoints(points, activeWpId);
});

function renderLog() {
  const el = $('agentLog');
  el.innerHTML = agent.log.slice(0, 80).map(e =>
    `<div class="item ${e.level}"><span class="ts">${pad(e.t.getHours())}:${pad(e.t.getMinutes())}:${pad(e.t.getSeconds())}</span><span>${e.text}</span></div>`).join('')
    || '<div class="item"><span>Agent läuft – noch keine Ereignisse.</span></div>';
}
function renderTools() {
  setTxt($('oTilt'), `${(ns.pitch || 0).toFixed(1)}° / ${rollDeg().toFixed(1)}°`);
  setTxt($('oHpa'), ns.hpa ? ns.hpa.toFixed(1) + ' hPa' : '— hPa');
  setTxt($('oTemp'), ns.bTemp ? ns.bTemp.toFixed(1) + ' °C' : '— °C');
  setTxt($('oFocus'), (settings.focusTarget ? (af.hold ? 'Feinfokus' : focus.state === 'ZIEL' ? 'AF auf Ziel' : focus.state === 'PUNKT' ? 'AF auf Punkt' : 'Dauer-AF') : 'aus') + (enhOn ? ' · GPU-Schärfe' : ''));
  setTxt($('oGps'), hasFix() ? `${(ns.prov || '?').toUpperCase()} · ${ns.satUsed || 0}/${ns.satTotal || 0} Sat. · ±${(ns.acc || 0).toFixed(1)} m` : 'kein Fix');
  if (!renderTools._t || Date.now() - renderTools._t > 5000) { renderTools._t = Date.now(); try { setTxt($('oTiles'), N.tileCacheMb() + ' MB'); } catch (e) {} }
  setTxt($('oDet'), det.status === 'AKTIV' ? `${det.delegate} · ${det.fps.toFixed(1)} B/s · ${Math.round(det.avgMs)} ms` : det.status + (det.error ? ' – ' + det.error : ''));
}

let msgTimer = 0;
const syslog = [];
function onAgentNote(e, quiet) {
  // Systemprotokoll (TACVIS): die letzten 6 Meldungen mit Zeitstempel
  const key = String(e.text).replace(/[\d.]+ Meter/, '').trim();
  if (syslog[0] && syslog[0].key === key) { syslog[0].n++; syslog[0].e = e; }
  else { syslog.unshift({ key, n: 1, e }); if (syslog.length > 6) syslog.length = 6; }
  $('syslogList').innerHTML = syslog.map(({ e: x, n }) => `<div class="${x.level}"><span class="ts">${pad(x.t.getHours())}:${pad(x.t.getMinutes())}:${pad(x.t.getSeconds())}</span>${String(x.text).replace(/[<>&]/g, '').toUpperCase()}${n > 1 ? ' ×' + n : ''}</div>`).join('');
  if (isTacvis() && !quiet && e.level === 'info') return;   // TACVIS: Infos nur ins Protokoll, Warnungen zusätzlich als Meldung
  const m = $('agentMsg');
  m.textContent = '◆ ' + e.text;
  m.className = 'show ' + (e.level === 'warn' ? 'warn' : e.level === 'bad' ? 'bad' : '');
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => m.classList.remove('show'), e.level === 'bad' ? 7000 : 4000);
  if (!quiet && tab === 'tools') renderLog();
}

// ------------------------------------------------------------------ Foto / Video
function composite(ctx, w, h, withStamp) {
  const vw = video.videoWidth, vh = video.videoHeight;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  if (enhOn) ctx.drawImage(enhCv, 0, 0, w, h);
  else if (vw) {
    const s = Math.max(w / vw, h / vh);
    ctx.drawImage(video, (w - vw * s) / 2, (h - vh * s) / 2, vw * s, vh * s);
  }
  if (settings.overlay) ctx.drawImage(ar, 0, 0, w, h);
  if (withStamp) {
    const k = h / 720, fs = 20 * k;
    const d = new Date();
    const txt = `TACVISOR  ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
      (ns.lat != null ? `  |  ${ns.lat.toFixed(6)} N  ${ns.lon.toFixed(6)} E  |  ${Math.round(ns.alt || 0)} m  |  ±${(ns.acc || 0).toFixed(1)} m` : '') +
      `  |  ${pad(heading, 3)}° ${cardinal(heading)}`;
    ctx.font = `600 ${fs}px Rajdhani`;
    const tw = ctx.measureText(txt).width;
    ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(12 * k, h - 46 * k, tw + 24 * k, 34 * k);
    ctx.strokeStyle = '#3dff6e'; ctx.lineWidth = 1.5 * k; ctx.strokeRect(12 * k, h - 46 * k, tw + 24 * k, 34 * k);
    ctx.fillStyle = '#3dff6e'; ctx.textBaseline = 'middle'; ctx.fillText(txt, 24 * k, h - 29 * k);
  }
}

async function takePhoto() {
  if (!video.videoWidth) { toast('Keine Kamera aktiv'); return; }
  const sharpOk = await waitSharp(900);    // KI wartet kurz auf ein scharfes Bild
  flash(); N.vibrate(30);
  const saved = [];
  // 1) Original in voller Sensor-Auflösung (mit Autofokus der Kamera)
  if (cam.imageCapture) {
    try {
      let opts = {};
      try {
        const pc = await cam.imageCapture.getPhotoCapabilities();
        if (pc.imageWidth && pc.imageWidth.max) opts = { imageWidth: pc.imageWidth.max, imageHeight: pc.imageHeight.max };
      } catch (e) {}
      const blob = await cam.imageCapture.takePhoto(opts);
      const n = N.savePhoto(await blobToB64(blob));
      if (n) saved.push(n);
    } catch (e) {}
  }
  if (!saved.length) {            // Ersatz: aktuelles Kamerabild in Stream-Auflösung
    const cv = document.createElement('canvas'); cv.width = video.videoWidth; cv.height = video.videoHeight;
    cv.getContext('2d').drawImage(video, 0, 0);
    const n = N.savePhoto(cv.toDataURL('image/jpeg', 0.95).split(',')[1]); if (n) saved.push(n);
  }
  // 2) zusätzlich mit HUD-Einblendung
  if (settings.photoHud) {
    const w = Math.min(2560, Math.round(innerWidth * dpr)), h = Math.round(w * innerHeight / innerWidth);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    composite(cv.getContext('2d'), w, h, true);
    const n = N.savePhoto(cv.toDataURL('image/jpeg', 0.92).split(',')[1]); if (n) saved.push(n);
  }
  if (saved.length) toast(`Foto gespeichert: Bilder/TacVisor (${saved.length === 2 ? 'Original + HUD' : 'Original'})`);
  else agent.note('bad', 'Foto konnte nicht gespeichert werden');
}
function flash() {
  const f = document.createElement('div');
  f.style.cssText = 'position:fixed;inset:0;background:#fff;opacity:.7;z-index:50;transition:opacity .35s;pointer-events:none';
  document.body.appendChild(f); requestAnimationFrame(() => { f.style.opacity = 0; }); setTimeout(() => f.remove(), 400);
}

function blobToB64(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
}
function startVideo() {
  if (rec.on) return;
  if (!video.videoWidth) { toast('Keine Kamera aktiv'); return; }
  if (typeof MediaRecorder === 'undefined') { toast('Video wird auf diesem Gerät nicht unterstützt'); return; }
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mime = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
  let stream, bps;
  if (settings.videoHud) {         // mit HUD: Bildschirminhalt in Full HD
    const w = 1920, h = Math.round(w * innerHeight / innerWidth / 2) * 2;
    rec.canvas = document.createElement('canvas'); rec.canvas.width = w; rec.canvas.height = h;
    rec.ctx = rec.canvas.getContext('2d');
    composite(rec.ctx, w, h, true);
    stream = rec.canvas.captureStream(30); bps = 12000000;
  } else {                         // Standard: Kamerabild direkt in voller Auflösung (bis 4K)
    rec.canvas = null; rec.ctx = null;
    stream = cam.stream; bps = (cam.h || 0) >= 2000 ? 40000000 : (cam.h || 0) >= 1000 ? 16000000 : 8000000;
  }
  try { rec.mr = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: bps } : {}); }
  catch (e) { toast('Videoaufnahme nicht möglich'); return; }
  rec.name = N.videoStart(rec.mr.mimeType || mime || 'video/webm');
  if (!rec.name) { toast('Video-Datei konnte nicht angelegt werden'); rec.mr = null; return; }
  rec.error = '';
  rec.chain = Promise.resolve();
  rec.mr.ondataavailable = (e) => {
    if (!e.data || !e.data.size) return;
    rec.chain = rec.chain.then(() => blobToB64(e.data)).then(b => { if (!N.videoChunk(b)) rec.error = 'Schreibfehler'; }).catch(() => { rec.error = 'Kodierfehler'; });
  };
  rec.mr.onerror = () => { rec.error = 'Recorder-Fehler'; };
  rec.mr.onstop = () => { rec.chain.then(() => { const n = N.videoEnd(); toast(n ? 'Video gespeichert: Filme/TacVisor/' + n : 'Video konnte nicht gespeichert werden'); }); };
  rec.mr.start(1000);
  rec.on = true; rec.start = Date.now();
  N.vibrate(30);
  agent.note('info', `Videoaufnahme gestartet (${settings.videoHud ? 'mit HUD, 1080p' : 'Kamerabild ' + (cam.label || '')})`);
}
function stopVideo() {
  if (!rec.on) return;
  rec.on = false;
  try { rec.mr && rec.mr.state !== 'inactive' && rec.mr.stop(); } catch (e) {}
  N.vibrate(30);
}

// ------------------------------------------------------------------ Aktionen
function addPoint(type, lat, lon, alt, extra = '') {
  const n = points.filter(p => p.type === type).length + 1;
  const p = { id: String(Date.now()), type, name: (type === 'marker' ? 'MK-' : 'WP-') + pad(n) + extra, lat, lon, alt: alt || null, t: Date.now() };
  points.push(p); save('tv.points', points);
  miniMap.setPoints(points, activeWpId); bigMap.setPoints(points, activeWpId);
  if (tab === 'track') renderPoints();
  return p;
}

$('bPhoto').onclick = () => { takePhoto(); };
$('bVideo').onclick = () => (rec.on ? stopVideo() : startVideo());
$('fRec').onclick = () => (rec.on ? stopVideo() : startVideo());
$('bMarker').onclick = () => {
  if (!hasFix()) { toast('Kein GPS-Fix – Marker nicht möglich'); return; }
  // Marker nur für Tiere und Fahrzeuge – Standorte von Personen werden nie gespeichert
  const list = contacts.filter(c => c.lat != null && groupOf(c.cls) !== 'P');
  if (list.length) {
    for (const c of list) addPoint('marker', c.lat, c.lon, ns.alt != null ? ns.alt + (c.relH || 0) : null, ` ${dispLabel(c)}`);
    agent.note('ok', `${list.length} Marker gesetzt: ${list.map(c => dispLabel(c)).join(', ')}`, true);
  } else {
    const p = addPoint('marker', ns.lat, ns.lon, ns.alt);
    agent.note('info', `Kein Ziel erfasst – Marker ${p.name} an eigener Position gesetzt`);
  }
  N.vibrate(30);
};
$('bWp').onclick = () => {
  if (!hasFix()) { toast('Kein GPS-Fix – Wegpunkt nicht möglich'); return; }
  const p = addPoint('wp', ns.lat, ns.lon, ns.alt);
  agent.note('ok', `Wegpunkt ${p.name} gespeichert (± ${Math.round(ns.acc || 0)} m)`, true);
  N.vibrate(30);
};
$('bOverlay').onclick = () => { settings.overlay = !settings.overlay; save('tv.settings', settings); };
$('bFull').onclick = () => {
  document.body.classList.toggle('clean');
  if (!isNative && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
};
$('zIn').onclick = (e) => { e.stopPropagation(); miniMap.zoom(1); glMini.setZoom(glMini.zoom + 1); };
$('zOut').onclick = (e) => { e.stopPropagation(); miniMap.zoom(-1); glMini.setZoom(glMini.zoom - 1); };
$('fDet').onclick = () => { settings.detect = !settings.detect; save('tv.settings', settings); syncSettingsUi(); if (settings.detect) initDetector(false); else { det.close(); target = null; } };
$('fDist').onclick = () => setTab('track');

$('tToggle').onclick = () => { const on = !ns.trk; N.setTracking(on); agent.note('info', on ? 'Track-Aufzeichnung gestartet (läuft auch im Hintergrund)' : 'Track-Aufzeichnung gestoppt', true); };
$('tClear').onclick = () => { if (!confirmTwice('tClear')) return; N.clearTrack(); trackPts = []; miniMap.setTrack([]); bigMap.setTrack([]); agent.note('info', 'Track gelöscht'); };
$('tGpx').onclick = exportGpx;
function confirmTwice(id) {
  const b = $(id);
  if (b._armed && Date.now() - b._armed < 3000) { b._armed = 0; b.textContent = 'LÖSCHEN'; return true; }
  b._armed = Date.now(); b.textContent = 'NOCHMALS TIPPEN'; setTimeout(() => { if (b._armed) b.textContent = 'LÖSCHEN'; }, 3000);
  return false;
}
function exportGpx() {
  const esc = (s) => String(s).replace(/[<&>]/g, '');
  const iso = (t) => new Date(t).toISOString();
  let x = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="TacVisor" xmlns="http://www.topografix.com/GPX/1/1">\n';
  for (const p of points) x += `<wpt lat="${p.lat}" lon="${p.lon}">${p.alt != null ? `<ele>${p.alt.toFixed(1)}</ele>` : ''}<time>${iso(p.t)}</time><name>${esc(p.name)}</name></wpt>\n`;
  x += '<trk><name>TacVisor Track</name><trkseg>\n';
  for (const p of trackPts) x += `<trkpt lat="${p[0]}" lon="${p[1]}"><ele>${p[2]}</ele><time>${iso(p[3])}</time></trkpt>\n`;
  x += '</trkseg></trk>\n</gpx>\n';
  const d = new Date();
  const name = `TacVisor_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.gpx`;
  const ok = N.saveText(name, 'application/gpx+xml', x);
  toast(ok ? 'GPX gespeichert: Download/TacVisor/' + name : 'GPX-Export fehlgeschlagen');
}

$('mCenter').onclick = () => { bigMap.center(); glBig.recenter(); };
$('mLayer').onclick = () => {
  const keys = Object.keys(LAYERS).filter(k => !LAYERS[k].google || (settings.googleKey || '').trim());
  settings.mapLayer = keys[(keys.indexOf(settings.mapLayer) + 1) % keys.length]; save('tv.settings', settings); applyMapLayer(); syncSettingsUi();
};
$('mini').addEventListener('click', (e) => { if (e.target.closest('.zoom')) return; miniAlt = !miniAlt; applyMapLayer(); });
$('mGmaps').onclick = () => { const P = posNow(); if (P) N.openUrl(`https://www.google.com/maps/@?api=1&map_action=map&center=${P.lat.toFixed(6)},${P.lon.toFixed(6)}&zoom=18&basemap=satellite`); };
$('mGearth').onclick = () => { const P = posNow(); if (P) N.openUrl(`https://earth.google.com/web/@${P.lat.toFixed(6)},${P.lon.toFixed(6)},${Math.round(ns.alt || 500)}a,600d,35y,${Math.round(heading)}h,60t,0r`); };
$('mExt').onclick = () => { if (ns.lat != null) N.openMap(ns.lat, ns.lon); };
const pf = { running: false, armed: 0, urls: null, wasRunning: false };
$('mOffline').onclick = () => {
  const b = $('mOffline');
  if (pf.running) { N.cancelPrefetch(); return; }
  if (!LAYERS[settings.mapLayer].prefetch) { toast('Offline-Speichern ist nur mit der swisstopo-Karte erlaubt (Nutzungsbedingungen der anderen Anbieter).'); return; }
  const c = bigMap.ok ? bigMap.map.getCenter() : null;
  const lat = c ? c.lat : ns.lat, lon = c ? c.lng : ns.lon;
  if (lat == null) { toast('Keine Position'); return; }
  if (!pf.armed || Date.now() - pf.armed > 5000) {
    pf.urls = tileUrls(settings.mapLayer, lat, lon, 3000, 12, 17);
    pf.armed = Date.now();
    b.textContent = `${pf.urls.length} KACHELN (~${Math.round(pf.urls.length * 0.035)} MB) – NOCHMALS TIPPEN`;
    setTimeout(() => { if (!pf.running) b.textContent = 'GEBIET OFFLINE SPEICHERN'; }, 5000);
    return;
  }
  pf.armed = 0;
  N.prefetchTiles(JSON.stringify(pf.urls));
  pf.running = true; pf.wasRunning = true;
  agent.note('info', `Speichere Karte offline: ${pf.urls.length} Kacheln, Umkreis 3 km`);
};
function updatePrefetch() {
  let st = {};
  try { st = JSON.parse(N.prefetchStatus()); } catch (e) {}
  pf.running = !!st.running;
  const b = $('mOffline');
  if (pf.running) {
    setTxt($('mInfo'), `OFFLINE-KARTE: ${st.done}/${st.total} Kacheln${st.fail ? ` · ${st.fail} Fehler` : ''}`);
    setTxt(b, 'DOWNLOAD STOPPEN');
  } else {
    if (pf.wasRunning) {
      pf.wasRunning = false;
      agent.note(st.fail > st.total * 0.3 ? 'warn' : 'ok', `Offline-Karte gespeichert: ${st.done - st.fail} von ${st.total} Kacheln`, true);
      setTxt($('mInfo'), '');
    }
    if (!pf.armed) setTxt(b, 'GEBIET OFFLINE SPEICHERN');
  }
}
$('oTilesClear').onclick = () => { const b = $('oTilesClear'); if (b._a && Date.now() - b._a < 3000) { b._a = 0; N.clearTiles(); b.textContent = 'GELEERT'; } else { b._a = Date.now(); b.textContent = 'NOCHMALS TIPPEN'; } setTimeout(() => { b.textContent = 'KARTEN-SPEICHER LEEREN'; }, 3000); };
// ---- Kartenquellen (inkl. Google mit eigenem API-Schlüssel, Map Tiles API)
let miniAlt = false;
function photoAlt() { return (settings.googleKey || '').trim() ? 'google_sat' : 'swissimage'; }
async function googleTileUrl(layerKey) {
  const d = LAYERS[layerKey], key = (settings.googleKey || '').trim();
  if (!key) throw new Error('kein API-Schlüssel in EINST.');
  const ck = 'tv.gs.' + layerKey, c = load(ck, null);
  let sess = c && c.key === key && (+c.exp || 0) * 1000 > Date.now() + 3600e3 ? c.session : null;
  if (!sess) {
    let j = {};
    try { j = JSON.parse(N.googleSession(key, JSON.stringify(Object.assign({ language: 'de-CH', region: 'CH' }, d.google)))); } catch (e) { j = { error: 'keine Antwort' }; }
    if (!j.session) throw new Error(typeof j.error === 'string' ? j.error : (j.error && j.error.message) || 'Sitzung abgelehnt');
    sess = j.session; save(ck, { key, session: sess, exp: +j.expiry || 0 });
  }
  return `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(sess)}&key=${encodeURIComponent(key)}`;
}
async function setMapLayer(view, key) {
  let url = null;
  if (LAYERS[key].google) {
    try { url = await googleTileUrl(key); }
    catch (e) { agent.note('warn', `Google-Karte nicht verfügbar (${e.message}) – swisstopo aktiv`); key = 'swisstopo'; }
  }
  view.setLayer(key, { url, tint: settings.mapTint });
  return key;
}
let miniKey = 'google_live';
async function applyMapLayer() {
  const main = settings.mapLayer;
  miniKey = miniAlt ? (main === 'google_live' ? 'swisstopo' : 'google_live') : main;
  await setMapLayer(miniMap, miniKey);
  await setMapLayer(bigMap, main);
  for (const g of [glMini, glBig]) { g.wrap.classList.toggle('tint', !!settings.mapTint); g.recenter(); }
  setTxt($('mLayerT'), LAYERS[main].name);
  updateMapMode();
}
// Google Maps LIVE anzeigen, wenn gewählt und online – sonst Karte aus dem Gerätespeicher
let wasOnline = navigator.onLine !== false, gFailNoted = false;
function updateMapMode() {
  const online = navigator.onLine !== false;
  if (online !== wasOnline) {
    wasOnline = online;
    agent.note(online ? 'ok' : 'warn', online ? 'Wieder online – Google Maps LIVE aktiv' : 'Offline – Karte aus dem Gerätespeicher (swisstopo)', true);
  }
  const mini = miniKey === 'google_live' && online && glMini.ok !== false;
  const big = tab === 'map' && settings.mapLayer === 'google_live' && online && glBig.ok !== false;
  glMini.show(mini); glBig.show(big);
  if ((glMini.ok === false || glBig.ok === false) && !gFailNoted) { gFailNoted = true; agent.note('warn', 'Google Maps antwortet nicht – Karte aus dem Gerätespeicher, neuer Versuch in 1 Minute'); }
  if (glMini.ok === true) gFailNoted = false;
  setTxt($('miniLayer'), mini ? 'GOOGLE LIVE' : LAYERS[miniKey] && LAYERS[miniKey].photo ? 'LUFTBILD' : 'KARTE');
}
addEventListener('online', updateMapMode);
addEventListener('offline', updateMapMode);
const inCH = (la, lo) => la > 45.8 && la < 47.85 && lo > 5.9 && lo < 10.55;
/** vom Agenten aufgerufen: Karte gesund? sonst Ersatzquelle. Rückgabe: Meldung oder '' */
function checkMap() {
  const P = posNow();
  if (P && LAYERS[settings.mapLayer].ch && !inCH(P.lat, P.lon)) {
    settings.mapLayer = (settings.googleKey || '').trim() ? 'google_map' : 'otm';
    save('tv.settings', settings); syncSettingsUi(); applyMapLayer();
    return `Ausserhalb der Schweiz – Karte auf ${LAYERS[settings.mapLayer].name} umgestellt`;
  }
  const v = miniMap;
  if (v.ok && navigator.onLine !== false && v.tileOk === 0 && v.tileErr > 6 && Date.now() - v.layerSince > 15000 && Date.now() - (checkMap._r || 0) > 120000) {
    checkMap._r = Date.now();
    const old = v.layerKey;
    if (LAYERS[old] && LAYERS[old].google) { settings.mapLayer = 'swisstopo'; save('tv.settings', settings); syncSettingsUi(); }
    miniAlt = false; applyMapLayer();
    return `Kartenquelle ${LAYERS[old] ? LAYERS[old].name : ''} antwortet nicht – neu geladen`;
  }
  return '';
}

$('oReport').onclick = () => { agent.report(); renderLog(); };
$('oTorch').onclick = async () => {
  try { await cam.track.applyConstraints({ advanced: [{ torch: !torchOn }] }); torchOn = !torchOn; }
  catch (e) { toast('Licht wird von dieser Kamera nicht unterstützt'); }
};
let zoomAF = 0;
$('oZoom').oninput = async (e) => {
  const v = Number(e.target.value);
  try { await cam.track.applyConstraints({ advanced: [{ zoom: v }] }); zoomFactor = v / (cam.minZoom || 1); } catch (x) {}
  // nach dem Zoomen neu scharfstellen
  clearTimeout(zoomAF);
  zoomAF = setTimeout(() => { sharp.reset(); af.refocus(); }, 250);
};
$('oCopy').onclick = () => {
  if (ns.lat == null) return;
  const t = `${ns.lat.toFixed(6)}, ${ns.lon.toFixed(6)}`;
  const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('Kopiert: ' + t); } catch (e) {} ta.remove();
};
$('oReload').onclick = () => N.reloadUi();
$('oExit').onclick = () => { stopVideo(); setTimeout(() => N.exitApp(), 300); };

// Einstellungen
function syncSettingsUi() {
  document.querySelectorAll('[data-set]').forEach(el => {
    const k = el.dataset.set;
    if (el.type === 'checkbox') el.checked = !!settings[k]; else el.value = String(settings[k]);
  });
}
document.querySelectorAll('[data-set]').forEach(el => el.addEventListener('change', () => {
  const k = el.dataset.set;
  let v = el.type === 'checkbox' ? el.checked : el.value;
  if (k === 'rate' || k === 'thresh') v = Number(v);
  settings[k] = v; save('tv.settings', settings);
  if (k === 'sharpen' || k === 'res') { save('tv.enhOff', false); enhMax = 3840; sizeEnh(); }
  if (k === 'res') { camAuto.res = '1080'; startCamera(); }
  if (k === 'detect') { if (v) initDetector(false); else { det.close(); target = null; } }
  if (k === 'model') { det.close(); initDetector(false); }
  if (k === 'rate') det.interval = 1000 / v;
  if (k === 'mapLayer' || k === 'mapTint' || k === 'googleKey') applyMapLayer();
  if (k === 'theme') applyTheme();
}));

function applyTheme() {
  const nx = isTacvis();
  document.body.classList.toggle('theme-tacvis', nx);
  setTxt(document.querySelector('#brand .sub'), nx ? 'TACVIS · KI-SYSTEM' : 'AR – SCAN – TRACK – NAV');
  layout();
  if (typeof miniMap !== 'undefined') { miniMap.refresh(); bigMap.refresh(); }
}

function applyEco(on) {
  det.interval = 1000 / settings.rate * (on ? 3 : 1);
  if (settings.res === '4k') startCamera();
}

// ------------------------------------------------------------------ Lebenszyklus
window.TV = {
  back() {
    if (tab !== 'visor') { setTab('visor'); return true; }
    if (document.body.classList.contains('clean')) { document.body.classList.remove('clean'); return true; }
    return false;
  },
  onPermissions() { startCamera(); info = nativeInfo(); },
  onResume() { info = nativeInfo(); if (cam.state !== 'live') startCamera(); },
  onPause() { stopVideo(); stopCamera(); },
};
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopVideo(); stopCamera(); } else startCamera(); });

function hideSplash() { const s = $('splash'); if (s && !s.classList.contains('gone')) { s.classList.add('gone'); setTimeout(() => s.remove(), 700); } }

// ------------------------------------------------------------------ Hauptschleife
let lastState = 0, lastUi = 0, lastAgent = 0, lastTrackPull = 0, lastTape = 0;
// Schwenkt der Nutzer gerade? Dann zählt nur ein flüssiges Bild: Das Kamerabild wird direkt vom System
// angezeigt, ohne Nachschärfung, Schärfemessung und Fokus-Eingriffe. Erst im Stillstand wird wieder geschärft.
const motionNow = { on: true, last: 0 };
function updateMotion(now) {
  const gyro = ns.gyroAge >= 0 && ns.gyroAge < 1000;
  if (gyro ? (ns.gyroF != null ? ns.gyroF : ns.gyro) > (motionNow.on ? 0.1 : 0.16) : sharp.motion > 10) motionNow.last = now;
  motionNow.on = now - motionNow.last < 700;
  motionNow.gyro = gyro;
}
function frame(now) {
  requestAnimationFrame(frame);
  frameDt = Math.min(100, Math.max(1, now - (lastFrameT || now - 16))); lastFrameT = now;
  if (now - lastState > 100) {
    lastState = now;
    ns = nativeState();
    if (ns.headMag != null && ns.orientAge >= 0) {
      headTgt = norm(ns.headMag + (settings.trueNorth ? (ns.decl || 0) : 0));
      if (!headingInit) { heading = headTgt; headingInit = true; pitchS = ns.pitch || 0; rollS = rollDeg(); }
    }
    updateMotion(now);
  }
  // Sensorwerte kommen nur alle 100 ms: in jedem Bild weich nachführen (Kompass, Horizont)
  if (headingInit) {
    heading = norm(heading + (((headTgt - heading + 540) % 360) - 180) * (1 - Math.exp(-frameDt / 120)));
    const sa = 1 - Math.exp(-frameDt / 90);
    pitchS += ((ns.pitch || 0) - pitchS) * sa;
    rollS += ((((rollDeg() - rollS) + 540) % 360) - 180) * sa;
  }
  filterPos();
  // Bild-Lebenszeichen
  let newFrame = false;
  if (video.currentTime !== cam.lastTime) { cam.lastTime = video.currentTime; cam.lastFrameAt = now; newFrame = true; }
  // Bildrate messen (für den Agenten)
  perf.frames++;
  if (now - perf.t > 1000) { perf.fps = perf.frames * 1000 / (now - perf.t); perf.frames = 0; perf.t = now; }
  // KI
  if (settings.detect && cam.state === 'live') {
    let r = det.run(video, now);
    if (DEMO && det.status !== 'AKTIV' && now - (frame._d || 0) > 100) { frame._d = now; r = demoDetections(now); }
    if (r) { tracker.update(r.filter(d => d.score >= 0.15), now, minScore); updateTargets(now); refineSpecies(now); }
    else if (now - det.lastResultAt > 1500 && det.status === 'AKTIV') updateTargets(now);
  }
  tracker.animate(now, frameDt);
  updateFocus(now);
  if (motionNow.on && motionNow.gyro) { sharp.pause(); af.pause(now); }
  else if (cam.state === 'live' && sharp.measure(video, now, af.active ? 60 : 220) && af.tick(now)) agent.onRefocus();
  // Optik-Aufbereitung (GPU): Ziel schärfen, Hintergrund abdunkeln
  const wantEnh = (settings.sharpen || settings.dimBg) && cam.state === 'live' && enh && enh.ok && enhMax > 0 && (settings.dimBg || !motionNow.on);
  if (wantEnh) {
    const rois = [];
    if (target) rois.push(target.box);
    for (const t of contacts) if (rois.length < 4 && (!target || t.id !== target.id) && groupOf(t.cls) !== 'F') rois.push(t.box);
    if (newFrame || !enhOn) enhOn = enh.render(video, rois, Object.assign(settings.sharpen ? sharp.boost() : { sharpIn: 0, sharpOut: 0 }, { dim: settings.dimBg ? 0.32 : 0 })) || (enhOn && !newFrame);
  } else enhOn = false;
  if (document.body.classList.contains('enh') !== enhOn) document.body.classList.toggle('enh', enhOn);
  if (now - (frame._tr || 0) > 500) { frame._tr = now; updateTrail(); }
  // Schafft das Gerät keine 45 Bilder/s, wird die AR-Ebene nur in jedem zweiten Bild neu gezeichnet
  if (perf.fps > 45 || (frame._odd = !frame._odd)) drawAR(now);
  if (now - lastTape > (perf.fps > 45 ? 15 : 33)) { lastTape = now; drawTape(); setTxt($('headTxt'), `${pad(Math.round(norm(heading)) % 360, 3)}° ${isTacvis() ? ['N','NO','O','SO','S','SW','W','NW'][Math.round(norm(heading) / 45) % 8] : cardinal(heading)}`); }
  if (rec.on && rec.ctx) composite(rec.ctx, rec.canvas.width, rec.canvas.height, true);
  if (now - lastUi > 200) { lastUi = now; updateUi(now); }
  if (now - lastAgent > 1000) { lastAgent = now; try { agent.tick(); } catch (e) { console.error(e); } }
  if (now - lastTrackPull > 3000) {
    lastTrackPull = now;
    if ((ns.trkN || 0) < trackPts.length) trackPts = [];
    if ((ns.trkN || 0) > trackPts.length) {
      try { trackPts = trackPts.concat(JSON.parse(N.track(trackPts.length))); } catch (e) {}
      miniMap.setTrack(trackPts); if (tab === 'map') bigMap.setTrack(trackPts);
    }
  }
}

// ------------------------------------------------------------------ Start
const miniMap = new MapView($('miniMap'), { interactive: false, zoom: 16.5, mini: true });
const bigMap = new MapView($('bigMap'), { interactive: true, zoom: 16 });
miniMap.setTrail(trail);
enh = new Enhancer(enhCv);
const glMini = new GoogleLive($('mini'), { zoom: 17, type: 'k', reloadM: 18 });
const glBig = new GoogleLive($('pMap'), { zoom: 17, type: 'h', interactive: true, reloadM: 40 });
if (!enh.ok) agent.note('warn', 'GPU-Bildaufbereitung nicht verfügbar – Originalbild wird gezeigt');
applyTheme();
syncSettingsUi();
applyMapLayer();
miniMap.setPoints(points, activeWpId); bigMap.setPoints(points, activeWpId);
setTxt($('about'), `TacVisor ${info.version || ''} · ${info.device || ''} · Sichtfeld ${Math.round(info.hfov || 0)}°`);
setTxt($('splashT'), 'KI-AGENT STARTET …');
agent.note('info', 'KI-Agent gestartet – überwacht Optik, GNSS, Kompass, KI und Dienst');
startCamera();
if (settings.detect) initDetector(false);
setTimeout(hideSplash, 3500);
requestAnimationFrame(frame);
window.__tv = () => ({ sharp: [sharp.state, sharp.score, +sharp.motion.toFixed(1)], edge: +sharp.edge.toFixed(3), cam: [cam.w, cam.h, cam.label], camFps: +(cam.fps || 0).toFixed(1), ui: +perf.fps.toFixed(1), moving: motionNow.on, enhOn, detMode: det.mode, detInt: det.interval, enhSize: [enhCv.width, enhCv.height], af: Object.assign({ active: af.active, hold: af.hold, tries: af.tries, focus: focus.state }, af.stats), trailN: trail.length, trailEnd: trail[trail.length - 1], trailStart: trail[0], pos: posNow(), mapC: miniMap.ok && miniMap.map.getCenter(), mapZ: miniMap.ok && miniMap.map.getZoom(), lage: lage.text, contacts: contacts.map(c => [groupOf(c.cls), dispLabel(c), c.dist && +c.dist.toFixed(1), c.move]), nearest: target && dispLabel(target), species: species.status, det: det.status, delegate: det.delegate, model: det.model, err: det.error, fps: det.fps, ms: det.avgMs, res: det.results.map(r => [r.cls, +r.score.toFixed(2), Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)]) });
