import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SRC_AVATAR = path.join(ROOT, 'public', 'characters', 'gemini', 'avatar.png');
const OUT_ICO = path.join(ROOT, 'build', 'icon.ico');
const OUT_TRAY = path.join(ROOT, 'public', 'tray-icon.png');

function resizeBilinearSquare(src, targetSize) {
  const side = Math.min(src.width, src.height);
  const cropX = Math.floor((src.width - side) / 2);
  const cropY = Math.floor((src.height - side) / 2);

  const dst = new PNG({ width: targetSize, height: targetSize });
  const scale = side / targetSize;

  for (let y = 0; y < targetSize; y++) {
    const sy = cropY + (y + 0.5) * scale - 0.5;
    const y0 = Math.max(cropY, Math.min(cropY + side - 1, Math.floor(sy)));
    const y1 = Math.max(cropY, Math.min(cropY + side - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));

    for (let x = 0; x < targetSize; x++) {
      const sx = cropX + (x + 0.5) * scale - 0.5;
      const x0 = Math.max(cropX, Math.min(cropX + side - 1, Math.floor(sx)));
      const x1 = Math.max(cropX, Math.min(cropX + side - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;
      const outIdx = (y * targetSize + x) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      // Premultiplied alpha interpolation to prevent dark halo on edges
      const a00 = src.data[i00 + 3] / 255;
      const a10 = src.data[i10 + 3] / 255;
      const a01 = src.data[i01 + 3] / 255;
      const a11 = src.data[i11 + 3] / 255;
      const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;

      if (a <= 1e-4) {
        dst.data[outIdx] = 0;
        dst.data[outIdx + 1] = 0;
        dst.data[outIdx + 2] = 0;
        dst.data[outIdx + 3] = 0;
      } else {
        for (let c = 0; c < 3; c++) {
          const premul =
            src.data[i00 + c] * a00 * w00 +
            src.data[i10 + c] * a10 * w10 +
            src.data[i01 + c] * a01 * w01 +
            src.data[i11 + c] * a11 * w11;
          dst.data[outIdx + c] = Math.max(0, Math.min(255, Math.round(premul / a)));
        }
        dst.data[outIdx + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
      }
    }
  }
  return dst;
}

function buildIcoBuffer(entries) {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  let offset = headerSize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const chunks = [header];
  for (let i = 0; i < count; i++) {
    const { size, pngBuf } = entries[i];
    const dirOffset = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, dirOffset);
    header.writeUInt8(size >= 256 ? 0 : size, dirOffset + 1);
    header.writeUInt8(0, dirOffset + 2); // palette
    header.writeUInt8(0, dirOffset + 3); // reserved
    header.writeUInt16LE(1, dirOffset + 4); // planes
    header.writeUInt16LE(32, dirOffset + 6); // bpp
    header.writeUInt32LE(pngBuf.length, dirOffset + 8);
    header.writeUInt32LE(offset, dirOffset + 12);
    offset += pngBuf.length;
    chunks.push(pngBuf);
  }
  return Buffer.concat(chunks);
}

const src = PNG.sync.read(fs.readFileSync(SRC_AVATAR));
fs.mkdirSync(path.dirname(OUT_ICO), { recursive: true });
fs.mkdirSync(path.dirname(OUT_TRAY), { recursive: true });

const sizes = [256, 64, 48, 32, 16];
const entries = sizes.map((size) => ({
  size,
  pngBuf: PNG.sync.write(resizeBilinearSquare(src, size)),
}));

fs.writeFileSync(OUT_ICO, buildIcoBuffer(entries));
fs.writeFileSync(OUT_TRAY, entries.find((e) => e.size === 32).pngBuf);
console.log(`Generated ${OUT_ICO} (${sizes.join('/')}px) and ${OUT_TRAY} (32px).`);
