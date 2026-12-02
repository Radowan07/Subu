/*
 * DRONE SHOW (browser version of drone_show.py)
 *   swarm launches -> vortex -> glowing sphere -> morphs into the portrait,
 *   with fireworks, twinkling stars, a city skyline and a camera sway.
 *
 * Open index.html through a web server (VS Code "Live Server", GitHub Pages, ...).
 * URL options: ?text=NAME&color=warm|photo|white&drones=7000&dark=16&invert=1
 *              &keepbg=1&loop=1&photo=me.jpg&autostart=1&t=SECONDS
 */
'use strict';
(() => {

// ---------------------------------------------------------------------------
// Timeline (seconds)
// ---------------------------------------------------------------------------
const T_LAUNCH = 3.2;          // drones rise from the ground into the swarm
const T_SPHERE_START = 6.6;    // swarm -> sphere
const T_SPHERE_FORMED = 9.6;
const T_FACE_START = 13.6;     // sphere -> portrait
const T_FACE_FORMED = 18.2;
const FIREWORK_START = 7.0;
const LOOP_AFTER = 40;
const CAM_D = 2.3;             // camera distance (perspective strength)
// render resolution cap (keeps it smooth); phones/tablets get a lower one
const IS_TOUCH = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
const MAX_PIXELS = IS_TOUCH ? 650000 : 1100000;

const WARM = [1.0, 0.80, 0.70];
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]].map(r => r.map(v => v / 16));
const PALETTE = [[255, 90, 160], [255, 210, 80], [90, 255, 160], [80, 200, 255],
                 [190, 110, 255], [255, 140, 60], [255, 255, 255]].map(c => c.map(v => v / 255));

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = x => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };

function makeRng(seed) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  r.uniform = (lo, hi) => lo + (hi - lo) * r();
  r.normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0;
    while (u === 0) u = r();
    const m = Math.sqrt(-2 * Math.log(u)), v = 2 * Math.PI * r();
    spare = m * Math.sin(v);
    return m * Math.cos(v);
  };
  return r;
}

function hsv(h, s, v) {
  const h6 = (h % 1) * 6, i = Math.floor(h6) % 6, f = h6 - Math.floor(h6);
  const p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i];
}

