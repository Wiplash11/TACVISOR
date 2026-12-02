// Schnittstelle zu Android (window.Native). Im normalen Browser wird simuliert,
// damit die Oberfläche auch am PC getestet werden kann.

const real = typeof window.Native !== 'undefined';

function mock() {
  const t0 = Date.now();
  let trk = /track/.test(location.search), pts = [];
  const base = { lat: 47.395821, lon: 8.751964 };
  return {
    state() {
      const t = (Date.now() - t0) / 1000;
      const lat = base.lat + Math.sin(t / 90) * 0.0004, lon = base.lon + t * 0.000004;
      if (trk && (pts.length === 0 || t - pts[pts.length - 1][3] / 1000 > 2)) pts.push([lat, lon, 689 + Math.sin(t / 30) * 4, Date.now()]);
      return JSON.stringify({
        perm: true, gpsOn: true, lat, lon, alt: 689, acc: 1.2, spd: 1.1, brg: 120, prov: 'gps', fixN: Math.floor(t),
        fixAge: 400, gnssAge: 500, satTotal: 31, satUsed: 22, gps: 9, gal: 7, glo: 6, bds: 0, cn0: 34.5,
        headMag: 124 + Math.sin(t / 6) * 4, decl: 3.1, pitch: -4 + Math.sin(t / 4), upX: 0.99, upY: 0.02, upZ: 0.07,
        compAcc: 3, orientAge: 30, gyro: 0.05, gyroAge: 30, lin: 0.4, hpa: 934.2, bat: 94, chg: false, bTemp: 31,
        thermal: 0, trk, trkN: pts.length, trkDist: 2400, trkStart: t0, gpsRestarts: 0, sensorsOn: true, svc: true,
      });
    },
    info: () => JSON.stringify({ version: 'Browser-Simulation', sdk: 0, device: navigator.userAgent.slice(0, 40), cam: true, tts: false, hfov: 66, vfov: 51 }),
    hasCamera: () => true,
    requestPermissions() {}, restartGps() {}, restartSensors() {}, ensureService() {}, reloadUi() { location.reload(); },
    setTracking(on) { trk = on; }, track(from) { return JSON.stringify(pts.slice(from)); }, clearTrack() { pts = []; },
    savePhoto(b64) { console.log('Foto', b64.length); return 'TacVisor_sim.jpg'; },
    videoStart() { return 'TacVisor_sim.webm'; }, videoChunk() { return true; }, videoEnd() { return 'TacVisor_sim.webm'; },
    saveText(name) { return name; },
    speak(t) { try { speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(t), { lang: 'de-CH' })); } catch (e) {} },
    vibrate() {}, toast(m) { console.log('toast', m); }, openMap(la, lo) { window.open(`https://map.geo.admin.ch/?swisssearch=${la},${lo}`); },
    exitApp() {},
    openUrl(u) { window.open(u); },
    googleSession() { return JSON.stringify({ error: 'im Browser-Test nicht verfügbar' }); },
    prefetchTiles(j) { console.log('prefetch', JSON.parse(j).length); }, cancelPrefetch() {},
    prefetchStatus: () => JSON.stringify({ running: false, total: 0, done: 0, fail: 0 }),
    tileCacheMb: () => 0, clearTiles() {},
  };
}

export const N = real ? window.Native : mock();
export const isNative = real;

export function nativeState() {
  try { return JSON.parse(N.state()); } catch (e) { return {}; }
}
export function nativeInfo() {
  try { return JSON.parse(N.info()); } catch (e) { return { hfov: 66, vfov: 51 }; }
}
