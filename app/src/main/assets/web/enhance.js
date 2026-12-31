// Optik-Verbesserung per GPU (WebGL): zeichnet das Kamerabild neu,
// schärft den Zielbereich stark nach (Unscharf-Maskierung + lokaler Kontrast),
// das übrige Bild leicht, und dunkelt optional den Hintergrund ab, damit das Ziel heraussticht.

const VS = `
attribute vec2 p;
uniform vec4 crop;       // x0, y0, sx, sy (Cover-Ausschnitt in Textur-Koordinaten)
varying vec2 uv;
void main(){
  vec2 t = (p + 1.0) * 0.5;
  uv = crop.xy + vec2(t.x, 1.0 - t.y) * crop.zw;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FS = `
// highp: mediump hat auf vielen Handys nur 10 Bit und kann die Pixel eines UHD-Bilds nicht einzeln treffen
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D tex;
uniform vec2 px;         // Abtastschritt (an Bildschirmauflösung angepasst)
uniform vec4 rois[4];    // Zielboxen in Textur-Koordinaten (x0,y0,x1,y1)
uniform float nroi;      // Anzahl Zielboxen
uniform float sharpIn;   // Schärfe im Ziel
uniform float sharpOut;  // Schärfe im Rest
uniform float dim;       // Hintergrund abdunkeln 0..1
varying vec2 uv;
void main(){
  vec3 c = texture2D(tex, uv).rgb;
  vec3 n = texture2D(tex, uv + vec2(px.x, 0.0)).rgb + texture2D(tex, uv - vec2(px.x, 0.0)).rgb
         + texture2D(tex, uv + vec2(0.0, px.y)).rgb + texture2D(tex, uv - vec2(0.0, px.y)).rgb;
  vec3 d = texture2D(tex, uv + px).rgb + texture2D(tex, uv - px).rgb
         + texture2D(tex, uv + vec2(px.x, -px.y)).rgb + texture2D(tex, uv + vec2(-px.x, px.y)).rgb;
  vec3 blur = (c * 4.0 + n * 2.0 + d) / 16.0;
  // weiche Maske für die Zielbox
  float e = 0.012;
  float inside = 0.0;
  for (int i = 0; i < 4; i++) {
    if (float(i) < nroi) {
      vec4 r = rois[i];
      float m = smoothstep(r.x - e, r.x + e, uv.x) * (1.0 - smoothstep(r.z - e, r.z + e, uv.x))
              * smoothstep(r.y - e, r.y + e, uv.y) * (1.0 - smoothstep(r.w - e, r.w + e, uv.y));
      inside = max(inside, m);
    }
  }
  float hasRoi = nroi > 0.5 ? 1.0 : 0.0;
  float amt = mix(sharpOut, sharpIn, inside);
  vec3 s = c + (c - blur) * amt;
  // leichte Kontrast-/Helligkeitsanhebung im Ziel
  s = mix(s, (s - 0.5) * 1.12 + 0.53, inside);
  // Hintergrund: abdunkeln + entsättigen
  float l = dot(s, vec3(0.299, 0.587, 0.114));
  vec3 bg = mix(s, vec3(l), dim * 0.6) * (1.0 - dim * 0.45);
  vec3 outc = mix(bg, s, max(inside, 1.0 - hasRoi));
  gl_FragColor = vec4(clamp(outc, 0.0, 1.0), 1.0);
}`;

export class Enhancer {
  constructor(canvas) {
    this.cv = canvas;
    this.ok = false;
    this.lost = false;
    this.error = '';
    this.frames = 0;
    try { this._init(); } catch (e) { this.error = String(e.message || e); this.ok = false; }
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; this.ok = false; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; try { this._init(); } catch (e) { this.ok = false; } });
  }

  _init() {
    const gl = this.cv.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
    if (!gl) throw new Error('WebGL nicht verfügbar');
    this.gl = gl;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    this.pr = pr;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.u = {};
    for (const n of ['crop', 'px', 'rois', 'nroi', 'sharpIn', 'sharpOut', 'dim']) this.u[n] = gl.getUniformLocation(pr, n);
    this.ok = true;
  }

  resize(w, h) {
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
  }

  /** rois: Liste {x,y,w,h} in Video-Pixeln (max. 4). */
  render(video, rois, opt) {
    if (!this.ok || !video.videoWidth) return false;
    const gl = this.gl, vw = video.videoWidth, vh = video.videoHeight, cw = this.cv.width, ch = this.cv.height;
    try {
      gl.viewport(0, 0, cw, ch);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    } catch (e) { this.error = String(e.message || e); return false; }
    // Cover-Ausschnitt wie object-fit: cover
    const sa = cw / ch, va = vw / vh;
    let sx = 1, sy = 1;
    if (va > sa) sx = sa / va; else sy = va / sa;
    gl.uniform4f(this.u.crop, (1 - sx) / 2, (1 - sy) / 2, sx, sy);
    // Abtastschritt: ein Bildschirmpixel (mind. ein Videopixel)
    const vpx = Math.max(1, (vw * sx) / cw), vpy = Math.max(1, (vh * sy) / ch);
    gl.uniform2f(this.u.px, vpx / vw, vpy / vh);
    const list = (rois || []).slice(0, 4), arr = new Float32Array(16);
    list.forEach((r, i) => {
      const px = 0.04 * r.w, py = 0.04 * r.h;
      arr.set([(r.x - px) / vw, (r.y - py) / vh, (r.x + r.w + px) / vw, (r.y + r.h + py) / vh], i * 4);
    });
    gl.uniform4fv(this.u.rois, arr);
    gl.uniform1f(this.u.nroi, list.length);
    const roi = list.length > 0;
    gl.uniform1f(this.u.sharpIn, opt.sharpIn);
    gl.uniform1f(this.u.sharpOut, opt.sharpOut);
    gl.uniform1f(this.u.dim, roi ? opt.dim : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.frames++;
    return true;
  }
}