function percentile(values, p) {
  if (!values.length) return 0;
  const a = Float32Array.from(values).sort();
  const k = (a.length - 1) * p / 100, f = Math.floor(k), c = Math.min(f + 1, a.length - 1);
  return a[f] + (a[c] - a[f]) * (k - f);
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
const ctx2d = c => c.getContext('2d', { willReadFrequently: true });

function boxBlur(src, dst, w, h, r) {
  const n = 2 * r + 1, tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0;
    for (let k = -r; k <= r; k++) s += src[row + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s / n;
      s += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = s / n;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

// three box blurs ~ a gaussian blur
function gaussBlur(src, w, h, sigma) {
  const r = Math.max(1, Math.round((Math.sqrt(1 + 4 * sigma * sigma) - 1) / 2));
  let a = Float32Array.from(src), b = new Float32Array(w * h);
  for (let k = 0; k < 3; k++) { boxBlur(a, b, w, h, r); [a, b] = [b, a]; }
  return a;
}

// binary morphology on a 0/1 mask: 'max' (dilate), 'min' (erode), 'median'
function morph(m, w, h, k, mode) {
  const r = k >> 1, W1 = w + 1, I = new Int32Array(W1 * (h + 1)), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      I[(y + 1) * W1 + x + 1] = m[y * w + x] + I[y * W1 + x + 1] + I[(y + 1) * W1 + x] - I[y * W1 + x];
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const cnt = I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
      const area = (x1 - x0) * (y1 - y0);
      out[y * w + x] = mode === 'max' ? (cnt > 0 ? 1 : 0) : mode === 'min' ? (cnt === area ? 1 : 0) : (cnt * 2 > area ? 1 : 0);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Photo -> drone positions
// ---------------------------------------------------------------------------

// 1 where the pixel is (probably) the subject. Flood-fills the background from the borders.
function backgroundMask(photo, w, h) {
  const s = Math.min(1, 320 / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * s)), sh = Math.max(1, Math.round(h * s)), n = sw * sh;
  const sc = makeCanvas(sw, sh), sx = ctx2d(sc);
  sx.drawImage(photo, 0, 0, sw, sh);
  const d = sx.getImageData(0, 0, sw, sh).data;
  const ch = [0, 1, 2].map(k => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = d[i * 4 + k];
    return gaussBlur(a, sw, sh, 1.5);
  });
  const filled = new Uint8Array(n), stack = new Int32Array(n);
  const seeds = [];
  for (let k = 0; k <= 8; k++) {
    const fx = Math.floor(k / 8 * (sw - 1)), fy = Math.floor(k / 8 * (sh - 1));
    seeds.push([fx, 0], [fx, sh - 1], [0, fy], [sw - 1, fy]);
  }
  for (const [x0, y0] of seeds) {
    const si = y0 * sw + x0;
    if (filled[si]) continue;
    const r0 = ch[0][si], g0 = ch[1][si], b0 = ch[2][si];
    let top = 0;
    stack[top++] = si;
    filled[si] = 1;
    while (top) {
      const p = stack[--top], x = p % sw, y = (p - x) / sw;
      const nb = [x > 0 ? p - 1 : -1, x < sw - 1 ? p + 1 : -1, y > 0 ? p - sw : -1, y < sh - 1 ? p + sw : -1];
      for (const q of nb) {
        if (q < 0 || filled[q]) continue;
        if (Math.abs(ch[0][q] - r0) + Math.abs(ch[1][q] - g0) + Math.abs(ch[2][q] - b0) <= 48) {
          filled[q] = 1;
          stack[top++] = q;
        }
      }
    }
  }
  let m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = filled[i] ? 0 : 1;
  m = morph(m, sw, sh, 5, 'median');
  m = morph(morph(m, sw, sh, 7, 'max'), sw, sh, 7, 'min');   // close holes
  m = morph(morph(m, sw, sh, 3, 'min'), sw, sh, 3, 'max');   // remove specks

  // scale the mask back up to the photo size (bilinear), threshold at half
  const mc = makeCanvas(sw, sh), mx = ctx2d(mc), mi = mx.createImageData(sw, sh);
  for (let i = 0; i < n; i++) {
    const v = m[i] * 255;
    mi.data[i * 4] = mi.data[i * 4 + 1] = mi.data[i * 4 + 2] = v;
    mi.data[i * 4 + 3] = 255;
  }
  mx.putImageData(mi, 0, 0);
  const bc = makeCanvas(w, h), bx = ctx2d(bc);
  bx.imageSmoothingEnabled = true;
  bx.drawImage(mc, 0, 0, w, h);
  const bd = bx.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = bd[i * 4] > 127 ? 1 : 0;
  return out;
}

function buildPortrait(photo, opts) {
  const W0 = photo.width, H0 = photo.height;
  const src = ctx2d(photo).getImageData(0, 0, W0, H0).data;

  // --- graphic / text card? (mostly one flat light colour, e.g. "Sorry Subu") --
  // Then drones go where the colour differs from that background, not where it is bright.
  const med = [0, 1, 2].map(k => {
    const v = [];
    for (let i = 0; i < W0 * H0; i += 7) v.push(src[i * 4 + k] / 255);
    return percentile(v, 50);
  });
  const distAt = i => Math.hypot(src[i * 4] / 255 - med[0], src[i * 4 + 1] / 255 - med[1], src[i * 4 + 2] / 255 - med[2]);
  let near = 0, cnt = 0;
  for (let i = 0; i < W0 * H0; i += 7) { cnt++; if (distAt(i) < 0.12) near++; }
  const medLum = 0.299 * med[0] + 0.587 * med[1] + 0.114 * med[2];
  const graphic = opts.mode === 'graphic' || (opts.mode !== 'photo' && near / cnt > 0.45 && medLum > 0.55);

  // --- find subject ---------------------------------------------------------
  let mask0 = null;
  if (!opts.keepBg && !graphic) {
    try {
      mask0 = backgroundMask(photo, W0, H0);
      let c = 0;
      for (let i = 0; i < mask0.length; i++) c += mask0[i];
      const frac = c / mask0.length;
      if (frac < 0.08 || frac > 0.97) mask0 = null;
    } catch (e) {
      console.warn('background removal skipped', e);
      mask0 = null;
    }
  }
  let x0 = 0, y0 = 0, x1 = W0, y1 = H0;
  if (mask0) {
    let mnx = W0, mny = H0, mxx = -1, mxy = -1;
    for (let y = 0; y < H0; y++) {
      for (let x = 0; x < W0; x++) {
        if (!mask0[y * W0 + x]) continue;
        if (x < mnx) mnx = x;
        if (x > mxx) mxx = x;
        if (y < mny) mny = y;
        if (y > mxy) mxy = y;
      }
    }
    const pad = Math.floor(0.03 * Math.max(W0, H0));
    x0 = Math.max(0, mnx - pad); y0 = Math.max(0, mny - pad);
    x1 = Math.min(W0, mxx + 1 + pad); y1 = Math.min(H0, mxy + 1 + pad);
  }
  const w = x1 - x0, h = y1 - y0, n = w * h;
  const rgb = new Float32Array(n * 3), lum = new Float32Array(n), mask = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, s = (y + y0) * W0 + x + x0;
      const r = src[s * 4] / 255, g = src[s * 4 + 1] / 255, b = src[s * 4 + 2] / 255;
      rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      if (graphic) {
        mask[i] = 1;
      } else if (mask0) {
        mask[i] = mask0[s];
      } else { // no clean cut-out: soft oval so the photo edges don't show as a rectangle
        const dx = (x - w / 2) / (w / 2), dy = (y - h / 2) / (h / 2);
        mask[i] = dx * dx + dy * dy <= 1 ? 1 : 0;
      }
    }
  }
  const inMask = a => { const o = []; for (let i = 0; i < n; i++) if (mask[i]) o.push(a[i]); return o; };

  // --- tone: stretch + local contrast so eyes / hair strands pop -------------
  const tone = new Float32Array(n);
  let thr;
  if (graphic) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) tone[y * w + x] = clamp01((distAt((y + y0) * W0 + x + x0) - 0.22) / 0.35);
    thr = 0.3;
  } else {
    const lv = inMask(lum), lo = percentile(lv, 2), hi = percentile(lv, 98);
    for (let i = 0; i < n; i++) {
      const v = clamp01((lum[i] - lo) / Math.max(hi - lo, 1e-3));
      tone[i] = opts.invert ? 1 - v : v;
    }
    const blur = gaussBlur(tone, w, h, Math.max(w, h) / 45);
    for (let i = 0; i < n; i++) tone[i] = clamp01(tone[i] + 1.1 * (tone[i] - blur[i]));
    thr = percentile(inMask(tone), opts.darkCut);
  }

  function keepFor(s, collect) {
    const dy = s * 0.8660254, nj = Math.floor(h / dy) + 1, ni = Math.floor(w / s) + 2;
    let count = 0;
    const X = [], Y = [], T = [], C = [];
    for (let j = 0; j < nj; j++) {
      const Yv = j * dy;
      if (Yv >= h - 1) break;
      const yi = Yv | 0, brow = BAYER[j % 4], off = (j % 2) * s * 0.5;
      for (let i = 0; i < ni; i++) {
        const Xv = i * s + off;
        if (Xv >= w - 1) break;
        const p = yi * w + (Xv | 0);
        if (!mask[p]) continue;
        const tv = tone[p];
        if (tv + (brow[i % 4] - 0.5) * 0.35 > thr) {
          count++;
          if (collect) { X.push(Xv); Y.push(Yv); T.push(tv); C.push(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]); }
        }
      }
    }
    return collect ? { X, Y, T, C } : count;
  }

  let loS = 1, hiS = Math.max(w, h);
  for (let k = 0; k < 28; k++) { // lattice spacing that gives ~target drones
    const mid = (loS + hiS) / 2;
    if (keepFor(mid, false) > opts.drones) loS = mid; else hiS = mid;
  }
  const { X, Y, T, C } = keepFor(hiS, true);
  const K = X.length;

  const PH = 1.18; // world height of the portrait (screen width == 1.0)
  const sc = Math.min(PH / h, 0.90 / w);
  const xs = new Float32Array(K), ys = new Float32Array(K);
  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
  for (let i = 0; i < K; i++) {
    xs[i] = (X[i] - w / 2) * sc;
    ys[i] = -(Y[i] - h / 2) * sc;
    mnx = Math.min(mnx, xs[i]); mxx = Math.max(mxx, xs[i]);
    mny = Math.min(mny, ys[i]); mxy = Math.max(mxy, ys[i]);
  }
  let ax = 1e-3, ay = 1e-3;
  for (let i = 0; i < K; i++) {
    xs[i] -= (mxx + mnx) / 2;
    ys[i] -= (mxy + mny) / 2;
    ys[i] += 0.03;
    ax = Math.max(ax, Math.abs(xs[i]));
    ay = Math.max(ay, Math.abs(ys[i]));
  }
  const pts = new Float32Array(K * 3), col = new Float32Array(K * 3), bri = new Float32Array(K);
  for (let i = 0; i < K; i++) {
    // gentle 3-D relief: head bulges toward the camera, bright = slightly nearer
    const rx = xs[i] / ax, ry = ys[i] / ay;
    pts[i * 3] = xs[i];
    pts[i * 3 + 1] = ys[i];
    const bulge = graphic ? 0.05 : 0.11;
    pts[i * 3 + 2] = -(bulge * Math.sqrt(clamp01(1 - 0.55 * rx * rx - 0.35 * ry * ry)) + 0.035 * T[i]);
    let c;
    if (graphic) { // keep the picture's own colours, made bright enough to glow
      const r = C[i * 3], g = C[i * 3 + 1], b = C[i * 3 + 2], m = Math.max(r, g, b, 0.35);
      c = [0.8 * r / m + 0.2 * WARM[0], 0.8 * g / m + 0.2 * WARM[1], 0.8 * b / m + 0.2 * WARM[2]];
    } else if (opts.color === 'photo') {
      const r = C[i * 3], g = C[i * 3 + 1], b = C[i * 3 + 2], m = Math.max(r, g, b, 0.35);
      c = [0.65 * r / m + 0.35 * WARM[0], 0.65 * g / m + 0.35 * WARM[1], 0.65 * b / m + 0.35 * WARM[2]];
    } else if (opts.color === 'white') {
      c = [1.0, 0.97, 0.92];
    } else {
      c = WARM;
    }
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    bri[i] = graphic ? 0.75 + 0.25 * clamp01(T[i]) : 0.45 + 0.55 * clamp01(T[i]);
  }
  return { pts, col, bri, spacing: hiS * sc };
}

