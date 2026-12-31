// KI-Erkennung im Hintergrund-Thread (Web Worker): Die Oberfläche (Kamera, HUD, Kompass) läuft
// dadurch flüssig weiter, während das Modell rechnet – kein Ruckeln mehr bei jeder Erkennung.
// Nachrichten:  init {models, delegates, threshold, classifier[]}  ·  detect {bitmap, ts, sx, sy}
//               classify {bitmap}  ·  threshold {value}  ·  close

// MediaPipe lädt seinen WASM-Lader per importScripts(), das es in Modul-Workern nicht gibt:
// synchron nachladen und global ausführen (gleiche Wirkung wie importScripts).
try { importScripts(); } catch (e) {
  self.importScripts = (...urls) => {
    for (const u of urls) {
      const x = new XMLHttpRequest(); x.open('GET', String(u), false); x.send();
      if (x.status && x.status >= 400) throw new Error('Laden fehlgeschlagen: ' + u);
      (0, eval)(x.responseText);
    }
  };
}

let vision = null, fileset = null, det = null, cls = null, lastTs = 0;

async function ensureVision(base) {
  if (vision) return;
  vision = await import(base + 'lib/vision_bundle.mjs');
  fileset = await vision.FilesetResolver.forVisionTasks(base + 'lib/wasm');
}

async function init(m) {
  try { det && det.close(); } catch (e) {}
  det = null;
  await ensureVision(m.base);
  let lastErr = null;
  for (const delegate of m.delegates) {
    for (const model of m.models) {
      try {
        const modelAssetPath = /^https?:/.test(model) ? model : m.base + model;
        det = await vision.ObjectDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath, delegate },
          scoreThreshold: m.threshold, maxResults: 20, runningMode: 'VIDEO',
        });
        return { ok: true, delegate, model };
      } catch (e) { lastErr = e; }
    }
  }
  return { ok: false, error: String(lastErr && lastErr.message || lastErr || 'Modell nicht ladbar').slice(0, 120) };
}

async function initClassifier(m) {
  if (cls) return { ok: true };
  await ensureVision(m.base);
  for (const p of m.classifier) {
    try {
      const modelAssetPath = /^https?:/.test(p) ? p : m.base + p;
      cls = await vision.ImageClassifier.createFromOptions(fileset, { baseOptions: { modelAssetPath, delegate: 'CPU' }, maxResults: 5, runningMode: 'IMAGE' });
      return { ok: true };
    } catch (e) {}
  }
  return { ok: false };
}

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      const r = await init(m);
      self.postMessage(Object.assign({ type: 'init', id: m.id }, r));
    } else if (m.type === 'initClassifier') {
      const r = await initClassifier(m);
      self.postMessage(Object.assign({ type: 'initClassifier', id: m.id }, r));
    } else if (m.type === 'detect') {
      const bmp = m.bitmap;
      if (!det) { bmp.close(); self.postMessage({ type: 'detect', id: m.id, error: 'nicht bereit' }); return; }
      const ts = Math.max(m.ts, lastTs + 1); lastTs = ts;          // MediaPipe verlangt steigende Zeitstempel
      const t0 = performance.now();
      let out;
      try {
        const r = det.detectForVideo(bmp, ts);
        out = (r.detections || []).map(d => {
          const b = d.boundingBox, c = d.categories[0] || {};
          return { cls: c.categoryName || '?', score: c.score || 0, x: b.originX * m.sx, y: b.originY * m.sy, w: b.width * m.sx, h: b.height * m.sy };
        });
      } finally { bmp.close(); }
      self.postMessage({ type: 'detect', id: m.id, results: out, ms: performance.now() - t0 });
    } else if (m.type === 'classify') {
      const bmp = m.bitmap;
      if (!cls) { bmp.close(); self.postMessage({ type: 'classify', id: m.id, cats: null }); return; }
      let cats = [];
      try {
        const r = cls.classify(bmp);
        cats = ((r.classifications && r.classifications[0] && r.classifications[0].categories) || []).map(k => ({ categoryName: k.categoryName, index: k.index, score: k.score }));
      } finally { bmp.close(); }
      self.postMessage({ type: 'classify', id: m.id, cats });
    } else if (m.type === 'threshold') {
      try { det && det.setOptions({ scoreThreshold: m.value }); } catch (e) {}
    } else if (m.type === 'close') {
      try { det && det.close(); } catch (e) {}
      det = null;
    }
  } catch (e) {
    try { m.bitmap && m.bitmap.close(); } catch (e2) {}
    self.postMessage({ type: m.type, id: m.id, ok: false, error: String(e && e.message || e).slice(0, 120) });
  }
};
