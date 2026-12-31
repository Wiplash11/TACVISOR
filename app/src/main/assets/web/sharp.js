// TacVisor – Schärfe-Messung
// Misst laufend, wie scharf das Kamerabild wirklich ist. Der Fokus-Agent (focus.js) nutzt die
// Werte, um neu scharfzustellen, die Nachschärfung anzupassen und Fotos erst bei scharfem Bild
// auszulösen. Alles läuft auf dem Gerät, es werden keine Bilder gespeichert oder gesendet.
//
// Zwei Werte pro Messung:
//   edge  – Kantenbreite: Helligkeitssprung über 1 Pixel im Verhältnis zum Sprung über 6 Pixel.
//           Scharfe Kanten springen sofort (> 0,35), unscharfe laufen aus (≈ 0,2). Unabhängig von
//           Motiv und Helligkeit, erkennt Unschärfe also auch direkt nach Start oder Zoom.
//   value – Kantenenergie (Laplace-Varianz): fein genug, um zwei Fokusstellungen zu vergleichen.

const SW = 320, SH = 240;   // Messfeld
const MW = 64, MH = 48;     // Gesamtbild für die Bewegungsmessung
const REF_W = 1920;         // Messfeld entspricht dieser Bildbreite (≈ Handy-Bildschirm)

/** Schärfewerte eines Graustufenbilds (w×h). */
export function analyse(g, w, h) {
  const h1 = new Uint32Array(1024), h6 = new Uint32Array(1024);
  let n1 = 0, n6 = 0, s = 0, s2 = 0, cnt = 0, mean = 0;
  for (let i = 0; i < g.length; i++) mean += g[i];
  mean /= g.length;
  // Quer zur Kante leicht geglättet, damit Bildrauschen nicht als Schärfe zählt
  const sx = (i) => (g[i - w] + 2 * g[i] + g[i + w]);
  const sy = (i) => (g[i - 1] + 2 * g[i] + g[i + 1]);
  for (let y = 1; y < h - 7; y++) {
    for (let x = 1; x < w - 7; x++) {
      const i = y * w + x, a = sx(i), b = sy(i);
      h1[Math.min(1023, Math.abs(sx(i + 1) - a) | 0)]++; h1[Math.min(1023, Math.abs(sy(i + w) - b) | 0)]++; n1 += 2;
      h6[Math.min(1023, Math.abs(sx(i + 6) - a) | 0)]++; h6[Math.min(1023, Math.abs(sy(i + 6 * w) - b) | 0)]++; n6 += 2;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      s += l; s2 += l * l; cnt++;
    }
  }
  const top = (hist, n) => { let left = n * 0.005; for (let i = 1023; i > 0; i--) { left -= hist[i]; if (left <= 0) return i / 4; } return 0; };
  const p1 = top(h1, n1), p6 = top(h6, n6);
  return { edge: p1 / Math.max(1, p6), contrast: p6, mean, value: (s2 / cnt - (s / cnt) ** 2) / Math.max(20, mean) };
}