function textPoints(text, spacing, yCenter, maxW = 0.86, height = 0.085) {
  const CW = 3000, CH = 360, c = makeCanvas(CW, CH), g = ctx2d(c);
  g.fillStyle = '#fff';
  g.font = 'bold 200px "Segoe UI", Arial, Helvetica, "Nirmala UI", sans-serif';
  g.textBaseline = 'top';
  g.fillText(text, 20, 20);
  const d = g.getImageData(0, 0, CW, CH).data;
  let x0 = CW, y0 = CH, x1 = -1, y1 = -1;
  for (let y = 0; y < CH; y++) {
    for (let x = 0; x < CW; x++) {
      if (d[(y * CW + x) * 4] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return [];
  const w = x1 - x0 + 1, h = y1 - y0 + 1, sc = Math.min(height / h, maxW / w), s = spacing / sc;
  const dy = s * 0.8660254, out = [];
  for (let j = 0; j * dy < h - 1; j++) {
    const Y = j * dy;
    for (let i = 0; ; i++) {
      const X = i * s + (j % 2) * s * 0.5;
      if (X >= w - 1) break;
      if (d[(((Y | 0) + y0) * CW + (X | 0) + x0) * 4] > 127)
        out.push([(X - w / 2) * sc, -(Y - h / 2) * sc + yCenter, -0.02]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Drawing into RGB buffers (Uint8Array, 3 bytes per pixel)
// ---------------------------------------------------------------------------
function stampMax(buf, o, r, g, b, offs) {
  if (offs.length) {
    const dr = r >> 1, dg = g >> 1, db = b >> 1;
    for (let k = 0; k < offs.length; k++) {
      const q = o + offs[k];
      if (buf[q] < dr) buf[q] = dr;
      if (buf[q + 1] < dg) buf[q + 1] = dg;
      if (buf[q + 2] < db) buf[q + 2] = db;
    }
  }
  if (buf[o] < r) buf[o] = r;
  if (buf[o + 1] < g) buf[o + 1] = g;
  if (buf[o + 2] < b) buf[o + 2] = b;
}

// ---------------------------------------------------------------------------
// Fireworks
// ---------------------------------------------------------------------------
class Fireworks {
  constructor(rng) {
    this.rng = rng;
    this.W = this.H = this.U = 1;
    this.reset();
  }

  reset() {
    this.parts = [];
    this.nextT = FIREWORK_START;
  }

  burst(cx, cy) {
    const r = this.rng, U = this.U, P = this.parts;
    const kind = ['peony', 'ring', 'willow', 'peony'][Math.floor(r() * 4)];
    const col = PALETTE[Math.floor(r() * PALETTE.length)];
    const s0 = U * r.uniform(0.17, 0.26);
    if (kind === 'ring') {
      const n = 110, tilt = r.uniform(0.35, 1.0);
      for (let k = 0; k < n; k++) {
        const a = 2 * Math.PI * k / n;
        P.push({ x: cx, y: cy, vx: Math.cos(a) * s0, vy: Math.sin(a) * s0 * tilt, life: 1.5, max: 1.5, g: U * 0.05, c: col });
      }
    } else if (kind === 'willow') {
      for (let k = 0; k < 170; k++) {
        const a = r() * 2 * Math.PI, sp = s0 * r.uniform(0.3, 1.0), life = r.uniform(2.2, 3.4);
        P.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life, max: life, g: U * 0.16, c: [1.0, 0.78, 0.35] });
      }
    } else {
      for (let k = 0; k < 230; k++) {
        const a = r() * 2 * Math.PI, sp = s0 * r.uniform(0.82, 1.0), life = r.uniform(1.4, 2.1);
        P.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life, max: life, g: U * 0.07,
                 c: r() < 0.25 ? [1, 1, 1] : col });
      }
    }
  }

  update(t, dt) {
    const r = this.rng;
    while (t >= this.nextT) {
      const A = this.avoid;
      let fx = 0.5, fy = 0.1;
      for (let tries = 0; tries < 14; tries++) {
        const zone = r();
        fx = zone < 0.38 ? r.uniform(0.08, 0.30) : zone < 0.76 ? r.uniform(0.70, 0.92) : r.uniform(0.30, 0.70);
        fy = (fx > 0.30 && fx < 0.70) ? r.uniform(0.07, 0.20) : r.uniform(0.08, 0.42);
        if (tries > 5) fy = r.uniform(0.03, 0.90); // small screens: look anywhere free
        const px = fx * this.W, py = fy * this.H;
        if (!A || px < A.x0 || px > A.x1 || py < A.y0 || py > A.y1) break;
      }
      this.burst(fx * this.W, fy * this.H);
      this.nextT += t < T_FACE_FORMED ? r.uniform(0.7, 1.7) : r.uniform(0.9, 1.9);
    }
    if (dt > 0 && this.parts.length) {
      const damp = Math.exp(-1.7 * dt);
      for (const p of this.parts) {
        p.vx *= damp;
        p.vy = p.vy * damp + p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
      }
      this.parts = this.parts.filter(p => p.life > 0);
    }
  }

  draw(buf, W, H, offs) {
    const r = this.rng;
    for (const p of this.parts) {
      const ix = p.x | 0, iy = p.y | 0;
      if (ix <= 1 || ix >= W - 2 || iy <= 1 || iy >= H - 2) continue;
      const f = Math.pow(clamp01(p.life / p.max), 0.6) * (0.75 + 0.25 * r()) * 255; // sparkle
      stampMax(buf, (iy * W + ix) * 3, Math.min(255, p.c[0] * f) | 0, Math.min(255, p.c[1] * f) | 0,
               Math.min(255, p.c[2] * f) | 0, offs);
    }
  }
}

// ---------------------------------------------------------------------------
// The show
// ---------------------------------------------------------------------------
class Show {
  constructor(portrait, opts) {
    this.opts = opts;
    const rng = makeRng(opts.seed);

    let { pts, col, bri } = portrait;
    if (opts.text) {
      let ymin = Infinity;
      for (let i = 1; i < pts.length; i += 3) ymin = Math.min(ymin, pts[i]);
      const tp = textPoints(opts.text, portrait.spacing, ymin - 0.075);
      if (tp.length) {
        const K = bri.length, M = tp.length;
        const p2 = new Float32Array((K + M) * 3), c2 = new Float32Array((K + M) * 3), b2 = new Float32Array(K + M);
        p2.set(pts); c2.set(col); b2.set(bri);
        tp.forEach((q, j) => {
          p2.set(q, (K + j) * 3);
          c2.set([0.85, 0.75, 1.0], (K + j) * 3);
          b2[K + j] = 0.95;
        });
        pts = p2; col = c2; bri = b2;
      }
    }
    const N = bri.length;
    this.N = N;

    // --- order drones so the sphere -> portrait morph looks coherent ----------
    const nb = Math.max(20, Math.floor(Math.sqrt(N) * 0.8));
    let ymin = Infinity, ymax = -Infinity;
    for (let i = 0; i < N; i++) { ymin = Math.min(ymin, pts[i * 3 + 1]); ymax = Math.max(ymax, pts[i * 3 + 1]); }
    const ptp = ymax - ymin;
    const band = new Int32Array(N);
    for (let i = 0; i < N; i++) band[i] = Math.floor((ymax - pts[i * 3 + 1]) / (ptp + 1e-6) * (nb - 1e-3));
    const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => band[a] - band[b] || pts[a * 3] - pts[b * 3]);
    this.face = new Float32Array(N * 3);
    this.faceCol = new Float32Array(N * 3);
    this.faceBri = new Float32Array(N);
    order.forEach((o, i) => {
      for (let k = 0; k < 3; k++) {
        this.face[i * 3 + k] = pts[o * 3 + k];
        this.faceCol[i * 3 + k] = col[o * 3 + k];
      }
      this.faceBri[i] = bri[o];
    });
    // size of the final picture (used to fit it to any screen)
    let bx0 = Infinity, bx1 = -Infinity;
    for (let i = 0; i < N; i++) { bx0 = Math.min(bx0, pts[i * 3]); bx1 = Math.max(bx1, pts[i * 3]); }
    this.box = { x0: bx0, x1: bx1, y0: ymin, y1: ymax };

    const sph = [], sband = new Int32Array(N), az = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const ii = i + 0.5, phi = Math.acos(1 - 2 * ii / N), th = Math.PI * (1 + Math.sqrt(5)) * ii;
      const p = [Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)];
      sph.push(p);
      sband[i] = Math.floor((1 - p[1]) / 2 * (nb - 1e-3));
      az[i] = Math.atan2(p[0], p[2]);
    }
    const sorder = Array.from({ length: N }, (_, i) => i).sort((a, b) => sband[a] - sband[b] || az[a] - az[b]);
    this.sph = new Float32Array(N * 3);
    sorder.forEach((o, i) => this.sph.set(sph[o], i * 3));

    // --- other formations ---------------------------------------------------
    this.ground = new Float32Array(N * 3);
    this.vR = new Float32Array(N);
    this.vTh = new Float32Array(N);
    this.vY = new Float32Array(N);
    this.phase = new Float32Array(N);
    this.delayLaunch = new Float32Array(N);
    this.delaySphere = new Float32Array(N);
    this.delayFace = new Float32Array(N);
    this.arcLaunch = new Float32Array(N * 3);
    this.arcSphere = new Float32Array(N * 3);
    this.arcFace = new Float32Array(N * 3);
    this.swarmCol = new Float32Array(N * 3);
    let fymin = Infinity, fymax = -Infinity;
    for (let i = 0; i < N; i++) { fymin = Math.min(fymin, this.face[i * 3 + 1]); fymax = Math.max(fymax, this.face[i * 3 + 1]); }
    for (let i = 0; i < N; i++) {
      this.ground[i * 3] = rng.uniform(-0.5, 0.5);
      this.ground[i * 3 + 1] = rng.uniform(0, 0.02); // + ground level, set in setSize()
      this.ground[i * 3 + 2] = rng.uniform(-0.25, 0.5);
      let dx = rng.normal(), dy = rng.normal(), dz = rng.normal();
      const len = Math.hypot(dx, dy, dz) || 1, mag = Math.cbrt(rng()) / len;
      dx *= mag * 0.52; dy *= mag * 0.50; dz *= mag * 0.36;
      this.vR[i] = Math.hypot(dx, dz);
      this.vTh[i] = Math.atan2(dz, dx);
      this.vY[i] = dy;
      this.phase[i] = rng() * 2 * Math.PI;
      this.delayLaunch[i] = rng();
      this.delaySphere[i] = rng();
      const ynorm = (fymax - this.face[i * 3 + 1]) / (fymax - fymin + 1e-6);
      this.delayFace[i] = 0.72 * ynorm + 0.28 * rng();
      for (let k = 0; k < 3; k++) {
        this.arcLaunch[i * 3 + k] = rng.normal() * 0.05;
        this.arcSphere[i * 3 + k] = rng.normal() * 0.18;
        this.arcFace[i * 3 + k] = rng.normal() * 0.22;
      }
      const c = rng() < 0.4 ? [0.80, 0.90, 1.0] : hsv(rng(), 0.38, 1.0);
      this.swarmCol.set(c, i * 3);
    }
    this.P = new Float32Array(N * 3);
    this.fw = new Fireworks(makeRng(opts.seed + 1));
    this.ptr = { x: 0, y: 0, active: false };
    this.hs = 0;            // how strong the hover wave is right now (eases in/out)
    this.ripples = [];
    this.lastRip = 0;
    this.lastWall = performance.now() / 1000;
    this.lutD = new Uint8Array(256);
    this.lutF = new Uint8Array(256);
    for (let v = 0; v < 256; v++) { this.lutD[v] = (v * 0.70) | 0; this.lutF[v] = (v * 0.90) | 0; }
  }

  // ---- size-dependent things (buffers, sky, skyline, stars) -----------------
  setSize(W, H) {
    this.W = W;
    this.H = H;
    // world unit in pixels: the finished picture fills ~92% of the width or ~80% of the height
    const b = this.box;
    const bw = Math.max(b.x1 - b.x0, 0.75), bh = Math.max(b.y1 - b.y0, 0.75);
    this.U = Math.min(W * 0.92 / bw, H * 0.80 / bh);
    const U = this.U;
    // launch pad just above the bottom of the screen, whatever its shape
    const groundY = -(H * 0.97 - H * 0.47) / U;
    if (this.groundJit === undefined) this.groundJit = this.ground.filter((_, i) => i % 3 === 1);
    for (let i = 0; i < this.N; i++) this.ground[i * 3 + 1] = groundY + this.groundJit[i];
    // keep fireworks out of the picture's area
    const m = 0.1 * U;
    this.fw.avoid = { x0: W * 0.5 + b.x0 * U - m, x1: W * 0.5 + b.x1 * U + m,
                      y0: H * 0.47 - b.y1 * U - m, y1: H * 0.47 - b.y0 * U + m };
    const rad = Math.max(1, Math.round(this.U / 720 * 1.1));
    this.rad = rad;
    this.offs = [];
    for (let dx = -rad; dx <= rad; dx++)
      for (let dy = -rad; dy <= rad; dy++) {
        const d2 = dx * dx + dy * dy;
        if (d2 > 0 && d2 <= rad * rad + 1) this.offs.push((dy * W + dx) * 3);
      }
    this.trailD = new Uint8Array(W * H * 3);
    this.trailF = new Uint8Array(W * H * 3);
    this.layer = makeCanvas(W, H);
    this.layerCtx = this.layer.getContext('2d');
    this.layerImg = this.layerCtx.createImageData(W, H);
    this.layerImg.data.fill(255);
    this.small1 = makeCanvas(Math.max(2, Math.floor(W / 5)), Math.max(2, Math.floor(H / 5)));
    this.small2 = makeCanvas(Math.max(2, Math.floor(W / 14)), Math.max(2, Math.floor(H / 14)));
    Object.assign(this.fw, { W, H, U: this.U });
    this.fw.parts = [];
    this.makeBackground();
  }

  // cursor / finger moved (x, y in canvas pixels); tap = click or touch start
  pointer(x, y, active, tap) {
    const now = performance.now() / 1000, p = this.ptr;
    const moved = Math.hypot(x - p.x, y - p.y);
    p.x = x; p.y = y; p.active = active;
    if (tap || (active && moved > 0.012 * this.U && now - this.lastRip > 0.07)) {
      this.ripples.push({ x, y, t0: now, amp: tap ? 1.8 : Math.min(1, 0.3 + moved / (0.05 * this.U)) });
      if (this.ripples.length > 14) this.ripples.shift();
      this.lastRip = now;
    }
  }

  reset() {
    this.fw.reset();
    if (this.trailD) { this.trailD.fill(0); this.trailF.fill(0); }
  }

  makeBackground() {
    const { W, H } = this, rng = makeRng(this.opts.seed + 2);
    const bg = makeCanvas(W, H), g = bg.getContext('2d'), img = g.createImageData(W, H), d = img.data;
    const top = [3, 4, 12], mid = [8, 7, 24], low = [34, 14, 58];
    for (let y = 0; y < H; y++) {
      const fy = y / Math.max(1, H - 1), yy = fy * 2 - 1;
      const c = fy < 0.6 ? top.map((v, k) => v + (mid[k] - v) * (fy / 0.6))
                         : mid.map((v, k) => v + (low[k] - v) * Math.pow(clamp01((fy - 0.6) / 0.4), 1.6));
      for (let x = 0; x < W; x++) {
        const xx = x / Math.max(1, W - 1) * 2 - 1;
        const vig = 1 - 0.35 * clamp01(xx * xx + yy * yy - 0.4); // vignette
        const o = (y * W + x) * 4;
        d[o] = c[0] * vig; d[o + 1] = c[1] * vig; d[o + 2] = c[2] * vig; d[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    this.bg = bg;

    // skyline (drawn on top of the drones so they launch from "behind" the city)
    const sky = makeCanvas(W, H), s = sky.getContext('2d');
    const base = Math.floor(H * 0.965), win = Math.max(1, Math.floor(W / 360));
    let x = 0;
    while (x < W) {
      const bw = Math.max(1, Math.floor(rng.uniform(0.035, 0.09) * W));
      const bh = Math.floor(rng.uniform(0.012, 0.055) * H);
      s.fillStyle = 'rgb(2,2,6)';
      s.fillRect(x, base - bh, bw, H - base + bh);
      s.fillStyle = 'rgba(255,200,120,0.745)';
      for (let wy = base - bh + 6; wy < base - 4; wy += Math.max(6, Math.floor(H * 0.008)))
        for (let wx = x + 4; wx < x + bw - 4; wx += Math.max(6, Math.floor(W * 0.012)))
          if (rng() < 0.12) s.fillRect(wx, wy, win, win);
      x += bw + Math.floor(rng.uniform(0, 0.01) * W);
    }
    s.fillStyle = 'rgb(2,2,6)';
    s.fillRect(0, base + Math.floor(H * 0.012), W, H);
    this.skyline = sky;

    const n = Math.floor(W * H / 5200);
    this.starO = new Int32Array(n);
    this.starB = new Float32Array(n);
    this.starT = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const sx = Math.floor(rng.uniform(2, W - 2)), sy = Math.floor(rng.uniform(2, H * 0.78));
      this.starO[i] = (sy * W + sx) * 3;
      this.starB[i] = rng.uniform(25, 120);
      this.starT[i] = rng.uniform(0, 6.28);
    }
  }

  // ---- drone motion ----------------------------------------------------------
  positions(t) {
    const N = this.N, P = this.P, ph = this.phase;
    const vcx = 0.12 * Math.sin(0.5 * t), vcy = 0.06 * Math.sin(0.37 * t) + 0.02;
    const R = 0.355 * (1 + 0.012 * Math.sin(2.2 * t));
    const a = 0.75 * t, tl = 0.32;
    const ca = Math.cos(a), sa = Math.sin(a), ct = Math.cos(tl), st = Math.sin(tl);
    const sp = this.sph, face = this.face;

    const vortex = (i, out) => {
      const om = 0.55 / (0.22 + this.vR[i]), th = this.vTh[i] + om * t;
      out[0] = this.vR[i] * Math.cos(th) + vcx;
      out[1] = this.vY[i] + 0.04 * Math.sin(1.7 * t + ph[i]) + vcy;
      out[2] = this.vR[i] * Math.sin(th);
    };
    const sphere = (i, out) => {
      const px = sp[i * 3], py = sp[i * 3 + 1], pz = sp[i * 3 + 2];
      const x = px * ca + pz * sa, z = -px * sa + pz * ca;
      out[0] = x * R;
      out[1] = (py * ct - z * st) * R + 0.03;
      out[2] = (py * st + z * ct) * R;
    };
    const A = [0, 0, 0], B = [0, 0, 0];
    const blend = (i, u, delay, arc, span) => {
      const e = sstep((u - delay[i] * span) / (1 - span)), s = Math.sin(Math.PI * e);
      for (let k = 0; k < 3; k++) P[i * 3 + k] = A[k] + (B[k] - A[k]) * e + arc[i * 3 + k] * s;
    };

    for (let i = 0; i < N; i++) {
      if (t < T_LAUNCH) {
        A[0] = this.ground[i * 3]; A[1] = this.ground[i * 3 + 1]; A[2] = this.ground[i * 3 + 2];
        vortex(i, B);
        blend(i, t / T_LAUNCH, this.delayLaunch, this.arcLaunch, 0.7);
      } else if (t < T_SPHERE_START) {
        vortex(i, A);
        P[i * 3] = A[0]; P[i * 3 + 1] = A[1]; P[i * 3 + 2] = A[2];
      } else if (t < T_SPHERE_FORMED) {
        vortex(i, A);
        sphere(i, B);
        blend(i, (t - T_SPHERE_START) / (T_SPHERE_FORMED - T_SPHERE_START), this.delaySphere, this.arcSphere, 0.6);
      } else if (t < T_FACE_START) {
        sphere(i, A);
        P[i * 3] = A[0]; P[i * 3 + 1] = A[1]; P[i * 3 + 2] = A[2];
      } else if (t < T_FACE_FORMED) {
        sphere(i, A);
        B[0] = face[i * 3]; B[1] = face[i * 3 + 1]; B[2] = face[i * 3 + 2];
        blend(i, (t - T_FACE_START) / (T_FACE_FORMED - T_FACE_START), this.delayFace, this.arcFace, 0.65);
      } else {
        P[i * 3] = face[i * 3] + 0.0015 * Math.sin(2 * t + ph[i]);
        P[i * 3 + 1] = face[i * 3 + 1] + 0.0015 * Math.cos(2.3 * t + ph[i] * 2);
        P[i * 3 + 2] = face[i * 3 + 2];
      }
    }
    return P;
  }

  // ---- one frame ------------------------------------------------------------
  render(ctx, t, dt) {
    const { W, H, U, N, offs, trailD: D, trailF: F } = this;
    const r = this.rad, P = this.positions(t);

    // cursor / touch waves (real time, so they also move while the show is paused)
    const now = performance.now() / 1000, wdt = Math.min(0.1, now - this.lastWall);
    this.lastWall = now;
    this.hs += ((this.ptr.active ? 1 : 0) - this.hs) * Math.min(1, wdt * 4);
    const hs = this.hs, pxp = this.ptr.x, pyp = this.ptr.y;
    const hoverR = 0.2 * U, invR2 = 1 / (hoverR * hoverR), reach2 = (hoverR * 2.6) ** 2;
    const kWave = 2 * Math.PI / (0.06 * U), hoverAmp = 0.022 * U;
    const RIP_LIFE = 1.8, ripAmp = 0.03 * U, invRipW = 1 / (0.04 * U);
    this.ripples = this.ripples.filter(q => now - q.t0 < RIP_LIFE);
    const nr = this.ripples.length;
    const rX = new Float32Array(nr), rY = new Float32Array(nr), rR = new Float32Array(nr), rA = new Float32Array(nr);
    this.ripples.forEach((q, j) => {
      const age = now - q.t0;
      rX[j] = q.x; rY[j] = q.y;
      rR[j] = 0.55 * U * age;
      rA[j] = q.amp * Math.pow(1 - age / RIP_LIFE, 1.5);
    });
    const wave = hs > 0.01 || nr > 0;

    // camera sway once the portrait is forming
    const sway = sstep((t - T_FACE_START - 1.5) / 4.0);
    const yaw = 0.17 * Math.sin(0.55 * (t - T_FACE_START)) * sway + 0.05 * Math.sin(0.4 * t);
    const pitch = 0.04 * Math.sin(0.43 * t) * sway;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);

    // colour / brightness
    const ww = sstep((t - 7.5) / 2.5);
    const tw = sstep((t - T_FACE_START - 1.0) / (T_FACE_FORMED - T_FACE_START));
    const launchFade = clamp01(t / 0.6);
    const shimmer = t > T_FACE_FORMED;
    const wy = 0.75 - ((t - T_FACE_FORMED) % 5.5) * 0.42; // shimmer sweeping down the face
    const sc = this.swarmCol, fc = this.faceCol, fb = this.faceBri, ph = this.phase;

    for (let i = 0; i < N; i++) {
      const i3 = i * 3, px = P[i3], py = P[i3 + 1], pz = P[i3 + 2];
      const x = px * cy + pz * sy;
      let z = -px * sy + pz * cy;
      const y = py * cp - z * sp;
      z = py * sp + z * cp;
      const k = CAM_D / (CAM_D + z);
      let sxf = W * 0.5 + x * k * U, syf = H * 0.47 - y * k * U, glow = 0;

      // cursor / finger waves: drones are pushed in and out along the wave and glow on its crests
      if (wave) {
        let ddx = sxf - pxp, ddy = syf - pyp, d2 = ddx * ddx + ddy * ddy, push = 0;
        if (hs > 0.01 && d2 < reach2) {
          const d = Math.sqrt(d2) + 1e-3, g = Math.exp(-d2 * invR2), s = Math.sin(d * kWave - now * 7);
          push = hs * hoverAmp * g * s;
          glow += hs * g * (0.25 + 0.75 * s); // bright crests, darker troughs
          sxf += ddx / d * push;
          syf += ddy / d * push;
        }
        for (let j = 0; j < nr; j++) {
          ddx = sxf - rX[j]; ddy = syf - rY[j];
          const d = Math.sqrt(ddx * ddx + ddy * ddy) + 1e-3, q = (d - rR[j]) * invRipW;
          if (q < -3 || q > 3) continue;
          const g = Math.exp(-q * q) * rA[j];
          push = ripAmp * g * Math.sin(q * 2.2);
          glow += 0.8 * g;
          sxf += ddx / d * push;
          syf += ddy / d * push;
        }
      }
      const ix = sxf | 0, iy = syf | 0;
      if (ix <= r || ix >= W - r - 1 || iy <= r || iy >= H - r - 1) continue;

      let cr = sc[i3] + (WARM[0] - sc[i3]) * ww, cg = sc[i3 + 1] + (WARM[1] - sc[i3 + 1]) * ww,
          cb = sc[i3 + 2] + (WARM[2] - sc[i3 + 2]) * ww;
      cr += (fc[i3] - cr) * tw; cg += (fc[i3 + 1] - cg) * tw; cb += (fc[i3 + 2] - cb) * tw;
      let b = 1 + (fb[i] - 1) * tw;
      b *= 0.86 + 0.14 * Math.sin(t * 6 + ph[i] * 3);
      b *= 1 - 0.40 * clamp01((z + 0.4) / 0.8); // far = dimmer
      if (shimmer) { const q = (py - wy) / 0.09; b *= 1 + 0.32 * Math.exp(-q * q); }
      if (glow !== 0) { // brighter and a little whiter on the wave
        const wgt = clamp01(Math.min(0.5, glow * 0.35));
        cr += (1 - cr) * wgt; cg += (1 - cg) * wgt; cb += (1 - cb) * wgt;
        b *= 1 + Math.max(-0.6, Math.min(1.3, glow));
      }
      const m = b * 255 * launchFade;
      stampMax(D, (iy * W + ix) * 3, Math.min(255, cr * m) | 0, Math.min(255, cg * m) | 0,
               Math.min(255, cb * m) | 0, offs);
    }

    // fireworks + twinkling stars
    this.fw.update(t, dt);
    this.fw.draw(F, W, H, offs);
    const so = this.starO, sb = this.starB, st = this.starT;
    for (let i = 0; i < so.length; i++) {
      const v = (0.55 + 0.45 * Math.sin(t * 2 + st[i])) * sb[i], o = so[i];
      const vb = Math.min(255, v * 1.1);
      if (F[o] < v) F[o] = v;
      if (F[o + 1] < v) F[o + 1] = v;
      if (F[o + 2] < vb) F[o + 2] = vb;
    }

    // light layer = max(drone trails, firework trails); then fade trails for next frame
    const out = this.layerImg.data, lutD = this.lutD, lutF = this.lutF, n = W * H;
    for (let p = 0, o = 0, q = 0; p < n; p++, o += 3, q += 4) {
      const d0 = D[o], d1 = D[o + 1], d2 = D[o + 2], f0 = F[o], f1 = F[o + 1], f2 = F[o + 2];
      out[q] = d0 > f0 ? d0 : f0;
      out[q + 1] = d1 > f1 ? d1 : f1;
      out[q + 2] = d2 > f2 ? d2 : f2;
      D[o] = lutD[d0]; D[o + 1] = lutD[d1]; D[o + 2] = lutD[d2];
      F[o] = lutF[f0]; F[o + 1] = lutF[f1]; F[o + 2] = lutF[f2];
    }
    this.layerCtx.putImageData(this.layerImg, 0, 0);

    // compose: sky + lights + two bloom passes + skyline
    const s1 = this.small1, s2 = this.small2;
    const g1 = s1.getContext('2d'), g2 = s2.getContext('2d');
    g1.imageSmoothingEnabled = g2.imageSmoothingEnabled = true;
    g1.imageSmoothingQuality = g2.imageSmoothingQuality = 'high';
    g1.drawImage(this.layer, 0, 0, s1.width, s1.height);
    g2.drawImage(s1, 0, 0, s2.width, s2.height);

    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(this.bg, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.layer, 0, 0);
    ctx.globalAlpha = 125 / 255;
    ctx.drawImage(s1, 0, 0, W, H);
    ctx.globalAlpha = 150 / 255;
    ctx.drawImage(s2, 0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.skyline, 0, 0);
  }
}

// ---------------------------------------------------------------------------
// Page / UI
// ---------------------------------------------------------------------------
const $ = id => document.getElementById(id);
const canvas = $('stage'), ctx = canvas.getContext('2d');
const panel = $('panel'), toolbar = $('toolbar'), status = $('status'), startBtn = $('start');
const params = new URLSearchParams(location.search);

let show = null, t = 0, paused = false, last = 0, running = false;
let photoFile = null, musicFile = null, audio = null, shotN = 0, loopOn = false;

// prefill the form from the URL
if (params.get('text')) $('text').value = params.get('text');
if (['warm', 'photo', 'white'].includes(params.get('color'))) $('color').value = params.get('color');
if (params.get('drones')) $('drones').value = params.get('drones');
if (params.get('dark')) $('dark').value = params.get('dark');
$('invert').checked = params.get('invert') === '1';
$('keepbg').checked = params.get('keepbg') === '1';
$('loop').checked = params.get('loop') === '1';
$('darkVal').textContent = $('dark').value;
$('dark').oninput = () => { $('darkVal').textContent = $('dark').value; };

$('photo').onchange = e => setPhoto(e.target.files[0]);
$('music').onchange = e => { musicFile = e.target.files[0] || null; };

function setPhoto(file) {
  if (!file || !file.type.startsWith('image/')) return;
  photoFile = file;
  $('photoName').textContent = 'Using: ' + file.name;
}

// drag & drop a photo anywhere on the page
window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); });
window.addEventListener('dragleave', () => document.body.classList.remove('dragging'));
window.addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  const f = e.dataTransfer.files[0];
  if (f) { setPhoto(f); openPanel(); }
});

