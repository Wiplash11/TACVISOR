// Google Maps LIVE – offizielle Google-Einbettung (ohne API-Schlüssel).
// Zwei Rahmen wechseln sich ab (kein Flackern beim Nachführen). Der eigene Pfeil wird
// zwischen den Aktualisierungen pixelgenau aus der GPS-Position nachgeführt.

const ARROW = '<svg viewBox="0 0 24 24" style="width:34px;height:34px;filter:drop-shadow(0 0 4px rgba(255,40,40,.9))"><path d="M12 1 L21 22 L12 16.5 L3 22 Z" fill="#ff2b2b" stroke="#ffd0d0" stroke-width="1.2"/></svg>';

export class GoogleLive {
  /** host: Element, in das die Karte kommt. opt: { zoom, type ('k' Satellit, 'h' Hybrid, 'm' Karte), interactive, reloadM } */
  constructor(host, opt = {}) {
    this.zoom = opt.zoom || 17;
    this.type = opt.type || 'k';
    this.interactive = !!opt.interactive;
    this.reloadM = opt.reloadM || 18;
    this.wrap = document.createElement('div');
    this.wrap.className = 'glive' + (this.interactive ? ' inter' : '');
    this.frames = [0, 1].map(() => {
      const f = document.createElement('iframe');
      f.setAttribute('loading', 'eager');
      f.setAttribute('referrerpolicy', 'no-referrer-when-downgrade');
      f.setAttribute('title', 'Google Maps');
      f.style.opacity = 0;
      this.wrap.appendChild(f);
      return f;
    });
    this.arrow = document.createElement('div');
    this.arrow.className = 'garrow';
    this.arrow.innerHTML = ARROW;
    if (!this.interactive) this.wrap.appendChild(this.arrow);
    host.appendChild(this.wrap);
    this.cur = 0; this.center = null; this.loadedAt = 0; this.pending = 0;
    this.ok = null;          // null = unbekannt, true = lädt/läuft, false = Zeitüberschreitung
    this.failAt = 0; this.visible = false; this.loads = 0;
  }

  url(lat, lon) {
    return `https://maps.google.com/maps?q=${lat.toFixed(6)},${lon.toFixed(6)}&t=${this.type}&z=${this.zoom}&hl=de&ie=UTF8&iwloc=&output=embed`;
  }

  show(on) {
    if (on === this.visible) return;
    this.visible = on;
    this.wrap.style.display = on ? 'block' : 'none';
  }

  load(lat, lon) {
    const nxt = this.frames[1 - this.cur];
    this.pending = Date.now();
    nxt.onload = () => {
      if (!this.pending) return;
      nxt.style.opacity = 1;
      this.frames[this.cur].style.opacity = 0;
      this.cur = 1 - this.cur;
      this.center = { lat, lon };
      this.loadedAt = Date.now();
      this.pending = 0; this.ok = true; this.loads++;
    };
    nxt.src = this.url(lat, lon);
  }

  setZoom(z) { this.zoom = Math.max(10, Math.min(20, z)); this.center = null; }
  recenter() { this.center = null; }

  /** GPS-Position + Blickrichtung. rotate: Karte dreht mit (nur Minikarte). */
  update(lat, lon, heading, rotate) {
    if (!this.visible || lat == null) return;
    const now = Date.now();
    if (this.pending && now - this.pending > 12000) { this.pending = 0; this.ok = false; this.failAt = now; }
    if (this.ok === false && now - this.failAt > 60000) this.ok = null;    // später erneut versuchen
    if (!this.pending && this.ok !== false) {
      const c = this.center;
      const d = c ? Math.hypot((lat - c.lat) * 110540, (lon - c.lon) * 111320 * Math.cos(lat * Math.PI / 180)) : Infinity;
      if (d > this.reloadM || now - this.loadedAt > 180000) this.load(lat, lon);
    }
    if (!this.interactive) {
      const c = this.center || { lat, lon };
      const mpp = 156543.03 * Math.cos(lat * Math.PI / 180) / 2 ** this.zoom;   // Meter pro Pixel
      const dx = (lon - c.lon) * 111320 * Math.cos(lat * Math.PI / 180) / mpp;
      const dy = -(lat - c.lat) * 110540 / mpp;
      this.arrow.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${heading || 0}deg)`;
      const r = rotate ? -(heading || 0) : 0;
      this.wrap.style.transform = `rotate(${r}deg)`;
    }
  }
}
