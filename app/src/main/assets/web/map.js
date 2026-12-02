// Karten (Leaflet) – Live-Minikarte und Vollbildkarte mit grüner Tönung.
// Kacheln laufen über den Geräte-Cache (offline nutzbar).
/* global L */

export const LAYERS = {
  google_live: { name: 'GOOGLE MAPS LIVE', embed: true, url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg', maxNative: 18, attr: '© swisstopo (offline)', prefetch: true },
  swisstopo: { name: 'SWISSTOPO KARTE', url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg', maxNative: 18, attr: '© swisstopo', prefetch: true, ch: true },
  swissimage: { name: 'SWISSTOPO LUFTBILD', url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg', maxNative: 19, attr: '© swisstopo SWISSIMAGE', prefetch: true, photo: true, ch: true },
  google_sat: { name: 'GOOGLE SATELLIT', google: { mapType: 'satellite', layerTypes: ['layerRoadmap'] }, maxNative: 20, attr: 'Kartendaten © Google', photo: true },
  google_map: { name: 'GOOGLE KARTE', google: { mapType: 'roadmap' }, maxNative: 20, attr: 'Kartendaten © Google' },
  google_terrain: { name: 'GOOGLE GELÄNDE', google: { mapType: 'terrain', layerTypes: ['layerRoadmap'] }, maxNative: 20, attr: 'Kartendaten © Google' },
  otm: { name: 'OPENTOPOMAP', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', maxNative: 17, attr: '© OpenTopoMap (CC-BY-SA) · © OpenStreetMap', prefetch: false },
  osm: { name: 'OSM', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxNative: 19, attr: '© OpenStreetMap', prefetch: false },
};

const ARROW = '<svg viewBox="0 0 24 24"><path d="M12 1 L21 22 L12 16.5 L3 22 Z" fill="#ff2b2b" stroke="#ffd0d0" stroke-width="1.2"/></svg>';
const pinHtml = (c) => `<svg viewBox="0 0 24 24" style="width:30px;height:30px;color:${c};filter:drop-shadow(0 0 4px ${c})"><path d="M12 23s7.5-8 7.5-14a7.5 7.5 0 0 0-15 0c0 6 7.5 14 7.5 14z" fill="rgba(0,0,0,.6)" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="9" r="3" fill="currentColor"/></svg>`;

export class MapView {
  constructor(el, { interactive = true, zoom = 16, mini = false } = {}) {
    this.ok = typeof L !== 'undefined';
    this.el = el;
    this.mini = mini;
    if (!this.ok) return;
    this.map = L.map(el, {
      zoomControl: false, attributionControl: !mini, dragging: interactive, touchZoom: interactive,
      scrollWheelZoom: interactive, doubleClickZoom: interactive, boxZoom: false, keyboard: false,
      center: [47.3958, 8.7520], zoom, maxZoom: 19, minZoom: 8, zoomSnap: 0.5, fadeAnimation: false,
      zoomAnimation: !mini, markerZoomAnimation: !mini, inertia: interactive,
    });
    if (!mini) this.map.attributionControl.setPrefix(false);
    this.follow = true;
    this.map.on('dragstart', () => { this.follow = false; });
    // Spur seit App-Start (gelb gestrichelt) + gespeicherter Track (orange)
    this.trailLine = L.polyline([], { color: '#ffe14a', weight: mini ? 3 : 3.5, opacity: .95, dashArray: '6 5', interactive: false }).addTo(this.map);
    this.trackGlow = L.polyline([], { color: '#ffb020', weight: 9, opacity: .22, interactive: false }).addTo(this.map);
    this.trackLine = L.polyline([], { color: '#ff9a1a', weight: 3.5, opacity: .95, interactive: false }).addTo(this.map);
    this.pts = L.layerGroup().addTo(this.map);
    this.accCircle = L.circle([47.3958, 8.7520], { radius: 10, color: '#3dff6e', weight: 1.5, opacity: .8, fillColor: '#3dff6e', fillOpacity: .12, interactive: false }).addTo(this.map);
    this.me = L.marker([47.3958, 8.7520], {
      icon: L.divIcon({ className: '', html: `<div class="me-arrow">${ARROW}</div>`, iconSize: [34, 34], iconAnchor: [17, 17] }),
      interactive: false, zIndexOffset: 1000,
    }).addTo(this.map);
    this.target = null;
    this.wpLine = L.polyline([], { color: '#ffffff', weight: 2, opacity: .7, dashArray: '2 6', interactive: false }).addTo(this.map);
    this.hasPos = false;
    this.rotation = 0;
    this.tileErr = 0; this.tileOk = 0;
  }

  /** opt.url: fertige Kachel-URL (Google-Sitzung), opt.tint: grüne Einfärbung */
  setLayer(key, opt = {}) {
    if (!this.ok) return;
    const d = LAYERS[key] || LAYERS.swisstopo;
    if (this.layer) this.map.removeLayer(this.layer);
    this.layerKey = key; this.tileErr = 0; this.tileOk = 0; this.layerSince = Date.now();
    this.el.classList.toggle('tv-tint', opt.tint !== false && !d.photo);
    this.el.classList.toggle('tv-tint-photo', opt.tint !== false && !!d.photo);
    this.layer = L.tileLayer(opt.url || d.url, { maxNativeZoom: d.maxNative, maxZoom: 20, attribution: d.attr, keepBuffer: this.mini ? 3 : 2, updateWhenIdle: false });
    this.layer.on('tileerror', () => { this.tileErr++; });
    this.layer.on('tileload', () => { this.tileOk++; });
    this.layer.addTo(this.map);
    this.layer.bringToBack();
  }

  /** Position + Blickrichtung. rotate=true: Karte dreht mit (Blickrichtung oben). */
  update(lat, lon, heading, acc, rotate) {
    if (!this.ok || lat == null) return;
    this.me.setLatLng([lat, lon]);
    this.accCircle.setLatLng([lat, lon]);
    this.accCircle.setRadius(Math.max(1, acc || 0));
    const el = this.me.getElement();
    if (el) { const a = el.querySelector('.me-arrow'); if (a) a.style.transform = `rotate(${heading || 0}deg)`; }
    if (this.mini) {
      const r = rotate ? -(heading || 0) : 0;
      if (Math.abs(r - this.rotation) > 0.3) { this.rotation = r; this.el.style.transform = `rotate(${r}deg)`; }
    }
    if (!this.hasPos) { this.map.setView([lat, lon], this.map.getZoom(), { animate: false }); this.hasPos = true; }
    else if (this.follow) this.map.panTo([lat, lon], { animate: false });
  }

  setTrail(points) { if (this.ok) this.trailLine.setLatLngs(points); }

  setTrack(points) {
    if (!this.ok) return;
    const ll = points.map(p => [p[0], p[1]]);
    this.trackLine.setLatLngs(ll);
    this.trackGlow.setLatLngs(ll);
  }

  setPoints(list, activeId) {
    if (!this.ok) return;
    this.pts.clearLayers();
    for (const p of list) {
      const c = p.type === 'marker' ? '#ff4040' : (p.id === activeId ? '#ffffff' : '#3dff6e');
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: this.mini ? 'mini-pin' : '', html: pinHtml(c), iconSize: [30, 30], iconAnchor: [15, 29] }), interactive: false })
        .addTo(this.pts);
    }
  }

  setNavLine(from, to) {
    if (!this.ok) return;
    this.wpLine.setLatLngs(from && to ? [from, to] : []);
  }

  /** alle Kontakte (Personen rot, Tiere orange, Fahrzeuge blau) */
  setContacts(list) {
    if (!this.ok) return;
    if (!this.cg) this.cg = L.layerGroup().addTo(this.map);
    this.cg.clearLayers();
    const col = { P: '#ff2b2b', T: '#ffa22b', F: '#3ad7ff' };
    for (const c of list) {
      L.circleMarker([c.lat, c.lon], { radius: this.mini ? 5 : 7, color: col[c.g] || '#fff', weight: 2, fillOpacity: .55, interactive: false }).addTo(this.cg);
      if (!this.mini) L.marker([c.lat, c.lon], { icon: L.divIcon({ className: 'ctag', html: c.tag, iconSize: [30, 14], iconAnchor: [-6, 18] }), interactive: false }).addTo(this.cg);
    }
  }

  setTarget(lat, lon) {
    if (!this.ok) return;
    if (lat == null) { if (this.target) { this.map.removeLayer(this.target); this.target = null; } return; }
    if (!this.target) this.target = L.circleMarker([lat, lon], { radius: 7, color: '#ff2b2b', weight: 2, fillOpacity: .45, interactive: false }).addTo(this.map);
    else this.target.setLatLng([lat, lon]);
  }

  bounds() { return this.ok ? this.map.getBounds() : null; }
  zoom(d) { if (this.ok) this.map.setZoom(this.map.getZoom() + d, { animate: false }); }
  center() { this.follow = true; if (this.ok && this.hasPos) this.map.panTo(this.me.getLatLng()); }
  refresh() { if (this.ok) setTimeout(() => this.map.invalidateSize(), 50); }
}

/** Kachel-URLs für ein Gebiet um lat/lon (für Offline-Speicherung). */
export function tileUrls(layerKey, lat, lon, radiusM, zMin, zMax) {
  const d = LAYERS[layerKey];
  const out = [];
  const t = (la, lo, z) => {
    const n = 2 ** z, r = la * Math.PI / 180;
    return [Math.floor((lo + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)];
  };
  const dLat = radiusM / 110540, dLon = radiusM / (111320 * Math.cos(lat * Math.PI / 180));
  for (let z = zMin; z <= zMax; z++) {
    const rad = z >= 17 ? Math.min(radiusM, 1500) : radiusM;
    const f = rad / radiusM;
    const [x0, y0] = t(lat + dLat * f, lon - dLon * f, z), [x1, y1] = t(lat - dLat * f, lon + dLon * f, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      out.push(d.url.replace('{s}', 'a').replace('{z}', z).replace('{x}', x).replace('{y}', y));
    }
  }
  return out;
}
