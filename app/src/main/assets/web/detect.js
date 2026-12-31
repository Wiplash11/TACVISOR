// KI-Objekterkennung (MediaPipe EfficientDet-Lite0, COCO 80 Klassen) + einfacher Objekt-Tracker.

// Modelle: Lite2 = genauer, Lite0 = schneller; _q = im Projekt mitgelieferte Reserve
const MODELS = {
  lite2: ['models/efficientdet_lite2.tflite'],
  lite0: ['models/efficientdet_lite0.tflite', 'models/efficientdet_lite0_q.tflite',
    'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite'],
};
const CLASSIFIER = ['models/animal_classifier.tflite',
  'https://storage.googleapis.com/mediapipe-models/image_classifier/efficientnet_lite0/float32/1/efficientnet_lite0.tflite'];

// Gruppen: P = Person, T = Tier, F = Fahrzeug
const ANIMALS = new Set(['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'teddy bear']);
const VEHICLES = new Set(['bicycle', 'car', 'motorcycle', 'bus', 'truck', 'train', 'boat', 'airplane']);
export function groupOf(cls) { return cls === 'person' ? 'P' : ANIMALS.has(cls) ? 'T' : VEHICLES.has(cls) ? 'F' : 'O'; }

// ImageNet-Bezeichnungen → Tierart (Deutsch). Reh/Hirsch kennt COCO nicht: der Detektor meldet sie
// oft als Pferd/Schaf/Kuh/Hund – der Klassifikator bestimmt dann die Art genauer.
const SPECIES = [
  [/fox/, 'FUCHS'], [/wild boar|^hog$/, 'WILDSCHWEIN'], [/impala|gazelle|hartebeest|deer/, 'REH/HIRSCH'],
  [/ibex/, 'STEINBOCK'], [/bighorn|^ram$/, 'SCHAF/WIDDER'], [/^ox$|water buffalo|bison/, 'RIND'],
  [/sorrel/, 'PFERD'], [/brown bear|black bear|ice bear/, 'BÄR'], [/lynx/, 'LUCHS'],
  [/timber wolf|white wolf|red wolf|coyote/, 'WOLF'], [/badger/, 'DACHS'], [/marmot/, 'MURMELTIER'],
  [/^hare$|wood rabbit|angora/, 'HASE'], [/squirrel/, 'EICHHÖRNCHEN'], [/porcupine|hedgehog/, 'IGEL'],
  [/otter/, 'OTTER'], [/weasel|mink|polecat|ferret/, 'MARDER'], [/llama/, 'LAMA'],
  [/tabby|tiger cat|persian cat|siamese cat|egyptian cat/, 'KATZE'],
  [/black grouse|ptarmigan|ruffed grouse|partridge|quail/, 'RAUFUSSHUHN'], [/goose/, 'GANS'],
  [/drake|duck|merganser/, 'ENTE'], [/kite|bald eagle|vulture|great grey owl/, 'GREIFVOGEL'],
  [/magpie|jay|robin|bulbul|brambling|goldfinch|house finch|junco|chickadee|water ouzel/, 'SINGVOGEL'],
  [/hen$|cock$/, 'HUHN'], [/swan/, 'SCHWAN'], [/heron|stork|crane/, 'STELZVOGEL'],
];
// Hunderassen liegen in ImageNet zwischen "Chihuahua" und "Mexican hairless": erkennbar am Index 151–268
export function speciesFromImagenet(name, index) {
  const n = String(name || '').toLowerCase();
  for (const [re, de] of SPECIES) if (re.test(n)) return de;
  if (index >= 151 && index <= 269) return 'HUND';   // 1000er- und 1001er-Labelliste
  return null;
}

export const PLURAL = { PERSON: 'PERSONEN', HUND: 'HUNDE', KATZE: 'KATZEN', PFERD: 'PFERDE', KUH: 'KÜHE', SCHAF: 'SCHAFE',
  VOGEL: 'VÖGEL', 'REH/HIRSCH': 'REHE/HIRSCHE', FUCHS: 'FÜCHSE', WILDSCHWEIN: 'WILDSCHWEINE', HASE: 'HASEN', AUTO: 'AUTOS',
  VELO: 'VELOS', MOTORRAD: 'MOTORRÄDER', LASTWAGEN: 'LASTWAGEN', BUS: 'BUSSE', 'BÄR': 'BÄREN', WOLF: 'WÖLFE', LUCHS: 'LUCHSE',
  DACHS: 'DACHSE', GANS: 'GÄNSE', ENTE: 'ENTEN', RIND: 'RINDER', SINGVOGEL: 'SINGVÖGEL', GREIFVOGEL: 'GREIFVÖGEL' };

export const LABELS = {
  person: 'PERSON', bicycle: 'VELO', car: 'AUTO', motorcycle: 'MOTORRAD', airplane: 'FLUGZEUG', bus: 'BUS',
  train: 'ZUG', truck: 'LASTWAGEN', boat: 'BOOT', 'traffic light': 'AMPEL', 'fire hydrant': 'HYDRANT',
  'stop sign': 'STOPPSCHILD', 'parking meter': 'PARKUHR', bench: 'BANK', bird: 'VOGEL', cat: 'KATZE', dog: 'HUND',
  horse: 'PFERD', sheep: 'SCHAF', cow: 'KUH', elephant: 'ELEFANT', bear: 'BÄR', zebra: 'ZEBRA', giraffe: 'GIRAFFE',
  backpack: 'RUCKSACK', umbrella: 'SCHIRM', handbag: 'TASCHE', tie: 'KRAWATTE', suitcase: 'KOFFER', frisbee: 'FRISBEE',
  skis: 'SKI', snowboard: 'SNOWBOARD', 'sports ball': 'BALL', kite: 'DRACHEN', 'baseball bat': 'SCHLÄGER',
  'baseball glove': 'HANDSCHUH', skateboard: 'SKATEBOARD', surfboard: 'SURFBRETT', 'tennis racket': 'TENNISSCHLÄGER',
  bottle: 'FLASCHE', 'wine glass': 'GLAS', cup: 'TASSE', fork: 'GABEL', knife: 'MESSER', spoon: 'LÖFFEL', bowl: 'SCHÜSSEL',
  banana: 'BANANE', apple: 'APFEL', sandwich: 'SANDWICH', orange: 'ORANGE', broccoli: 'BROKKOLI', carrot: 'KAROTTE',
  'hot dog': 'HOTDOG', pizza: 'PIZZA', donut: 'DONUT', cake: 'KUCHEN', chair: 'STUHL', couch: 'SOFA',
  'potted plant': 'PFLANZE', bed: 'BETT', 'dining table': 'TISCH', toilet: 'TOILETTE', tv: 'BILDSCHIRM', laptop: 'LAPTOP',
  mouse: 'MAUS', remote: 'FERNBEDIENUNG', keyboard: 'TASTATUR', 'cell phone': 'HANDY', microwave: 'MIKROWELLE',
  oven: 'OFEN', toaster: 'TOASTER', sink: 'SPÜLE', refrigerator: 'KÜHLSCHRANK', book: 'BUCH', clock: 'UHR', vase: 'VASE',
  scissors: 'SCHERE', 'teddy bear': 'TEDDY', 'hair drier': 'FÖHN', toothbrush: 'ZAHNBÜRSTE',
};

// typische Objekthöhe in Metern (für die Distanzschätzung)
export const HEIGHTS = {
  person: 1.72, bicycle: 1.05, car: 1.5, motorcycle: 1.15, bus: 3.1, truck: 3.0, train: 3.8, boat: 1.5,
  dog: 0.55, cat: 0.3, horse: 1.6, cow: 1.45, sheep: 0.85, bird: 0.25, bear: 1.0, bench: 0.85, chair: 0.9,
  backpack: 0.5, suitcase: 0.65, bottle: 0.25, cup: 0.1, 'traffic light': 0.9, 'stop sign': 0.75,
  'fire hydrant': 0.75, 'potted plant': 0.6, couch: 0.85, 'dining table': 0.75, tv: 0.6, laptop: 0.25,
  'cell phone': 0.15, umbrella: 1.0, elephant: 3.0, giraffe: 4.5, zebra: 1.4, skateboard: 0.15, 'sports ball': 0.22,
};

const WORKER_TIMEOUT = 25000;

export class Detector {
  constructor() {
    this.status = 'AUS';     // AUS | LÄDT | AKTIV | FEHLER
    this.det = null;
    this.delegate = '';
    this.model = '';
    this.error = '';
    this.results = [];
    this.lastRun = 0;
    this.lastResultAt = 0;
    this.interval = 100;     // ms zwischen Erkennungen
    this.avgMs = 0;
    this.fps = 0;
    this._fpsCount = 0; this._fpsT = performance.now();
    this.threshold = 0.45;
    this.failures = 0;
    // Hintergrund-Thread: Erkennung blockiert die Bildschirm-Aktualisierung nicht mehr
    this.worker = null; this.mode = '';      // 'worker' | 'main'
    this.busy = false; this.busyAt = 0; this._fresh = null; this._seq = 0; this._wait = new Map();
    this.noWorker = /noworker/.test(location.search);
  }

  _call(msg, transfer, timeout = WORKER_TIMEOUT) {
    const id = ++this._seq; msg.id = id;
    return new Promise((res) => {
      const to = setTimeout(() => { this._wait.delete(id); res({ ok: false, error: 'Zeitüberschreitung' }); }, timeout);
      this._wait.set(id, (d) => { clearTimeout(to); res(d); });
      this.worker.postMessage(msg, transfer || []);
    });
  }

  _startWorker() {
    if (this.worker) return true;
    if (this.noWorker || typeof Worker === 'undefined' || typeof createImageBitmap === 'undefined') return false;
    try {
      this.worker = new Worker(new URL('detect-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev) => {
        const d = ev.data;
        if (d.type === 'detect') this._onResult(d);
        const cb = this._wait.get(d.id); if (cb) { this._wait.delete(d.id); cb(d); }
      };
      this.worker.onerror = (e) => { this.error = 'Worker: ' + (e && e.message || 'Fehler'); if (this.mode === 'worker') { this.failures = 99; this.status = 'FEHLER'; } this._killWorker(); };
      return true;
    } catch (e) { this.worker = null; return false; }
  }
  _killWorker() {
    try { this.worker && this.worker.terminate(); } catch (e) {}
    this.worker = null; this.busy = false;
    for (const cb of this._wait.values()) cb({ ok: false, error: 'Worker beendet' });
    this._wait.clear();
  }

  async init(threshold = 0.2, preferCpu = false, prefer = 'lite2') {
    if (this.status === 'LÄDT') return;
    this.close();
    this.status = 'LÄDT';
    this.threshold = threshold;
    const delegates = preferCpu ? ['CPU'] : ['GPU', 'CPU'];
    const models = prefer === 'lite0' ? MODELS.lite0 : [...MODELS.lite2, ...MODELS.lite0];
    const setModel = (model) => {
      this.modelKey = /lite2/.test(model) ? 'lite2' : 'lite0';
      this.model = (this.modelKey === 'lite2' ? 'EfficientDet-Lite2' : 'EfficientDet-Lite0') + (/_q/.test(model) ? ' (Reserve)' : /^https/.test(model) ? ' (online)' : '');
    };
    // 1) bevorzugt im Hintergrund-Thread
    if (this._startWorker()) {
      const base = new URL('./', location.href).href;
      const r = await this._call({ type: 'init', base, models, delegates, threshold });
      if (r && r.ok) {
        this.mode = 'worker'; this.base = base;
        this.delegate = r.delegate; setModel(r.model);
        this.status = 'AKTIV'; this.error = ''; this.failures = 0;
        return true;
      }
      this.workerError = (r && r.error) || '';
      console.warn('KI-Worker nicht verfügbar, Rückfall auf Haupt-Thread:', this.workerError);
      this._killWorker();
    }
    // 2) Rückfall: wie bisher im Haupt-Thread
    try {
      const vision = await import('./lib/vision_bundle.mjs');
      const fileset = await vision.FilesetResolver.forVisionTasks(new URL('lib/wasm', location.href).href);
      this.vision = vision; this.fileset = fileset;
      let lastErr = null;
      for (const delegate of delegates) {
        for (const model of models) {
          try {
            this.det = await vision.ObjectDetector.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: model, delegate },
              scoreThreshold: threshold, maxResults: 20, runningMode: 'VIDEO',
            });
            this.mode = 'main';
            this.delegate = delegate;
            setModel(model);
            this.status = 'AKTIV';
            this.error = '';
            this.failures = 0;
            return true;
          } catch (e) { lastErr = e; }
        }
      }
      throw lastErr || new Error('Modell nicht ladbar');
    } catch (e) {
      this.status = 'FEHLER';
      this.error = String(e && e.message || e).slice(0, 120);
      this.det = null;
      return false;
    }
  }

  setThreshold(t) {
    this.threshold = t;
    if (this.worker) { this.worker.postMessage({ type: 'threshold', value: t }); return; }
    try { this.det && this.det.setOptions({ scoreThreshold: t }); } catch (e) {}
  }

  _stats(now, dt) {
    this.avgMs = this.avgMs ? this.avgMs * 0.9 + dt * 0.1 : dt;
    this.lastResultAt = now;
    this._fpsCount++;
    if (now - this._fpsT > 1000) { this.fps = this._fpsCount * 1000 / (now - this._fpsT); this._fpsCount = 0; this._fpsT = now; }
    this.failures = 0;
  }

  _onResult(d) {
    this.busy = false;
    if (this.status !== 'AKTIV' || this.mode !== 'worker') return;
    if (!d.results) {
      this.failures++; this.error = d.error || 'Fehler';
      if (this.failures > 5) this.status = 'FEHLER';
      return;
    }
    this.results = d.results;
    this._fresh = d.results;
    this._stats(performance.now(), d.ms || 0);
  }

  async _send(video, now) {
    const vw = video.videoWidth, vh = video.videoHeight;
    // Verkleinertes Bild genügt (Modell-Eingang 320–448 px) und spart Kopierzeit
    const sc = Math.min(1, 640 / Math.max(vw, vh));
    const bw = Math.max(1, Math.round(vw * sc)), bh = Math.max(1, Math.round(vh * sc));
    let bmp;
    try { bmp = await createImageBitmap(video, { resizeWidth: bw, resizeHeight: bh, resizeQuality: 'low' }); }
    catch (e) { this.busy = false; return; }
    if (!this.worker || this.status !== 'AKTIV') { bmp.close(); this.busy = false; return; }
    this.worker.postMessage({ type: 'detect', bitmap: bmp, ts: Math.round(now), sx: vw / bw, sy: vh / bh }, [bmp]);
  }

  /** Liefert neue Ergebnisse, sobald welche vorliegen (sonst null). Blockiert im Worker-Modus nie. */
  run(video, now) {
    if (this.status !== 'AKTIV') return null;
    if (this.mode === 'worker') {
      if (this.busy && now - this.busyAt > 3000) { this.busy = false; this.failures++; if (this.failures > 5) this.status = 'FEHLER'; }
      if (!this.busy && now - this.lastRun >= this.interval && video && video.readyState >= 2 && video.videoWidth) {
        this.lastRun = now; this.busy = true; this.busyAt = now;
        this._send(video, now);
      }
      const f = this._fresh; this._fresh = null;
      return f;
    }
    if (!this.det) return null;
    if (now - this.lastRun < this.interval) return null;
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    this.lastRun = now;
    const t = performance.now();
    try {
      const r = this.det.detectForVideo(video, now);
      this.results = (r.detections || []).map(d => {
        const b = d.boundingBox, c = d.categories[0] || {};
        return { cls: c.categoryName || '?', score: c.score || 0, x: b.originX, y: b.originY, w: b.width, h: b.height };
      });
      this._stats(now, performance.now() - t);
      return this.results;
    } catch (e) {
      this.failures++;
      this.error = String(e && e.message || e).slice(0, 120);
      if (this.failures > 5) this.status = 'FEHLER';
      return null;
    }
  }

  close() {
    try { this.det && this.det.close(); } catch (e) {}
    this.det = null;
    if (this.worker) this.worker.postMessage({ type: 'close' });
    this.busy = false; this._fresh = null;
    if (this.status !== 'LÄDT') this.status = 'AUS';
    this.results = [];
  }
}

