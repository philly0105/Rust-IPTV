// Writes the two fades HomeScreen lays over the hero backdrop: white with an alpha ramp, tinted
// to the background colour with blendColor and stretched to size.
//   app/images/home/fade-left.png    256x4, opaque on the left, clear on the right
//   app/images/home/fade-bottom.png  4x256, clear at the top, opaque at the bottom
// Run from roku/: node scripts/make-home-images.mjs (no dependencies).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'app', 'images', 'home');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** An RGBA PNG whose pixel (x, y) is white with alpha(x, y) (0..255). */
function png(width, height, alpha) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + width * 4);
    for (let x = 0; x < width; x += 1) {
      const p = row + 1 + x * 4;
      raw[p] = 255;
      raw[p + 1] = 255;
      raw[p + 2] = 255;
      raw[p + 3] = alpha(x, y);
    }
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Smoothstep keeps the ends of the ramp soft, so the stretched fade shows no edge.
const ease = (t) => t * t * (3 - 2 * t);
const level = (t) => Math.round(255 * ease(Math.min(1, Math.max(0, t))));

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'fade-left.png'), png(256, 4, (x) => level(1 - x / 255)));
writeFileSync(join(outDir, 'fade-bottom.png'), png(4, 256, (_x, y) => level(y / 255)));
process.stdout.write(`wrote ${outDir}\n`);
