// TacVisor – Fokus-Agent
// Hält das Kamerabild dauerhaft scharf. Arbeitet still im Hintergrund:
//   1. Dauer-Autofokus der Kamera läuft immer.
//   2. Wird das Bild unscharf (oder nach Zoom), startet er den Autofokus neu.
//   3. Hilft das nicht, oder beim Antippen, fährt er die Linse selbst durch den Fokusbereich,
//      misst an jeder Stelle die Schärfe und nimmt die beste – nie eine schlechtere als vorher.
//
// Hinweis zu Android (Chromium, VideoCaptureCamera2): `focusMode: 'single-shot'` löst im Live-Bild
// keinen Fokuslauf aus, und der Fokuspunkt wird in getSettings() nie zurückgemeldet. Sicher neu
// starten lässt sich der Autofokus nur durch kurzes Umschalten auf manuell und zurück. Beim
// Umschalten muss focusDistance immer mitgegeben werden, sonst springt die Linse.

const SETTLE = 180;        // ms, bis Linse und Bildstrom nach einem Schritt ruhig sind
const STEPS = 8;           // Raster des Suchlaufs
const BACKOFF = [900, 1500, 4000, 10000, 20000, 40000];   // Pausen zwischen Versuchen, wenn es unscharf bleibt

const has = (caps, k, v) => !!(caps && caps[k] && caps[k].includes(v));
const clamp = (v) => Math.min(0.98, Math.max(0.02, v));

export class FocusAgent {
  /**
   * @param io.track   () => MediaStreamTrack | null
   * @param io.caps    () => Fähigkeiten der Kamera
   * @param io.sharp   Sharpness
   * @param io.busy    () => true, solange kein Suchlauf stören darf (Videoaufnahme)
   */
  constructor(io) {
    this.io = io;
    this.run = 0;            // laufende Aktion; eine neue bricht die alte ab
    this.active = false;     // Autofokus-Neustart oder Suchlauf läuft
    this.hold = null;        // von Hand gefundene Linsenstellung { d, value }
    this.tries = 0; this.nextAt = 0;
    this.stats = { kicks: 0, sweeps: 0 };
  }

  get canSweep() {
    const c = this.io.caps(), f = c && c.focusDistance;
    return has(c, 'focusMode', 'manual') && !!f && f.min > 0 && f.max > f.min;
  }

  async _apply(o) {
    const t = this.io.track();
    if (!t) return false;
    try { await t.applyConstraints({ advanced: [o] }); return true; } catch (e) { return false; }
  }
  _auto(x, y) {
    const c = this.io.caps(), o = { pointsOfInterest: [{ x: clamp(x), y: clamp(y) }] };
    if (has(c, 'focusMode', 'continuous')) o.focusMode = 'continuous';
    if (has(c, 'exposureMode', 'continuous')) o.exposureMode = 'continuous';
    return this._apply(o);
  }
  _lens(d) { return this._apply({ focusMode: 'manual', focusDistance: d }); }

  /** Dauer-Autofokus auf einen Bildpunkt richten, ohne ihn neu zu starten (0..1). */
  async point(x, y) {
    if (this.active || this.hold) return false;
    this.io.sharp.aim(x, y);
    return this._auto(x, y);
  }

  /** Neue Kamera oder neue Auflösung: alles auf Anfang. */
  reset() { this.run++; this.active = false; this.hold = null; this.tries = 0; this.nextAt = 0; this.io.sharp.reset(); this.io.sharp.point = { x: 0.5, y: 0.5 }; }

  /** Autofokus neu starten; mit `fine` danach selbst die schärfste Linsenstellung suchen. */
  async refocus({ x, y, fine = false } = {}) {
    const id = ++this.run, sh = this.io.sharp;
    const p = { x: x == null ? sh.point.x : x, y: y == null ? sh.point.y : y };
    this.active = true; this.hold = null;
    sh.aim(p.x, p.y);
    try {
      this.stats.kicks++;
      const c = this.io.caps();
      if (this.canSweep) { await this._lens(c.focusDistance.max); await this._wait(120); }
      else if (has(c, 'focusMode', 'single-shot')) { await this._apply({ focusMode: 'single-shot', pointsOfInterest: [{ x: clamp(p.x), y: clamp(p.y) }] }); await this._wait(700); }
      if (id !== this.run) return false;
      await this._auto(p.x, p.y);
      await this._wait(800);
      if (id !== this.run) return false;
      if (fine && this.canSweep && !this.io.busy()) await this._sweep(id, p);
      return id === this.run;
    } finally { if (id === this.run) { this.active = false; this.nextAt = performance.now() + BACKOFF[Math.min(this.tries, BACKOFF.length - 1)]; } }
  }