function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return i / (a.w * a.h + b.w * b.h - i + 1e-6);
}

const K = ['x', 'y', 'w', 'h'];

/** Ordnet Erkennungen über die Zeit stabilen IDs zu und glättet die Boxen.
 *  box  = gefilterte Messung (springt im Erkennungstakt)
 *  rbox = Anzeige-Box: wird in jedem Bild weich nachgeführt und anhand der Bewegung vorausgesagt
 *  alpha = Ein-/Ausblendung (0…1) */
export class Tracker {
  constructor() { this.tracks = []; this.nextId = 1; }

  /** createMin(cls): Mindest-Sicherheit für NEUE Ziele; bestehende werden auch mit schwächeren Werten weitergeführt */
  update(dets, now, createMin) {
    const free = new Set(this.tracks);
    for (const d of [...dets].sort((a, b) => b.score - a.score)) {
      let best = null, bestScore = 0;
      for (const t of free) {
        if (t.cls !== d.cls) continue;
        // mit vorausgesagter Position vergleichen: schnelle Ziele bleiben zuverlässiger zugeordnet
        const p = this.predict(t, now);
        const s = Math.max(iou(t.box, d), iou(p, d));
        const cd = Math.hypot((p.x + p.w / 2) - (d.x + d.w / 2), (p.y + p.h / 2) - (d.y + d.h / 2));
        const near = cd < Math.max(d.w, d.h) * 0.6 ? 0.2 : 0;
        if (s + near > bestScore && (s > 0.1 || near)) { best = t; bestScore = s + near; }
      }
      if (best) {
        free.delete(best);
        const dt = Math.max(30, now - best.last);
        // Messung glätten: kleine Zitterbewegungen stärker dämpfen, echte Bewegungen schnell übernehmen
        const jump = Math.hypot((best.box.x + best.box.w / 2) - (d.x + d.w / 2), (best.box.y + best.box.h / 2) - (d.y + d.h / 2)) / Math.max(1, Math.max(d.w, d.h));
        const a = jump < 0.04 ? 0.35 : jump < 0.15 ? 0.55 : 0.75;
        const nb = {};
        for (const k of K) nb[k] = best.box[k] * (1 - a) + d[k] * a;
        const v = best.vel || { x: 0, y: 0, w: 0, h: 0 };
        if (dt < 600) for (const k of K) v[k] = v[k] * 0.6 + ((nb[k] - best.box[k]) / dt) * 0.4;
        else for (const k of K) v[k] = 0;
        best.vel = v;
        best.box = nb;
        best.score = d.score; best.last = now; best.hits++;
      } else if (!createMin || d.score >= createMin(d.cls)) {
        this.tracks.push({ id: this.nextId++, cls: d.cls, box: { x: d.x, y: d.y, w: d.w, h: d.h }, vel: { x: 0, y: 0, w: 0, h: 0 }, score: d.score, first: now, last: now, hits: 1, hist: [], alpha: 0 });
      }
    }
    this.tracks = this.tracks.filter(t => now - t.last < 2000);
  }

