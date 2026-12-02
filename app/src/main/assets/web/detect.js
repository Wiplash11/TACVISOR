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
  }

  async init(threshold = 0.2, preferCpu = false, prefer = 'lite2') {
    if (this.status === 'LÄDT') return;
    this.close();
    this.status = 'LÄDT';
    this.threshold = threshold;
    try {
      const vision = await import('./lib/vision_bundle.mjs');
      const fileset = await vision.FilesetResolver.forVisionTasks(new URL('lib/wasm', location.href).href);
      this.vision = vision; this.fileset = fileset;
      const delegates = preferCpu ? ['CPU'] : ['GPU', 'CPU'];
      const models = prefer === 'lite0' ? MODELS.lite0 : [...MODELS.lite2, ...MODELS.lite0];
      let lastErr = null;
      for (const delegate of delegates) {
        for (const model of models) {
          try {
            this.det = await vision.ObjectDetector.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: model, delegate },
              scoreThreshold: threshold, maxResults: 20, runningMode: 'VIDEO',
            });
            this.delegate = delegate;
            this.modelKey = /lite2/.test(model) ? 'lite2' : 'lite0';
            this.model = (this.modelKey === 'lite2' ? 'EfficientDet-Lite2' : 'EfficientDet-Lite0') + (/_q/.test(model) ? ' (Reserve)' : /^https/.test(model) ? ' (online)' : '');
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
    try { this.det && this.det.setOptions({ scoreThreshold: t }); } catch (e) {}
  }

  run(video, now) {
    if (!this.det || this.status !== 'AKTIV') return null;
    if (now - this.lastRun < this.interval) return null;
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    this.lastRun = now;
    const t = performance.now();
    try {
      const r = this.det.detectForVideo(video, now);
      const dt = performance.now() - t;
      this.avgMs = this.avgMs ? this.avgMs * 0.9 + dt * 0.1 : dt;
      this.results = (r.detections || []).map(d => {
        const b = d.boundingBox, c = d.categories[0] || {};
        return { cls: c.categoryName || '?', score: c.score || 0, x: b.originX, y: b.originY, w: b.width, h: b.height };
      });
      this.lastResultAt = now;
      this._fpsCount++;
      if (t - this._fpsT > 1000) { this.fps = this._fpsCount * 1000 / (t - this._fpsT); this._fpsCount = 0; this._fpsT = t; }
      this.failures = 0;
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

/** Ordnet Erkennungen über die Zeit stabilen IDs zu und glättet die Boxen. */
export class Tracker {
  constructor() { this.tracks = []; this.nextId = 1; }

  /** createMin(cls): Mindest-Sicherheit für NEUE Ziele; bestehende werden auch mit schwächeren Werten weitergeführt */
  update(dets, now, createMin) {
    const free = new Set(this.tracks);
    for (const d of [...dets].sort((a, b) => b.score - a.score)) {
      let best = null, bestScore = 0;
      for (const t of free) {
        if (t.cls !== d.cls) continue;
        const s = iou(t.box, d);
        const cd = Math.hypot((t.box.x + t.box.w / 2) - (d.x + d.w / 2), (t.box.y + t.box.h / 2) - (d.y + d.h / 2));
        const near = cd < Math.max(d.w, d.h) * 0.6 ? 0.2 : 0;
        if (s + near > bestScore && (s > 0.1 || near)) { best = t; bestScore = s + near; }
      }
      if (best) {
        free.delete(best);
        const a = 0.55;
        for (const k of ['x', 'y', 'w', 'h']) best.box[k] = best.box[k] * (1 - a) + d[k] * a;
        best.score = d.score; best.last = now; best.hits++;
      } else if (!createMin || d.score >= createMin(d.cls)) {
        this.tracks.push({ id: this.nextId++, cls: d.cls, box: { x: d.x, y: d.y, w: d.w, h: d.h }, score: d.score, first: now, last: now, hits: 1, hist: [] });
      }
    }
    this.tracks = this.tracks.filter(t => now - t.last < 2000);
  }

  visible(now, maxAge = 600) { return this.tracks.filter(t => now - t.last < maxAge && t.hits >= 2); }
  get(id) { return this.tracks.find(t => t.id === id); }
}

/** Bestimmt die Tierart in einem Bildausschnitt (ImageNet, 1000 Klassen). Keine Gesichtserkennung. */
export class SpeciesClassifier {
  constructor() { this.cls = null; this.status = 'AUS'; this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = 224; }
  async init(fileset, vision) {
    if (this.status === 'LÄDT' || this.cls) return;
    this.status = 'LÄDT';
    for (const delegate of ['CPU']) for (const m of CLASSIFIER) {
      try {
        this.cls = await vision.ImageClassifier.createFromOptions(fileset, { baseOptions: { modelAssetPath: m, delegate }, maxResults: 5, runningMode: 'IMAGE' });
        this.status = 'AKTIV'; return;
      } catch (e) { this.err = String(e && e.message || e).slice(0, 80); }
    }
    this.status = 'FEHLER';
  }
  /** box in Video-Pixeln → {species, score, raw} oder null */
  classify(video, box) {
    if (!this.cls) return null;
    const c = this.canvas.getContext('2d');
    const side = Math.max(box.w, box.h) * 1.1, cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    c.fillStyle = '#000'; c.fillRect(0, 0, 224, 224);
    c.drawImage(video, cx - side / 2, cy - side / 2, side, side, 0, 0, 224, 224);
    try {
      const r = this.cls.classify(this.canvas);
      const cats = (r.classifications && r.classifications[0] && r.classifications[0].categories) || [];
      for (const k of cats) {
        const sp = speciesFromImagenet(k.categoryName, k.index);
        if (sp && k.score > 0.12) return { species: sp, score: k.score, raw: k.categoryName };
      }
      return { species: null, score: 0, raw: cats[0] ? cats[0].categoryName : '' };
    } catch (e) { return null; }
  }
}