  // Kontrast-Suchlauf: grobes Raster über den ganzen Bereich, dann dreimal feiner um die beste Stelle.
  // Gerechnet wird in Dioptrien (1/m), denn darin sind die Schritte optisch gleich gross.
  async _sweep(id, p) {
    const sh = this.io.sharp, f = this.io.caps().focusDistance;
    const lo = 1 / f.max, hi = 1 / f.min;
    const auto = await this._sample(id, 2);        // Ergebnis des Kamera-Autofokus als Messlatte
    if (auto == null) return;
    this.stats.sweeps++;
    let best = { d: null, v: -1 }, falling = 0;
    const probe = async (dpt) => {
      const d = Math.min(f.max, Math.max(f.min, 1 / dpt));
      if (!await this._lens(d)) return false;
      await this._wait(SETTLE);
      const v = await this._sample(id, 1);
      if (v == null) return false;
      falling = v < best.v * 0.5 ? falling + 1 : 0;
      if (v > best.v) best = { d, v, dpt };
      return true;
    };
    let ok = true, step = (hi - lo) / (STEPS - 1);
    for (let i = 0; ok && i < STEPS && falling < 2; i++) ok = await probe(lo + i * step);
    for (let n = 0; ok && n < 3; n++) {
      step /= 2.5;
      const c = best.dpt;
      for (const s of [-1, 1]) if (ok && c + s * step >= lo && c + s * step <= hi) ok = await probe(c + s * step);
    }
    if (id !== this.run) return;
    if (ok && best.v > auto * 1.08) {
      await this._lens(best.d);
      await this._wait(SETTLE);
      if (id !== this.run) return;
      sh.ref = 0;
      this.hold = { d: best.d, value: best.v };
    } else await this._auto(p.x, p.y);          // Autofokus war gleich gut oder das Handy wurde bewegt
  }

  // Mittel aus `count` frischen Messungen; null, wenn abgebrochen, bewegt oder keine Messung kommt
  async _sample(id, count) {
    const sh = this.io.sharp, t0 = performance.now();
    let last = sh.lastAt, sum = 0, n = 0;
    while (n < count) {
      await this._wait(30);
      if (id !== this.run || !this.io.track() || this.io.busy() || performance.now() - t0 > 1500) return null;
      if (sh.moving) return null;
      if (sh.lastAt === last) continue;
      last = sh.lastAt;
      if (sh.state === 'DUNKEL') return null;
      sum += sh.value; n++;
    }
    return sum / n;
  }
  _wait(ms) { return new Promise(r => setTimeout(r, ms)); }

  /** Während eines Schwenks aufrufen: Linse in Ruhe lassen, Dauer-Autofokus arbeiten lassen. */
  pause(now) {
    if (this.hold) { this.hold = null; this._auto(this.io.sharp.point.x, this.io.sharp.point.y); }
    this.nextAt = Math.max(this.nextAt, now + 900);
  }

  /** Nach jeder Messung aufrufen. Liefert true, wenn der Agent gerade eingreift. */
  tick(now) {
    const sh = this.io.sharp;
    if (this.active) return false;
    if (sh.state === 'SCHARF') this.tries = 0;
    // Gehaltene Linsenstellung passt nicht mehr (Handy oder Motiv bewegt) → zurück zum Autofokus
    if (this.hold && (sh.state === 'BEWEGUNG' || sh.state === 'UNSCHARF' || sh.value < this.hold.value * 0.5)) {
      this.hold = null;
      this._auto(sh.point.x, sh.point.y);
      this.nextAt = now + 900;
      return false;
    }
    if (!sh.needsFocus || now - sh.blurSince < (sh.state === 'MISST' ? 1000 : 500) || now < this.nextAt) return false;
    if (sh.state === 'MISST' && this.tries >= 2) return false;   // leere Fläche: nicht endlos nachstellen
    this.tries++;
    this.refocus({ fine: this.tries === 3 });   // zweimal Autofokus, dann ein eigener Suchlauf
    return true;
  }
}
