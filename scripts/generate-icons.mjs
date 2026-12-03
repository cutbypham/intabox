import { mkdirSync, unlinkSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const imagesDir = resolve(__dirname, '..', 'public', 'images');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function sdRoundedRect(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function renderInboxIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 4; // 4x4 supersampling

  // Normalized coordinates [0..1]
  const strokeHalf = 0.036;
  const badgeRadius = 0.22;
  const outerBoxHalf = 0.28;
  const outerBoxRadius = 0.055;
  const boxMin = 0.5 - outerBoxHalf;
  const boxMax = 0.5 + outerBoxHalf;
  const shelfY = 0.56;
  const notchLeft = 0.38;
  const notchRight = 0.62;
  const notchDepth = 0.66;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;

      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const u = (x + (sx + 0.5) / scale) / size;
          const v = (y + (sy + 0.5) / scale) / size;

          const badgeDist = sdRoundedRect(u, v, 0.5, 0.5, 0.46, 0.46, badgeRadius);
          if (badgeDist > 0) {
            continue;
          }

          // Background badge: #111111
          let r = 17;
          let g = 17;
          let b = 17;
          const a = 255;

          // Outer inbox rounded rectangle outline
          const outerDist = Math.abs(sdRoundedRect(u, v, 0.5, 0.5, outerBoxHalf, outerBoxHalf, outerBoxRadius));
          // Inner tray shelf polyline: (boxMin, shelfY) -> (notchLeft, shelfY) -> (0.42, notchDepth) -> (0.58, notchDepth) -> (notchRight, shelfY) -> (boxMax, shelfY)
          const d1 = distToSegment(u, v, boxMin, shelfY, notchLeft, shelfY);
          const d2 = distToSegment(u, v, notchLeft, shelfY, 0.42, notchDepth);
          const d3 = distToSegment(u, v, 0.42, notchDepth, 0.58, notchDepth);
          const d4 = distToSegment(u, v, 0.58, notchDepth, notchRight, shelfY);
          const d5 = distToSegment(u, v, notchRight, shelfY, boxMax, shelfY);
          const trayDist = Math.min(outerDist, d1, d2, d3, d4, d5);

          if (trayDist <= strokeHalf) {
            r = 255;
            g = 255;
            b = 255;
          }

          sumR += r;
          sumG += g;
          sumB += b;
          sumA += a;
        }
      }

      const samples = scale * scale;
      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(sumR / samples);
      rgba[idx + 1] = Math.round(sumG / samples);
      rgba[idx + 2] = Math.round(sumB / samples);
      rgba[idx + 3] = Math.round(sumA / samples);
    }
  }

  return encodePng(size, size, rgba);
}

function renderMonochromeGlobe(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 4;
  const stroke = 0.045;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const u = (x + (sx + 0.5) / scale) / size;
          const v = (y + (sy + 0.5) / scale) / size;
          const dx = u - 0.5;
          const dy = v - 0.5;
          const rad = 0.38;
          const dCircle = Math.abs(Math.hypot(dx, dy) - rad);
          const dHoriz = Math.hypot(dx, dy) <= rad ? Math.abs(dy) : 1;
          const dVert = Math.hypot(dx, dy) <= rad ? Math.abs(dx) : 1;
          // Meridian ellipse x^2 / 0.19^2 + y^2 / 0.38^2 = 1
          const ellip = Math.abs(Math.hypot(dx / 0.19, dy / rad) - 1) * 0.24;
          if (Math.min(dCircle, dHoriz, dVert, ellip) <= stroke) {
            hit++;
          }
        }
      }
      const alpha = Math.round((hit / (scale * scale)) * 255);
      const idx = (y * size + x) * 4;
      rgba[idx] = 119;
      rgba[idx + 1] = 119;
      rgba[idx + 2] = 119;
      rgba[idx + 3] = alpha;
    }
  }

  return encodePng(size, size, rgba);
}

mkdirSync(imagesDir, { recursive: true });

const iconSpecs = [
  ['intabox-icon16.png', 16],
  ['intabox-icon19.png', 19],
  ['intabox-icon32.png', 32],
  ['intabox-icon38.png', 38],
  ['intabox-icon48.png', 48],
  ['intabox-icon64.png', 64],
  ['intabox-icon128.png', 128],
];

for (const [filename, size] of iconSpecs) {
  writeFileSync(resolve(imagesDir, filename), renderInboxIcon(size));
}

writeFileSync(resolve(imagesDir, 'globe.png'), renderMonochromeGlobe(32));

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="32" height="32">
  <rect width="24" height="24" rx="5.5" fill="#111111" />
  <path d="M18.5 13h-4.1l-1.3 2h-2.2l-1.3-2H5.5" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M7.1 6.7 5.5 13v4.2c0 .7.6 1.3 1.3 1.3h10.4c.7 0 1.3-.6 1.3-1.3V13l-1.6-6.3c-.2-.6-.7-1-1.3-1H8.4c-.6 0-1.1.4-1.3 1z" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
</svg>
`;
writeFileSync(resolve(imagesDir, 'intabox-favicon.svg'), faviconSvg);

const obsoleteFiles = [
  'extension-icon16.png',
  'extension-icon32.png',
  'extension-icon48.png',
  'extension-icon64.png',
  'extension-icon128.png',
  'icon19.png',
  'icon38.png',
  'checkboxradiosprite.png',
  'cross.png',
  'cross-dark.png',
  'lock.png',
  'lock-dark.png',
  'star.png',
  'star-dark.png',
  'tabgroup.png',
  'tabgroup-dark.png',
  'top-left-logo-light.png',
  'top-left-logo-dark.png',
  'top-left-logo-light-rtl.png',
  'top-left-logo-dark-rtl.png',
  'twister-open.png',
  'twister-closed.png',
  'twister-closed-rtl.png',
];

for (const file of obsoleteFiles) {
  const full = resolve(imagesDir, file);
  if (existsSync(full)) {
    unlinkSync(full);
  }
}

console.log('Generated minimalist monochrome inbox icons:', iconSpecs.map(([f]) => f).join(', '), '+ globe.png');