function readOpts() {
  const drones = Math.max(500, Math.min(20000, parseInt($('drones').value, 10) || 7000));
  return {
    drones,
    text: $('text').value.trim(),
    color: $('color').value,
    darkCut: Math.max(0, Math.min(60, parseFloat($('dark').value) || 0)),
    invert: $('invert').checked,
    keepBg: $('keepbg').checked,
    mode: params.get('mode') || 'auto', // auto | photo | graphic
    seed: parseInt(params.get('seed'), 10) || 7,
  };
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('could not load ' + src));
    im.src = src;
  });
}

async function getPhoto() {
  if (photoFile) return { img: await loadImage(URL.createObjectURL(photoFile)), name: photoFile.name };
  const list = [params.get('photo'), 'sorry_subu_text.png', 'photo.jpg', 'photo.jpeg', 'photo.png', 'photo.webp', 'samples/demo.png'].filter(Boolean);
  for (const src of list) {
    try { return { img: await loadImage(src), name: src }; } catch (e) { /* try next */ }
  }
  throw new Error('No photo found. Choose one above, or put photo.jpg next to index.html.');
}

function photoCanvas(img, maxSide) {
  const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = makeCanvas(Math.max(1, Math.round(img.naturalWidth * s)), Math.max(1, Math.round(img.naturalHeight * s)));
  const g = ctx2d(c);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let W = Math.round(window.innerWidth * dpr), H = Math.round(window.innerHeight * dpr);
  if (W * H > MAX_PIXELS) {
    const s = Math.sqrt(MAX_PIXELS / (W * H));
    W = Math.round(W * s);
    H = Math.round(H * s);
  }
  W = Math.max(2, W); H = Math.max(2, H);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
    if (show) show.setSize(W, H);
  }
}
let resizeTimer = 0;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 150); });