  /** vorausgesagte Box zum Zeitpunkt now (höchstens 160 ms weit, damit nichts überschiesst) */
  predict(t, now) {
    const v = t.vel, dt = Math.min(160, Math.max(0, now - t.last));
    if (!v) return t.box;
    return { x: t.box.x + v.x * dt, y: t.box.y + v.y * dt, w: Math.max(2, t.box.w + v.w * dt), h: Math.max(2, t.box.h + v.h * dt) };
  }

  /** pro Bildschirm-Bild aufrufen: Anzeige-Boxen und Einblendung weich nachführen */
  animate(now, dt) {
    const a = 1 - Math.exp(-dt / 70), fa = 1 - Math.exp(-dt / 110);
    for (const t of this.tracks) {
      const p = this.predict(t, now);
      if (!t.rbox) t.rbox = { x: p.x, y: p.y, w: p.w, h: p.h };
      else for (const k of K) t.rbox[k] += (p[k] - t.rbox[k]) * a;
      const age = now - t.last;
      const want = t.hits >= 2 ? (age < 350 ? 1 : Math.max(0, 1 - (age - 350) / 250)) : 0;
      t.alpha = (t.alpha || 0) + (want - (t.alpha || 0)) * fa;
    }
  }

  visible(now, maxAge = 600) { return this.tracks.filter(t => now - t.last < maxAge && t.hits >= 2); }
  get(id) { return this.tracks.find(t => t.id === id); }
}