export class Sharpness {
  constructor() {
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c.getContext('2d', { willReadFrequently: true }); };
    this.ctx = mk(SW, SH);
    this.mctx = mk(MW, MH);
    this.gray = new Float32Array(SW * SH);
    this.prev = null;
    this.point = { x: 0.5, y: 0.5 };   // Messort (0..1), folgt dem Fokuspunkt
    this.mean = 0;
    this.value = 0; this.edge = 0; this.contrast = 0;
    this.ref = 0;          // beste Kantenenergie der letzten Sekunden (langsam abklingend)
    this.score = 0;        // 0..100 für die Anzeige
    this.motion = 0;       // Anteil veränderter Bildfläche in % (Kamerabewegung)
    this.state = 'MISST';  // SCHARF | WEICH | UNSCHARF | BEWEGUNG | DUNKEL | MISST
    this.moving = false;
    this.blurSince = 0;
    this.lastAt = 0;
    this.ok = !!(this.ctx && this.mctx);
  }

  /** Misst höchstens alle `every` ms. Liefert true, wenn neue Werte vorliegen. */
  measure(video, now, every = 220) {
    if (!this.ok || !video.videoWidth || now - this.lastAt < every) return false;
    this.lastAt = now;
    const vw = video.videoWidth, vh = video.videoHeight;
    const k = Math.max(0.5, Math.max(vw, vh) / REF_W);
    const sw = Math.min(vw, SW * k), sh = Math.min(vh, SH * k);
    const sx = Math.max(0, Math.min(vw - sw, this.point.x * vw - sw / 2));
    const sy = Math.max(0, Math.min(vh - sh, this.point.y * vh - sh / 2));
    let img, mimg;
    try {
      this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, SW, SH);
      img = this.ctx.getImageData(0, 0, SW, SH).data;
      this.mctx.drawImage(video, 0, 0, vw, vh, 0, 0, MW, MH);
      mimg = this.mctx.getImageData(0, 0, MW, MH).data;
    } catch (e) { return false; }
    const g = this.gray;
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = img[j] * 0.299 + img[j + 1] * 0.587 + img[j + 2] * 0.114;
    const r = analyse(g, SW, SH);

    // Kamerabewegung: Änderung des ganzen (stark verkleinerten) Bildes. Einzelne Personen, die
    // durchs Bild laufen, ändern nur wenig; ein wackelndes Handy ändert fast alles.
    const m = MW * MH, mg = new Float32Array(m);
    let moved = 0;
    for (let i = 0, j = 0; i < m; i++, j += 4) {
      mg[i] = mimg[j] * 0.299 + mimg[j + 1] * 0.587 + mimg[j + 2] * 0.114;
      if (this.prev && Math.abs(mg[i] - this.prev[i]) > 18) moved++;
    }
    this.prev = mg;
    this.motion = this.motion * 0.5 + moved / m * 50;
    this.moving = this.motion > 35;

    this.mean = r.mean; this.value = r.value; this.edge = r.edge; this.contrast = r.contrast;
    this.ref = Math.max(r.value, this.ref * 0.975, 0.5);
    const drop = r.value / this.ref;          // Einbruch gegenüber zuletzt

    if (r.mean < 18) this.state = 'DUNKEL';
    else if (this.moving) this.state = 'BEWEGUNG';
    else if (r.contrast < 18) this.state = 'MISST';    // kaum Kontrast: leere Fläche oder völlig unscharf
    else if (r.edge < 0.25 || (r.edge < 0.3 && drop < 0.45)) this.state = 'UNSCHARF';
    else if (r.edge < 0.32) this.state = 'WEICH';
    else this.state = 'SCHARF';
    this.score = this.state === 'MISST' ? 50 : Math.round(100 * Math.max(0, Math.min(1, (r.edge - 0.18) / 0.2)));
    if (!this.needsFocus) this.blurSince = 0;
    else if (!this.blurSince) this.blurSince = now;
    return true;
  }

  /** Unscharf, oder so wenig Kontrast, dass das Bild völlig unscharf sein könnte. */
  get needsFocus() { return this.state === 'UNSCHARF' || this.state === 'MISST'; }

  // Nachschärfung passend zur gemessenen Schärfe: je weicher das Bild, desto stärker
  boost() {
    const b = 1 - this.score / 100;
    return { sharpIn: Math.min(2.8, 1.4 + b * 2.2), sharpOut: Math.min(0.8, 0.3 + b * 0.8) };
  }

  /** Messort setzen und Vergleichswert verwerfen (anderer Bildausschnitt = andere Werte). */
  aim(x, y) {
    if (Math.hypot(x - this.point.x, y - this.point.y) < 0.02) return;
    this.point = { x, y }; this.ref = 0; this.blurSince = 0;
  }

  /** Handy wird bewegt: nicht messen (kostet Zeit, und Bewegungsunschärfe sagt nichts über den Fokus). */
  pause() { this.state = 'BEWEGUNG'; this.moving = true; this.blurSince = 0; this.ref = 0; this.prev = null; this.motion = 0; }

  // Neu beginnen (z. B. nach Zoom oder Kamerawechsel)
  reset() { this.ref = 0; this.prev = null; this.motion = 0; this.blurSince = 0; this.state = 'MISST'; }
}