function startMusic() {
  stopMusic();
  const src = musicFile ? URL.createObjectURL(musicFile) : (params.get('music') || 'music.mp3');
  const a = new Audio(src);
  a.loop = true;
  audio = a;
  a.play().catch(() => { if (audio === a) audio = null; }); // no music file -> silent show
}
function stopMusic() {
  if (audio) { audio.pause(); audio = null; }
}

async function start() {
  startBtn.disabled = true;
  status.textContent = 'Building the portrait...';
  await new Promise(r => setTimeout(r, 30)); // let the message paint
  try {
    const { img, name } = await getPhoto();
    const opts = readOpts();
    const portrait = buildPortrait(photoCanvas(img, 900), opts);
    if (!portrait.pts.length) throw new Error('No drones placed. Try a lower Contrast value or tick Invert.');
    show = new Show(portrait, opts);
    console.log(`Photo: ${name}  Drones: ${show.N}`);
    loopOn = $('loop').checked;
    canvas.width = canvas.height = 0; // force setSize
    resize();
    t = parseFloat(params.get('t')) || 0;
    show.fw.nextT = Math.max(FIREWORK_START, t); // no burst pile-up when starting mid-show
    paused = false;
    status.textContent = '';
    panel.classList.add('hidden');
    toolbar.classList.remove('hidden');
    startMusic();
    if (!running) {
      running = true;
      last = performance.now();
      requestAnimationFrame(frame);
    }
  } catch (e) {
    console.error(e);
    panel.classList.remove('hidden');
    status.textContent = location.protocol === 'file:'
      ? 'Open this page with a web server (VS Code: right-click index.html > "Open with Live Server").'
      : e.message;
  } finally {
    startBtn.disabled = false;
  }
}
startBtn.onclick = start;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (!show) return;
  if (paused) dt = 0;
  t += dt;
  if (loopOn && t > LOOP_AFTER) restart();
  show.render(ctx, t, dt);
}