/** Bestimmt die Tierart in einem Bildausschnitt (ImageNet, 1000 Klassen). Keine Gesichtserkennung.
 *  Läuft – wenn möglich – im selben Hintergrund-Thread wie die Objekterkennung. */
export class SpeciesClassifier {
  constructor() { this.cls = null; this.status = 'AUS'; this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = 224; this.det = null; this.busy = false; }
  async init(fileset, vision, det) {
    if (this.status === 'LÄDT' || this.cls) return;
    this.status = 'LÄDT';
    if (det && det.mode === 'worker' && det.worker) {
      const r = await det._call({ type: 'initClassifier', base: det.base, classifier: CLASSIFIER });
      if (r && r.ok) { this.det = det; this.cls = 'worker'; this.status = 'AKTIV'; return; }
      // Rückfall: Haupt-Thread
      try {
        vision = await import('./lib/vision_bundle.mjs');
        fileset = await vision.FilesetResolver.forVisionTasks(new URL('lib/wasm', location.href).href);
      } catch (e) { this.status = 'FEHLER'; return; }
    }
    if (!fileset || !vision) { this.status = 'FEHLER'; return; }
    for (const delegate of ['CPU']) for (const m of CLASSIFIER) {
      try {
        this.cls = await vision.ImageClassifier.createFromOptions(fileset, { baseOptions: { modelAssetPath: m, delegate }, maxResults: 5, runningMode: 'IMAGE' });
        this.status = 'AKTIV'; return;
      } catch (e) { this.err = String(e && e.message || e).slice(0, 80); }
    }
    this.status = 'FEHLER';
  }
  _pick(cats) {
    for (const k of cats) {
      const sp = speciesFromImagenet(k.categoryName, k.index);
      if (sp && k.score > 0.12) return { species: sp, score: k.score, raw: k.categoryName };
    }
    return { species: null, score: 0, raw: cats[0] ? cats[0].categoryName : '' };
  }
  /** box in Video-Pixeln → {species, score, raw} oder null (im Worker-Modus als Promise) */
  classify(video, box) {
    if (!this.cls) return null;
    const c = this.canvas.getContext('2d');
    const side = Math.max(box.w, box.h) * 1.1, cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    c.fillStyle = '#000'; c.fillRect(0, 0, 224, 224);
    c.drawImage(video, cx - side / 2, cy - side / 2, side, side, 0, 0, 224, 224);
    if (this.cls === 'worker') {
      if (this.busy || !this.det.worker) return null;
      this.busy = true;
      return createImageBitmap(this.canvas)
        .then(bmp => this.det._call({ type: 'classify', bitmap: bmp }, [bmp], 5000))
        .then(r => (r && r.cats ? this._pick(r.cats) : null))
        .catch(() => null)
        .finally(() => { this.busy = false; });
    }
    try {
      const r = this.cls.classify(this.canvas);
      return this._pick((r.classifications && r.classifications[0] && r.classifications[0].categories) || []);
    } catch (e) { return null; }
  }
}
