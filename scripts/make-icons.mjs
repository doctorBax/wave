#!/usr/bin/env node
// Generates the Wave app icon (build/icon.png + build/icon.icns) procedurally — no image
// libraries needed. Dark rounded square, a single sea-green wave and a faint echo beneath it.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'build');

// ---------- PNG encoder ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- drawing ----------

const DESIGN = 1024;
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const TOP = hex('#1A3D43');
const BOTTOM = hex('#0C1A1E');
const WAVES = [
  { amp: 56, period: 520, phase: 0, base: 500, width: 40, color: hex('#79E3D4'), alpha: 1 },
  { amp: 32, period: 520, phase: 0.85, base: 590, width: 15, color: hex('#A9ECE2'), alpha: 0.5 },
];

function wavePoints(w) {
  const pts = [];
  for (let x = 170; x <= 854; x += 4) {
    const y = w.base + w.amp * Math.sin(((x - 512) / w.period) * Math.PI * 2 + w.phase);
    pts.push([x, y]);
  }
  return pts;
}
for (const w of WAVES) w.points = wavePoints(w);

function distToPolyline(px, py, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
    const qx = ax + t * dx - px;
    const qy = ay + t * dy - py;
    const d = qx * qx + qy * qy;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

function roundedRectSdf(x, y) {
  const half = (824 - 2 * 184) / 2;
  const qx = Math.abs(x - 512) - half;
  const qy = Math.abs(y - 512) - half;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 184;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const px = DESIGN / size; // design units per output pixel
  // Wave layer is evaluated on its own supersampled canvas for crisp thin strokes.
  const SS = size >= 128 ? 2 : 4; // extra samples per axis
  const waveLayer = new Float32Array(size * size * 4); // premultiplied r,g,b,a per pixel (0..1)

  for (const w of WAVES) {
    const half = w.width / 2;
    const minX = 150;
    const maxX = 874;
    const minY = Math.min(...w.points.map((p) => p[1])) - half - 4;
    const maxY = Math.max(...w.points.map((p) => p[1])) + half + 4;
    const x0 = Math.max(0, Math.floor(minX / px));
    const x1 = Math.min(size - 1, Math.ceil(maxX / px));
    const y0 = Math.max(0, Math.floor(minY / px));
    const y1 = Math.min(size - 1, Math.ceil(maxY / px));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        let acc = 0;
        for (let sy = 0; sy < SS; sy++) {
          for (let sx = 0; sx < SS; sx++) {
            const dx = (x + (sx + 0.5) / SS) * px;
            const dy = (y + (sy + 0.5) / SS) * px;
            const d = distToPolyline(dx, dy, w.points);
            if (d < half + px) acc += clamp((half + px * 0.5 - d) / px);
          }
        }
        const cov = (acc / (SS * SS)) * w.alpha;
        if (cov <= 0) continue;
        const i = (y * size + x) * 4;
        const inv = 1 - cov;
        waveLayer[i] = waveLayer[i] * inv + (w.color[0] / 255) * cov;
        waveLayer[i + 1] = waveLayer[i + 1] * inv + (w.color[1] / 255) * cov;
        waveLayer[i + 2] = waveLayer[i + 2] * inv + (w.color[2] / 255) * cov;
        waveLayer[i + 3] = waveLayer[i + 3] * inv + 1 * cov;
      }
    }
  }

  // Final composite per pixel (2×2 supersampling for the rounded-rect edge and wave layer).
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) * px;
      const dy = (y + 0.5) * px;
      const sdf = roundedRectSdf(dx, dy);
      const aa = px;
      const bg = clamp(0.5 - sdf / aa + 0.5);
      const i = (y * size + x) * 4;
      if (bg <= 0) continue;
      const t = clamp((dy - 100) / 824);
      const base = [lerp(TOP[0], BOTTOM[0], t) / 255, lerp(TOP[1], BOTTOM[1], t) / 255, lerp(TOP[2], BOTTOM[2], t) / 255];
      // Subtle top sheen.
      const sheen = clamp(1 - (dy - 100) / 300) * 0.06;
      let r = base[0] + sheen;
      let g = base[1] + sheen;
      let b = base[2] + sheen;
      // Composite the pre-rendered wave layer over the background.
      const wa = waveLayer[i + 3];
      if (wa > 0) {
        r = r * (1 - wa) + waveLayer[i] * 0.998;
        g = g * (1 - wa) + waveLayer[i + 1] * 0.998;
        b = b * (1 - wa) + waveLayer[i + 2] * 0.998;
      }
      rgba[i] = Math.round(clamp(r) * 255);
      rgba[i + 1] = Math.round(clamp(g) * 255);
      rgba[i + 2] = Math.round(clamp(b) * 255);
      rgba[i + 3] = Math.round(clamp(bg) * 255);
    }
  }
  return rgba;
}

// ---------- ICNS container ----------

const ICNS_TYPES = [
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512],
];

function buildIcns() {
  const cache = new Map();
  const entries = [];
  for (const [type, size] of ICNS_TYPES) {
    if (!cache.has(size)) cache.set(size, encodePNG(size, renderIcon(size)));
    const png = cache.get(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(8 + png.length, 4);
    entries.push(Buffer.concat([head, png]));
  }
  const body = Buffer.concat(entries);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([head, body]);
}

fs.mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const png1024 = encodePNG(1024, renderIcon(1024));
fs.writeFileSync(path.join(OUT, 'icon.png'), png1024);
fs.writeFileSync(path.join(OUT, 'icon.icns'), buildIcns());
console.log(`[icons] build/icon.png (${png1024.length} B), build/icon.icns in ${Date.now() - t0} ms`);