function restart() {
  if (!show) return;
  t = 0;
  show.reset();
  if (audio) { audio.currentTime = 0; audio.play().catch(() => {}); }
}

function togglePause() {
  if (!show) return;
  paused = !paused;
  if (audio) { if (paused) audio.pause(); else audio.play().catch(() => {}); }
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

function screenshot() {
  canvas.toBlob(b => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `drone_show_${String(shotN++).padStart(2, '0')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
}

function openPanel() {
  if (show && !paused) togglePause();
  panel.classList.remove('hidden');
}

document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') {
    if (e.key === 'Enter') start();
    return;
  }
  if (e.key === 'Escape') {
    if (panel.classList.contains('hidden')) openPanel();
    else if (show) { panel.classList.add('hidden'); if (paused) togglePause(); }
    return;
  }
  if (!show || !panel.classList.contains('hidden')) return;
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); togglePause(); }
  else if (k === 'r') restart();
  else if (k === 'f') toggleFullscreen();
  else if (k === 's') screenshot();
});

toolbar.addEventListener('click', e => {
  const act = e.target.closest('button')?.dataset.act;
  if (act === 'pause') togglePause();
  else if (act === 'restart') restart();
  else if (act === 'full') toggleFullscreen();
  else if (act === 'shot') screenshot();
  else if (act === 'settings') openPanel();
});

// cursor / touch waves
function canvasXY(e) {
  const b = canvas.getBoundingClientRect();
  return [(e.clientX - b.left) * canvas.width / b.width, (e.clientY - b.top) * canvas.height / b.height];
}
canvas.addEventListener('pointermove', e => {
  if (!show) return;
  const [x, y] = canvasXY(e);
  show.pointer(x, y, e.pointerType === 'mouse' || e.buttons > 0, false);
});
canvas.addEventListener('pointerdown', e => {
  if (!show) return;
  const [x, y] = canvasXY(e);
  show.pointer(x, y, true, true);
});
const pointerGone = e => {
  if (show && (e.type === 'pointerleave' || e.pointerType !== 'mouse')) show.ptr.active = false;
};
canvas.addEventListener('pointerup', pointerGone);
canvas.addEventListener('pointercancel', pointerGone);
canvas.addEventListener('pointerleave', pointerGone);

// hide the toolbar when the mouse is still
let idleTimer = 0;
const wake = () => {
  toolbar.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => toolbar.classList.add('idle'), 2500);
};
window.addEventListener('mousemove', wake);
window.addEventListener('touchstart', wake);
wake();

// browsers only allow sound after the first tap/click: start the music then
const unlockMusic = () => { if (show && !audio && !paused) startMusic(); };
window.addEventListener('pointerdown', unlockMusic);
window.addEventListener('keydown', unlockMusic);

// the show starts by itself; add ?panel=1 to the link to see the settings first
if (params.get('panel') === '1') panel.classList.remove('hidden');
else start();
})();
