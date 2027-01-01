// -----------------------------------------------------------------------------
// Generates cover.png (800×534, the store size): a hazy sky over generic roofs
// and a ten-step scale from green to purple, one step marked. No logo: the
// Open Government Licence does not cover logos (TODO.md "Decisions"). Plain
// Node (zlib), no dependency. Run: npm run cover
// -----------------------------------------------------------------------------

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const WIDTH = 800;
const HEIGHT = 534;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.min(1, Math.max(0, t))));

const SKY_TOP = [104, 150, 196];
const SKY_LOW = [232, 222, 204];
const FAR = [150, 160, 176];
const NEAR = [58, 70, 92];
const WINDOW = [250, 214, 130];
const PANEL = [250, 251, 253];
const MARK = [30, 38, 54];
const SCALE = [
  [120, 200, 120],
  [70, 175, 90],
  [40, 145, 70],
  [245, 215, 80],
  [245, 180, 60],
  [240, 145, 50],
  [235, 105, 85],
  [215, 65, 60],
  [170, 35, 40],
  [125, 60, 150],
];

function roundedBox(x, y, cx, cy, halfW, halfH, radius) {
  const dx = Math.max(Math.abs(x - cx) - halfW + radius, 0);
  const dy = Math.max(Math.abs(y - cy) - halfH + radius, 0);
  return Math.hypot(dx, dy) - radius;
}

// The top of a row of houses at x: gabled roofs of varied heights.
const roofs = (x, base, width, seed) => {
  const n = Math.floor(x / width);
  const across = (x - n * width) / width;
  return base - (((n * 37 + seed) % 5) * width) / 7 - (0.5 - Math.abs(across - 0.5)) * width * 0.7;
};

function pixel(x, y) {
  let color = mix(SKY_TOP, SKY_LOW, y / 400);
  // Two soft clouds.
  for (const [cx, cy, r] of [
    [170, 110, 60],
    [225, 95, 75],
    [285, 115, 55],
    [600, 80, 50],
    [650, 72, 62],
    [705, 86, 46],
  ]) {
    const d = Math.hypot(x - cx, (y - cy) * 1.7) / r;
    if (d < 1) color = mix(color, [255, 255, 255], (1 - d) * 0.7);
  }
  if (y > roofs(x, 400, 90, 3)) color = mix(FAR, SKY_LOW, (y - 300) / 260);
  if (y > roofs(x + 40, 480, 130, 1)) {
    color = NEAR;
    const wx = (x + 40) % 130;
    if (y > 470 && y < 500 && ((wx > 28 && wx < 48) || (wx > 82 && wx < 102))) color = WINDOW;
  }
  // The scale, 1 to 10, its third step marked.
  if (roundedBox(x, y, 400, 262, 330, 74, 20) < 0) {
    color = PANEL;
    for (const [n, step] of SCALE.entries()) {
      const cx = 400 + (n - 4.5) * 62;
      if (roundedBox(x, y, cx, 272, 26, 34, 8) < 0) color = step;
    }
    const mx = 400 + (2 - 4.5) * 62;
    if (y > 204 && y < 228 && Math.abs(x - mx) < (228 - y) * 0.7) color = MARK;
  }
  return color;
}

const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
for (let y = 0; y < HEIGHT; y += 1) {
  const row = y * (WIDTH * 3 + 1);
  raw[row] = 0;
  for (let x = 0; x < WIDTH; x += 1) {
    const [r, g, b] = pixel(x, y);
    raw.set([r, g, b], row + 1 + x * 3);
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(WIDTH, 0);
header.writeUInt32BE(HEIGHT, 4);
header[8] = 8; // bit depth
header[9] = 2; // RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(new URL('../cover.png', import.meta.url), png);
console.log(`cover.png: ${WIDTH}×${HEIGHT}, ${png.length} bytes`);
