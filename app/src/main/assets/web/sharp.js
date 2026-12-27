// TacVisor – Schärfe-Wächter
// Misst laufend die Bildschärfe (Varianz des Laplace-Filters) im Bildzentrum bzw. am nächsten
// Kontakt und erkennt Kamerabewegung. Der KI-Agent nutzt die Werte, um neu scharfzustellen,
// die Nachschärfung anzupassen und Fotos erst bei scharfem Bild auszulösen.
// Alles läuft auf dem Gerät, es werden keine Bilder gespeichert oder gesendet.

const SW = 256, SH = 192;   // Schärfe-Messfeld (Bildmitte, verkleinert – schnell genug auch auf einfachen Handys)
const MW = 64, MH = 48;     // Gesamtbild für die Bewegungsmessung

export class Sharpness {
  constructor() {
    this.cv = document.createElement('canvas');
    this.cv.width = SW; this.cv.height = SH;
    this.ctx = this.cv.getContext('2d', { willReadFrequently: true });
    this.mv = document.createElement('canvas'); this.mv.width = MW; this.mv.height = MH;
    this.mctx = this.mv.getContext('2d', { willReadFrequently: true });
    this.prev = null;
    this.value = 0;        // aktueller Rohwert
    this.ref = 0;          // Bezugswert: bester Wert der letzten Sekunden (langsam abklingend)
    this.ratio = 1;        // value / ref  (1 = so scharf wie zuletzt möglich)
    this.score = 0;        // 0..100 für die Anzeige
    this.motion = 0;       // Anteil veränderter Bildfläche in % (Kamerabewegung)
    this.state = 'MISST';  // SCHARF | WEICH | UNSCHARF | BEWEGUNG | DUNKEL | MISST
    this.blurSince = 0;
    this.lastAt = 0;
    this.ok = !!this.ctx;
  }

  // Gemessen wird immer derselbe Ausschnitt (mittlere 40 % des Bildes), damit die Werte
  // vergleichbar bleiben; dort liegt auch der Dauer-Autofokus der Kamera.
  measure(video, roi, now) {
    if (!this.ok || !video.videoWidth || now - this.lastAt < 220) return false;
    this.lastAt = now;
    const vw = video.videoWidth, vh = video.videoHeight;
    let sx, sy, sw, sh;
    sw = vw * 0.4; sh = vh * 0.4; sx = vw * 0.3; sy = vh * 0.3;
    let img, mimg;
    try {
      this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, SW, SH);
      img = this.ctx.getImageData(0, 0, SW, SH).data;
      this.mctx.drawImage(video, 0, 0, vw, vh, 0, 0, MW, MH);
      mimg = this.mctx.getImageData(0, 0, MW, MH).data;
    } catch (e) { return false; }

    // Graustufen
    const n = SW * SH, g = new Float32Array(n);
    let mean = 0;
    for (let i = 0, j = 0; i < n; i++, j += 4) { const v = img[j] * 0.299 + img[j + 1] * 0.587 + img[j + 2] * 0.114; g[i] = v; mean += v; }
    mean /= n;

    // Laplace-Varianz (Kantenenergie)
    let s = 0, s2 = 0, cnt = 0, diff = 0;
    for (let y = 1; y < SH - 1; y++) {
      for (let x = 1; x < SW - 1; x++) {
        const i = y * SW + x;
        const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - SW] - g[i + SW];
        s += l; s2 += l * l; cnt++;
      }
    }
    // Kamerabewegung: Änderung des ganzen (stark verkleinerten) Bildes. Einzelne Personen, die
    // durchs Bild laufen, ändern nur wenig; ein wackelndes Handy ändert fast alles.
    const m = MW * MH, mg = new Float32Array(m);
    for (let i = 0, j = 0; i < m; i++, j += 4) mg[i] = mimg[j] * 0.299 + mimg[j + 1] * 0.587 + mimg[j + 2] * 0.114;
    if (this.prev) { let moved = 0; for (let i = 0; i < m; i++) if (Math.abs(mg[i] - this.prev[i]) > 18) moved++; diff = moved / m * 100; }
    this.prev = mg;
    const v = s2 / cnt - (s / cnt) * (s / cnt);
    // Helligkeit normieren, damit dunkle Szenen nicht als unscharf gelten
    this.value = v / Math.max(20, mean);
    this.motion = this.motion * 0.5 + diff * 0.5;

    // Bezugswert: steigt sofort mit, sinkt langsam (ca. 8 s), passt sich so an Szene und Gerät an
    this.ref = Math.max(this.value, this.ref * 0.975, 0.5);
    this.ratio = Math.min(1, this.value / this.ref);
    this.score = Math.round(this.ratio * 100);

    const prevState = this.state;
    if (mean < 18) this.state = 'DUNKEL';
    else if (this.motion > 35) this.state = 'BEWEGUNG';   // mehr als ~35 % des Bildes verändert
    else if (this.ratio < 0.45) this.state = 'UNSCHARF';
    else if (this.ratio < 0.7) this.state = 'WEICH';
    else this.state = 'SCHARF';
    if (this.state === 'UNSCHARF') { if (prevState !== 'UNSCHARF') this.blurSince = now; }
    else this.blurSince = 0;
    return true;
  }

  // Nachschärfung passend zur gemessenen Schärfe: je weicher das Bild, desto stärker
  boost() {
    const b = 1 - this.ratio;
    return { sharpIn: Math.min(2.8, 1.4 + b * 2.2), sharpOut: Math.min(0.8, 0.3 + b * 0.8) };
  }

  // Neuen Bezug erzwingen (z. B. nach Zoom oder Kamerawechsel)
  reset() { this.ref = 0; this.prev = null; this.blurSince = 0; this.state = 'MISST'; }
}
